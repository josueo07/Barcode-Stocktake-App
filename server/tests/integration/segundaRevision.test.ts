import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import pino from 'pino';
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { createRequestLogger } from '../../src/middleware/requestLogger';
import { importCsv, parseCostCents, parseQuantity } from '../../src/services/csvImport.service';
import { activateSession, createTestApp } from '../testApp';

function scan(barcode: string, extra: Record<string, unknown> = {}) {
  return {
    clientScanId: uuidv4(),
    barcode,
    quantity: 1,
    scannedAt: new Date().toISOString(),
    ...extra,
  };
}

describe('Second review fixes', () => {
  let ctx: ReturnType<typeof createTestApp>;

  const newSession = async (name: string) => {
    const res = await request(ctx.app).post('/api/sessions').set(ctx.auth).send({ name });
    return res.body.session.id as number;
  };

  beforeEach(() => {
    ctx = createTestApp();
  });

  it('never writes the login token to the request log', async () => {
    const lines: string[] = [];
    const app = express();
    app.use(createRequestLogger(pino({}, { write: (line: string) => lines.push(line) })));
    app.get('/', (_req, res) => {
      res.send('ok');
    });
    await request(app).get('/').set('Authorization', 'Bearer token-secreto');
    const log = lines.join('');
    expect(log).not.toContain('token-secreto');
    expect(log).toContain('[oculto]');
  });

  it('answers 400, not 500, to a body that is not valid JSON', async () => {
    const res = await request(ctx.app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{roto');
    expect(res.status).toBe(400);
  });

  it('marks only the bad scan of a batch as an error and keeps the rest', async () => {
    const id = await newSession('Lote');
    activateSession(ctx.db, id);
    const good = scan('111');
    const bad = scan('9'.repeat(70));
    const after = scan('111', { quantity: 2 });
    const res = await request(ctx.app)
      .post(`/api/sessions/${id}/scans/batch`)
      .set(ctx.counter.header)
      .send({ scans: [good, bad, after] });
    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([
      { clientScanId: good.clientScanId, status: 'accepted' },
      expect.objectContaining({ clientScanId: bad.clientScanId, status: 'error' }),
      { clientScanId: after.clientScanId, status: 'accepted' },
    ]);
    const counts = await request(ctx.app).get(`/api/sessions/${id}/counts`).set(ctx.auth);
    expect(counts.body.counts).toEqual([expect.objectContaining({ countedQty: 3 })]);
  });

  describe('numbers in the inventory file', () => {
    it('reads thousands separators and refuses ambiguous decimals', () => {
      expect(parseQuantity('1,200')).toBe(1200);
      expect(parseQuantity('12.0')).toBe(12);
      expect(parseQuantity('1,5')).toBeNull();
      expect(parseCostCents('$1,234.50')).toBe(123450);
      expect(parseCostCents('12,50')).toBe(1250);
      expect(parseCostCents('1,2,3')).toBe('invalid');
    });

    it('reads a decimal comma in semicolon files (Excel in Spanish)', () => {
      expect(parseCostCents('12,50', true)).toBe(1250);
      expect(parseCostCents('1.234,50', true)).toBe(123450);
      expect(parseQuantity('1.200', true)).toBe(1200);
      expect(parseQuantity('1,5', true)).toBeNull();
    });

    it('imports "12,50" from a semicolon CSV as $12.50, not $1,250', async () => {
      const id = await newSession('Coma');
      const summary = importCsv(
        ctx.db,
        id,
        Buffer.from('UPC;Nombre;Cantidad;Costo\n111;Gasas;3;12,50\n'),
      );
      expect(summary.errors).toEqual([]);
      const report = await request(ctx.app)
        .get(`/api/sessions/${id}/variance-report`)
        .set(ctx.auth);
      expect(report.body.report.rows[0]).toMatchObject({ expectedQty: 3, unitCostCents: 1250 });
    });
  });

  it('replaces the previous file on re-import, keeping manual entries and skipped rows', async () => {
    const id = await newSession('Reimportar');
    importCsv(ctx.db, id, Buffer.from('UPC,Nombre,Cantidad\n111,A,5\n222,B,7\n333,C,9\n'));
    await request(ctx.app)
      .post(`/api/sessions/${id}/expected-quantities`)
      .set(ctx.auth)
      .send({ barcode: '444', expectedQty: 1, name: 'D', sku: 'D-1' });

    // 222 is gone from the corrected file; 333's row has a bad quantity.
    const summary = importCsv(
      ctx.db,
      id,
      Buffer.from('UPC,Nombre,Cantidad\n111,A,6\n333,C,nueve\n'),
    );
    expect(summary.rowsSkipped).toBe(1);

    const res = await request(ctx.app).get(`/api/sessions/${id}/expected-quantities`).set(ctx.auth);
    const byCode = Object.fromEntries(
      (res.body.expectedQuantities as { barcode: string; expectedQty: number }[]).map((r) => [
        r.barcode,
        r.expectedQty,
      ]),
    );
    expect(byCode).toEqual({ '111': 6, '333': 9, '444': 1 });
  });

  it('adds a manual expected quantity to the product with the other leading-zero form', async () => {
    const id = await newSession('Manual');
    importCsv(ctx.db, id, Buffer.from('UPC,Nombre,Cantidad\n012345678905,Jarabe,2\n'));
    const res = await request(ctx.app)
      .post(`/api/sessions/${id}/expected-quantities`)
      .set(ctx.auth)
      .send({ barcode: '12345678905', expectedQty: 4 });
    expect(res.status).toBe(201);
    const list = await request(ctx.app)
      .get(`/api/sessions/${id}/expected-quantities`)
      .set(ctx.auth);
    expect(list.body.expectedQuantities).toEqual([
      expect.objectContaining({ barcode: '012345678905', expectedQty: 4 }),
    ]);
  });

  it('answers 409 with a clear message when the new product SKU is taken', async () => {
    const id = await newSession('SKU');
    await request(ctx.app)
      .post(`/api/sessions/${id}/expected-quantities`)
      .set(ctx.auth)
      .send({ barcode: '555', expectedQty: 1, name: 'E', sku: 'X-1' });
    const res = await request(ctx.app)
      .post(`/api/sessions/${id}/expected-quantities`)
      .set(ctx.auth)
      .send({ barcode: '666', expectedQty: 1, name: 'F', sku: 'X-1' });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain('X-1');
  });

  it("keeps a closed count's report as it was when it closed", async () => {
    const closed = await newSession('Cerrado');
    importCsv(ctx.db, closed, Buffer.from('UPC,Nombre,Cantidad\n111,Nombre viejo,2\n'));
    activateSession(ctx.db, closed);
    await request(ctx.app).post(`/api/sessions/${closed}/scans`).set(ctx.auth).send(scan('111'));
    // A code nobody named yet in the closed count.
    await request(ctx.app).post(`/api/sessions/${closed}/scans`).set(ctx.auth).send(scan('777'));
    await request(ctx.app)
      .patch(`/api/sessions/${closed}`)
      .set(ctx.auth)
      .send({ status: 'completed' });
    const before = (
      await request(ctx.app).get(`/api/sessions/${closed}/variance-report`).set(ctx.auth)
    ).body.report.rows;

    // A later count renames the product and names the unknown code.
    const later = await newSession('Siguiente');
    importCsv(ctx.db, later, Buffer.from('UPC,Nombre,Cantidad\n111,Nombre nuevo,2\n'));
    activateSession(ctx.db, later);
    await request(ctx.app)
      .post(`/api/sessions/${later}/scans`)
      .set(ctx.auth)
      .send(scan('777', { newProductName: 'Producto nuevo' }));

    const after = await request(ctx.app)
      .get(`/api/sessions/${closed}/variance-report`)
      .set(ctx.auth);
    expect(after.body.report.rows).toEqual(before);
    expect(after.body.report.rows).toContainEqual(
      expect.objectContaining({ barcode: '111', name: 'Nombre viejo' }),
    );
    const csv = await request(ctx.app)
      .get(`/api/sessions/${closed}/variance-report/export`)
      .set(ctx.auth);
    expect(csv.text).toContain('Nombre viejo');

    const scans = await request(ctx.app).get(`/api/sessions/${closed}/scans`).set(ctx.auth);
    expect(
      scans.body.scans.find((s: { barcode: string }) => s.barcode === '777').productId,
    ).toBeNull();
  });

  it('puts codes scanned before the file was imported on the same row as their expected quantity', async () => {
    const id = await newSession('Escanear antes del archivo');
    activateSession(ctx.db, id);
    await request(ctx.app)
      .post(`/api/sessions/${id}/scans`)
      .set(ctx.counter.header)
      .send(scan('0801108110031', { quantity: 2 }));

    importCsv(ctx.db, id, Buffer.from('UPC,Nombre,Cantidad\n801108110031,Vendas,5\n'));

    const report = await request(ctx.app).get(`/api/sessions/${id}/variance-report`).set(ctx.auth);
    expect(report.body.report.rows).toEqual([
      expect.objectContaining({ name: 'Vendas', expectedQty: 5, countedQty: 2, variance: -3 }),
    ]);
  });
});
