import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { createTestApp, signIn } from '../testApp';

const CSV = [
  'UPC,Nombre,Cantidad,Costo',
  '111,Aspirina,10,1.00',
  '222,Curitas,5,2.00',
  '333,Jarabe,4,10.00',
  '444,Gasas,0,1.00',
].join('\n');

describe('Supervisor analysis (overview and per-count summary)', () => {
  let ctx: ReturnType<typeof createTestApp>;
  let id: number;

  const scan = (
    header: Record<string, string>,
    barcode: string,
    quantity: number,
    scannedAt?: string,
  ) =>
    request(ctx.app)
      .post(`/api/sessions/${id}/scans`)
      .set(header)
      .send({
        clientScanId: uuidv4(),
        scannedAt: scannedAt ?? new Date().toISOString(),
        barcode,
        quantity,
      });

  beforeEach(async () => {
    ctx = createTestApp();
    id = (await request(ctx.app).post('/api/sessions').set(ctx.auth).send({ name: 'Anual' })).body
      .session.id;
    await request(ctx.app)
      .post(`/api/sessions/${id}/import-csv`)
      .set(ctx.auth)
      .attach('file', Buffer.from(CSV), 'inv.csv');
    await request(ctx.app).patch(`/api/sessions/${id}`).set(ctx.auth).send({ status: 'active' });
  });

  it('summarizes progress, differences, people and money from real scans', async () => {
    const maria = signIn(ctx.db, 'maria', 'counter');
    await scan(ctx.counter.header, '111', 10); // matches
    await scan(ctx.counter.header, '222', 2); // short by 3 ($6)
    await scan(maria.header, '222', 1); // short by 2 now ($4)
    await scan(maria.header, '555', 1); // unknown code
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    await scan(maria.header, '111', 1, twoHoursAgo); // 111 now over by 1

    const res = await request(ctx.app).get(`/api/sessions/${id}/summary`).set(ctx.auth);
    expect(res.status).toBe(200);
    const s = res.body.summary;

    // 444 expects 0, so it isn't something to count.
    expect(s.progress).toEqual({
      expectedProducts: 3,
      countedExpectedProducts: 2,
      expectedUnits: 19,
      countedUnits: 15,
    });
    expect(s.breakdown).toEqual({
      matched: 1,
      short: 1,
      over: 1,
      uncounted: 1,
      notInFile: 0,
      unknown: 1,
    });
    expect(s.uncounted).toEqual([
      expect.objectContaining({ barcode: '333', expectedQty: 4, countedQty: 0 }),
    ]);
    // Biggest money difference first: Curitas −2 × $2 = −$4, then Aspirina +$1.
    expect(s.topDiscrepancies.map((p: { barcode: string }) => p.barcode)).toEqual(['222', '111']);
    expect(s.topDiscrepancies[0]).toMatchObject({ variance: -2, valueVarianceCents: -400 });
    expect(s.value).toMatchObject({ expectedCents: 6000 });

    expect(s.activity).toMatchObject({ scans: 5, scansLastHour: 4, unitsLastHour: 14 });
    expect(s.counters).toHaveLength(2);
    expect(s.counters[0]).toMatchObject({
      displayName: 'counter',
      scans: 2,
      units: 12,
      products: 2,
    });
    expect(s.counters[1]).toMatchObject({
      displayName: 'maria',
      scans: 3,
      units: 3,
      products: 3,
      scansLastHour: 2,
    });
    expect(s.lateScansPending).toBe(0);
  });

  it('lists every count with its progress and pending late scans', async () => {
    await scan(ctx.counter.header, '111', 3);
    await request(ctx.app).patch(`/api/sessions/${id}`).set(ctx.auth).send({ status: 'completed' });
    await scan(ctx.counter.header, '222', 1); // arrives after closing
    const other = (
      await request(ctx.app).post('/api/sessions').set(ctx.auth).send({ name: 'Vacío' })
    ).body.session.id;

    const res = await request(ctx.app).get('/api/sessions/overview').set(ctx.auth);
    expect(res.status).toBe(200);
    expect(res.body.overview).toEqual([
      {
        sessionId: id,
        expectedProducts: 3,
        countedExpectedProducts: 1,
        scans: 1,
        countedUnits: 3,
        lastScanAt: expect.any(String),
        lateScansPending: 1,
      },
      {
        sessionId: other,
        expectedProducts: 0,
        countedExpectedProducts: 0,
        scans: 0,
        countedUnits: 0,
        lastScanAt: null,
        lateScansPending: 0,
      },
    ]);
  });

  it('is only for the supervisor', async () => {
    expect(
      (await request(ctx.app).get('/api/sessions/overview').set(ctx.counter.header)).status,
    ).toBe(403);
    expect(
      (await request(ctx.app).get(`/api/sessions/${id}/summary`).set(ctx.counter.header)).status,
    ).toBe(403);
    expect((await request(ctx.app).get('/api/sessions/999/summary').set(ctx.auth)).status).toBe(
      404,
    );
  });
});
