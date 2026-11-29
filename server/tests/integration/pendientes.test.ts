import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { TEST_PIN, createTestApp } from '../testApp';

function scan(barcode: string) {
  return { clientScanId: uuidv4(), barcode, quantity: 1, scannedAt: new Date().toISOString() };
}

describe('Leftovers from the review', () => {
  let ctx: ReturnType<typeof createTestApp>;

  beforeEach(() => {
    ctx = createTestApp();
  });

  it('lets the supervisor discard late scans without changing the report', async () => {
    const id = (await request(ctx.app).post('/api/sessions').set(ctx.auth).send({ name: 'T' })).body
      .session.id as number;
    await request(ctx.app).patch(`/api/sessions/${id}`).set(ctx.auth).send({ status: 'active' });
    await request(ctx.app)
      .post(`/api/sessions/${id}/scans`)
      .set(ctx.counter.header)
      .send(scan('111'));
    await request(ctx.app).patch(`/api/sessions/${id}`).set(ctx.auth).send({ status: 'completed' });
    await request(ctx.app)
      .post(`/api/sessions/${id}/scans`)
      .set(ctx.counter.header)
      .send(scan('111'));

    const late = (await request(ctx.app).get(`/api/sessions/${id}/late-scans`).set(ctx.auth)).body
      .scans as { id: number }[];
    expect(late).toHaveLength(1);
    const before = (await request(ctx.app).get(`/api/sessions/${id}/variance-report`).set(ctx.auth))
      .body.report.rows;

    const forbidden = await request(ctx.app)
      .post(`/api/sessions/${id}/late-scans/reject`)
      .set(ctx.counter.header)
      .send({ scanIds: [late[0]!.id] });
    expect(forbidden.status).toBe(403);

    const res = await request(ctx.app)
      .post(`/api/sessions/${id}/late-scans/reject`)
      .set(ctx.auth)
      .send({ scanIds: [late[0]!.id] });
    expect(res.body).toEqual({ rejected: 1 });
    expect(
      (await request(ctx.app).get(`/api/sessions/${id}/late-scans`).set(ctx.auth)).body.scans,
    ).toEqual([]);
    expect(
      (await request(ctx.app).get(`/api/sessions/${id}/variance-report`).set(ctx.auth)).body.report
        .rows,
    ).toEqual(before);
  });

  it('only discards late scans, never counted ones', async () => {
    const id = (await request(ctx.app).post('/api/sessions').set(ctx.auth).send({ name: 'T' })).body
      .session.id as number;
    await request(ctx.app).patch(`/api/sessions/${id}`).set(ctx.auth).send({ status: 'active' });
    await request(ctx.app).post(`/api/sessions/${id}/scans`).set(ctx.auth).send(scan('111'));
    const counted = (await request(ctx.app).get(`/api/sessions/${id}/scans`).set(ctx.auth)).body
      .scans[0].id as number;
    const res = await request(ctx.app)
      .post(`/api/sessions/${id}/late-scans/reject`)
      .set(ctx.auth)
      .send({ scanIds: [counted] });
    expect(res.body).toEqual({ rejected: 0 });
  });

  it('locks "change PIN" after 5 wrong current PINs', async () => {
    const tryChange = (currentPin: string) =>
      request(ctx.app)
        .post('/api/auth/me/pin')
        .set(ctx.counter.header)
        .send({ currentPin, newPin: 'nuevo-pin-456' });
    for (let i = 0; i < 5; i += 1) {
      expect((await tryChange('incorrecto')).status).toBe(400);
    }
    // Even the right PIN is refused while locked.
    expect((await tryChange(TEST_PIN)).status).toBe(429);
  });
});
