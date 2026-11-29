import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { createTestApp, signIn } from '../testApp';

const PRODUCT = '0300450123456';

function scan(quantity: number, areaId?: number, areaRound?: number) {
  return {
    clientScanId: uuidv4(),
    barcode: PRODUCT,
    quantity,
    scannedAt: new Date().toISOString(),
    ...(areaId !== undefined ? { areaId } : {}),
    ...(areaRound !== undefined ? { areaRound } : {}),
  };
}

/**
 * The leader delegates the count by areas to two employees who count the same product in
 * different areas. One phone goes offline, its area is reassigned, a recount is requested and
 * the phone comes back. Every reading must keep its author and area, none may be lost, a retry
 * must not duplicate anything, and the report must count each record once.
 */
describe('Delegación por áreas: líder y dos empleados', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let ana: ReturnType<typeof signIn>;
  let beto: ReturnType<typeof signIn>;
  let id: number;

  const leader = () => ctx.supervisor.header;
  const api = () => request(ctx.app);
  const createArea = async (name: string, assignedUserId?: number) =>
    (
      await api()
        .post(`/api/sessions/${id}/areas`)
        .set(leader())
        .send({ name, assignedUserId })
        .expect(201)
    ).body.area;
  const areasFor = async (header: Record<string, string>) =>
    (await api().get(`/api/sessions/${id}/areas`).set(header).expect(200)).body;
  const counted = async () => {
    const report = (
      await api().get(`/api/sessions/${id}/variance-report`).set(leader()).expect(200)
    ).body.report;
    return report.rows.find((r: { barcode: string }) => r.barcode === PRODUCT)?.countedQty;
  };
  const allScans = async () =>
    (await api().get(`/api/sessions/${id}/scans`).set(leader()).expect(200)).body.scans as {
      clientScanId: string;
      userId: number;
      areaId: number | null;
      areaRound: number | null;
      quantity: number;
      excluded: boolean;
      late: boolean;
      reviewReason: string | null;
    }[];

  beforeEach(async () => {
    ctx = createTestApp();
    ana = signIn(ctx.db, 'ana', 'counter');
    beto = signIn(ctx.db, 'beto', 'counter');
    id = (await api().post('/api/sessions').set(leader()).send({ name: 'Anual' })).body.session.id;
    await api()
      .post(`/api/sessions/${id}/expected-quantities`)
      .set(leader())
      .send({ barcode: PRODUCT, expectedQty: 20, name: 'Acetaminofén 500 mg', sku: 'ACE500' })
      .expect(201);
    await api().patch(`/api/sessions/${id}`).set(leader()).send({ status: 'active' }).expect(200);
  });

  it('flujo completo: asignar, contar, desconectar, reasignar, reconteo y reconexión', async () => {
    // 1. The leader creates two areas and assigns one employee to each.
    const a1 = await createArea('Pasillo 1', ana.user.id);
    const a2 = await createArea('Pasillo 2', beto.user.id);

    // Each employee sees only their own area; the leader sees both, with the overview.
    expect((await areasFor(ana.header)).areas.map((a: { name: string }) => a.name)).toEqual([
      'Pasillo 1',
    ]);
    expect((await areasFor(beto.header)).areas.map((a: { name: string }) => a.name)).toEqual([
      'Pasillo 2',
    ]);
    const leaderView = await areasFor(leader());
    expect(leaderView.areas).toHaveLength(2);
    expect(leaderView.overview).toMatchObject({ total: 2, pending: 2, done: 0 });
    expect((await areasFor(ana.header)).overview).toBeNull();

    // 2. Both count the same product, each in their own area.
    await api()
      .post(`/api/sessions/${id}/scans`)
      .set(ana.header)
      .send(scan(3, a1.id, 1))
      .expect(201);
    await api()
      .post(`/api/sessions/${id}/scans`)
      .set(beto.header)
      .send(scan(4, a2.id, 1))
      .expect(201);
    expect(await counted()).toBe(7);

    // An employee can't scan into an area that was never theirs.
    await api().post(`/api/sessions/${id}/scans`).set(ana.header).send(scan(1, a2.id)).expect(403);

    // 3. Beto's phone goes offline and keeps scanning into its queue.
    const offline = [scan(2, a2.id, 1), scan(2, a2.id, 1)];

    // 4. Meanwhile the leader reassigns Pasillo 2 to Ana, who continues it.
    await api()
      .patch(`/api/sessions/${id}/areas/${a2.id}`)
      .set(leader())
      .send({ assignedUserId: ana.user.id })
      .expect(200);
    expect((await areasFor(beto.header)).areas).toHaveLength(0);
    await api()
      .post(`/api/sessions/${id}/scans`)
      .set(ana.header)
      .send(scan(1, a2.id, 1))
      .expect(201);

    // 5. Beto's phone reconnects: the queued readings arrive, are kept with Beto as author and
    //    Pasillo 2 as area, and are flagged for the leader.
    const sync = await api()
      .post(`/api/sessions/${id}/scans/batch`)
      .set(beto.header)
      .send({ scans: offline })
      .expect(200);
    expect(sync.body.results.map((r: { status: string }) => r.status)).toEqual([
      'accepted',
      'accepted',
    ]);
    // The phone didn't get the answer and retries: nothing is recorded twice.
    const retry = await api()
      .post(`/api/sessions/${id}/scans/batch`)
      .set(beto.header)
      .send({ scans: offline })
      .expect(200);
    expect(retry.body.results.map((r: { status: string }) => r.status)).toEqual([
      'duplicate',
      'duplicate',
    ]);
    expect(await counted()).toBe(3 + 4 + 1 + 2 + 2);

    const review = (await api().get(`/api/sessions/${id}/review-scans`).set(leader()).expect(200))
      .body.scans;
    expect(review).toHaveLength(2);
    expect(review[0]).toMatchObject({
      reason: 'reassigned',
      areaName: 'Pasillo 2',
      authorName: 'beto',
      counted: true,
    });

    // 6. The leader asks for a recount of Pasillo 1. Ana's first reading stays stored but
    //    leaves the total; the recount replaces it.
    const recount = await api()
      .post(`/api/sessions/${id}/areas/${a1.id}/recount`)
      .set(leader())
      .send({ note: 'Revisar la tablilla de abajo' })
      .expect(200);
    expect(recount.body).toMatchObject({ excludedScans: 1, area: { round: 2, status: 'pending' } });
    expect(await counted()).toBe(4 + 1 + 2 + 2);
    await api()
      .post(`/api/sessions/${id}/scans`)
      .set(ana.header)
      .send(scan(5, a1.id, 2))
      .expect(201);
    // A reading of the old round still queued on a phone is kept, not counted.
    const stale = await api()
      .post(`/api/sessions/${id}/scans/batch`)
      .set(ana.header)
      .send({ scans: [scan(3, a1.id, 1)] })
      .expect(200);
    expect(stale.body.results[0].status).toBe('accepted');
    expect(await counted()).toBe(5 + 4 + 1 + 2 + 2);

    // 7. Only the responsible person (or the leader) can finish an area.
    await api().post(`/api/sessions/${id}/areas/${a1.id}/done`).set(beto.header).expect(403);
    await api().post(`/api/sessions/${id}/areas/${a1.id}/done`).set(ana.header).expect(200);
    await api().post(`/api/sessions/${id}/areas/${a2.id}/done`).set(ana.header).expect(200);
    const overview = (await areasFor(leader())).overview;
    expect(overview).toMatchObject({ total: 2, done: 2, recounting: 0 });

    // 8. The leader resolves the readings that came from Beto's phone: Ana had already counted
    //    that shelf, so one of them is a physical duplicate and is excluded; the other is kept.
    await api()
      .post(`/api/sessions/${id}/review-scans`)
      .set(leader())
      .send({ scanIds: [review[0].id], action: 'exclude' })
      .expect(200);
    await api()
      .post(`/api/sessions/${id}/review-scans`)
      .set(leader())
      .send({ scanIds: [review[1].id], action: 'keep' })
      .expect(200);
    const pending = (await api().get(`/api/sessions/${id}/review-scans`).set(leader()).expect(200))
      .body.scans;
    // Only the stale reading of the replaced round is still waiting for the leader.
    expect(pending.map((s: { reason: string }) => s.reason)).toEqual(['old_round']);

    // 9. Nothing was lost: every reading is stored once, with its author, area and round.
    const scans = await allScans();
    expect(scans).toHaveLength(7);
    expect(new Set(scans.map((s) => s.clientScanId)).size).toBe(7);
    const byQty = (q: number, userId: number, areaId: number) =>
      scans.filter((s) => s.quantity === q && s.userId === userId && s.areaId === areaId);
    expect(byQty(3, ana.user.id, a1.id)).toHaveLength(2); // round 1 + stale round 1
    expect(byQty(3, ana.user.id, a1.id).every((s) => s.excluded && s.areaRound === 1)).toBe(true);
    expect(byQty(5, ana.user.id, a1.id)[0]).toMatchObject({ areaRound: 2, excluded: false });
    expect(byQty(4, beto.user.id, a2.id)[0]).toMatchObject({ excluded: false, reviewReason: null });
    expect(byQty(2, beto.user.id, a2.id)).toHaveLength(2);
    expect(byQty(1, ana.user.id, a2.id)).toHaveLength(1);

    // 10. The verified total counts each counted record once: 5 + 4 + 1 + 2 (one excluded).
    const total = scans.filter((s) => !s.excluded && !s.late).reduce((n, s) => n + s.quantity, 0);
    expect(total).toBe(12);
    expect(await counted()).toBe(12);
    const live = (await api().get(`/api/sessions/${id}/counts`).set(leader()).expect(200)).body
      .counts;
    expect(live.find((c: { barcode: string }) => c.barcode === PRODUCT).countedQty).toBe(12);
    const summary = (await api().get(`/api/sessions/${id}/summary`).set(leader()).expect(200)).body
      .summary;
    expect(summary.progress.countedUnits).toBe(12);
    expect(summary.areas).toMatchObject({ total: 2, done: 2, needsReview: 1 });

    // 11. History keeps who was responsible and when.
    const events = (
      await api().get(`/api/sessions/${id}/areas/events?areaId=${a2.id}`).set(leader()).expect(200)
    ).body.events;
    expect(events.map((e: { type: string }) => e.type)).toEqual(['done', 'assigned', 'created']);
    expect(events[1]).toMatchObject({ fromUserId: beto.user.id, toUserId: ana.user.id });

    // 12. The Excel detail sheet lists area, round and state of every reading.
    const xlsx = await api()
      .get(`/api/sessions/${id}/variance-report/export.xlsx`)
      .set(leader())
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const ExcelJS = (await import('exceljs')).default;
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(xlsx.body);
    const detail = book.getWorksheet('Detalle de escaneos')!;
    const header = (detail.getRow(1).values as string[]).filter(Boolean);
    expect(header).toEqual(expect.arrayContaining(['Persona', 'Área', 'Ronda', 'Estado']));
    expect(detail.rowCount).toBe(8);
  });

  it('protege los permisos en el servidor', async () => {
    const a1 = await createArea('Pasillo 1', ana.user.id);
    const deny = (req: request.Test) => req.set(ana.header).expect(403);
    await deny(api().post(`/api/sessions/${id}/areas`).send({ name: 'Otra' }));
    await deny(api().patch(`/api/sessions/${id}/areas/${a1.id}`).send({ name: 'X' }));
    await deny(api().delete(`/api/sessions/${id}/areas/${a1.id}`));
    await deny(api().post(`/api/sessions/${id}/areas/${a1.id}/recount`).send({}));
    await deny(api().post(`/api/sessions/${id}/areas/${a1.id}/reopen`));
    await deny(api().get(`/api/sessions/${id}/areas/events`));
    await deny(api().get(`/api/sessions/${id}/review-scans`));
    await deny(
      api()
        .post(`/api/sessions/${id}/review-scans`)
        .send({ scanIds: [1], action: 'exclude' }),
    );
    // Without a login nothing is reachable.
    await api().get(`/api/sessions/${id}/areas`).expect(401);
    // Beto can't finish Ana's area.
    await api().post(`/api/sessions/${id}/areas/${a1.id}/done`).set(beto.header).expect(403);
  });

  it('no deja borrar un área con lecturas ni repetir nombres', async () => {
    const a1 = await createArea('Pasillo 1', ana.user.id);
    await api()
      .post(`/api/sessions/${id}/areas`)
      .set(leader())
      .send({ name: 'pasillo 1' })
      .expect(409);
    await api().post(`/api/sessions/${id}/scans`).set(ana.header).send(scan(1, a1.id)).expect(201);
    await api().delete(`/api/sessions/${id}/areas/${a1.id}`).set(leader()).expect(409);
    const empty = await createArea('Bodega');
    await api().delete(`/api/sessions/${id}/areas/${empty.id}`).set(leader()).expect(204);
  });

  it('sigue aceptando conteos y escaneos sin áreas', async () => {
    // A count without areas works as before, with no flags.
    await api().post(`/api/sessions/${id}/scans`).set(ana.header).send(scan(2)).expect(201);
    expect((await allScans())[0]).toMatchObject({ areaId: null, reviewReason: null });
    // Once the count has areas, a reading without one (e.g. queued by an older app) is kept,
    // counted and flagged for the leader to place.
    await createArea('Pasillo 1', ana.user.id);
    await api().post(`/api/sessions/${id}/scans`).set(ana.header).send(scan(1)).expect(201);
    expect(await counted()).toBe(3);
    const review = (await api().get(`/api/sessions/${id}/review-scans`).set(leader())).body.scans;
    expect(review).toEqual([expect.objectContaining({ reason: 'no_area', counted: true })]);
  });

  it('marca las lecturas que llegan después de terminar el área, sin dejar de contarlas', async () => {
    const a1 = await createArea('Pasillo 1', ana.user.id);
    const queued = scan(2, a1.id, 1);
    await api().post(`/api/sessions/${id}/scans`).set(ana.header).send(scan(1, a1.id)).expect(201);
    await api().post(`/api/sessions/${id}/areas/${a1.id}/done`).set(ana.header).expect(200);
    await api().post(`/api/sessions/${id}/scans`).set(ana.header).send(queued).expect(201);
    expect(await counted()).toBe(3);
    const review = (await api().get(`/api/sessions/${id}/review-scans`).set(leader())).body.scans;
    expect(review).toEqual([expect.objectContaining({ reason: 'after_done', counted: true })]);
    // The leader can reopen it so Ana keeps counting.
    const reopened = await api()
      .post(`/api/sessions/${id}/areas/${a1.id}/reopen`)
      .set(leader())
      .expect(200);
    expect(reopened.body.area.status).toBe('in_progress');
  });

  it('una reconteo puede darse a otra persona', async () => {
    const a1 = await createArea('Pasillo 1', ana.user.id);
    await api().post(`/api/sessions/${id}/scans`).set(ana.header).send(scan(4, a1.id)).expect(201);
    await api()
      .post(`/api/sessions/${id}/areas/${a1.id}/recount`)
      .set(leader())
      .send({ assignedUserId: beto.user.id })
      .expect(200);
    expect((await areasFor(beto.header)).areas[0]).toMatchObject({ name: 'Pasillo 1', round: 2 });
    expect((await areasFor(ana.header)).areas).toHaveLength(0);
    await api()
      .post(`/api/sessions/${id}/scans`)
      .set(beto.header)
      .send(scan(6, a1.id, 2))
      .expect(201);
    expect(await counted()).toBe(6);
  });
});
