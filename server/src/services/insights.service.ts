import { and, eq, gt, gte, sql } from 'drizzle-orm';
import type {
  CounterActivity,
  InsightProduct,
  LiveCount,
  SessionOverview,
  SessionSummary,
} from '@barcode-stocktake/shared';
import type { AppDatabase } from '../db/client';
import { scanEvents, sessionExpectedQuantities, stocktakeSessions, users } from '../db/schema';
import { getLiveCounts } from './scan.service';
import { areasOverview, countedScanFilter } from './area.service';
import { reportForSession } from './varianceReport.service';

const HOUR_MS = 60 * 60 * 1000;
const LIST_LIMIT = 5;

const rowKey = (row: { productId: number | null; barcode: string }) =>
  row.productId !== null ? `p${row.productId}` : `b${row.barcode}`;

/** Progress and activity for every count, in a few grouped queries (for the home screen). */
export function getSessionsOverview(db: AppDatabase): SessionOverview[] {
  const sessions = db.select({ id: stocktakeSessions.id }).from(stocktakeSessions).all();

  const scanTotals = db
    .select({
      sessionId: scanEvents.sessionId,
      scans: sql<number>`count(*)`,
      units: sql<number>`coalesce(sum(${scanEvents.quantity}), 0)`,
      lastScanAt: sql<string | null>`max(${scanEvents.scannedAt})`,
    })
    .from(scanEvents)
    .where(countedScanFilter())
    .groupBy(scanEvents.sessionId)
    .all();

  const lateTotals = db
    .select({ sessionId: scanEvents.sessionId, late: sql<number>`count(*)` })
    .from(scanEvents)
    .where(eq(scanEvents.late, true))
    .groupBy(scanEvents.sessionId)
    .all();

  const expectedTotals = db
    .select({
      sessionId: sessionExpectedQuantities.sessionId,
      expected: sql<number>`count(*)`,
    })
    .from(sessionExpectedQuantities)
    .where(gt(sessionExpectedQuantities.expectedQty, 0))
    .groupBy(sessionExpectedQuantities.sessionId)
    .all();

  const countedExpected = db
    .select({
      sessionId: sessionExpectedQuantities.sessionId,
      counted: sql<number>`count(distinct ${sessionExpectedQuantities.productId})`,
    })
    .from(sessionExpectedQuantities)
    .innerJoin(
      scanEvents,
      and(
        eq(scanEvents.sessionId, sessionExpectedQuantities.sessionId),
        eq(scanEvents.productId, sessionExpectedQuantities.productId),
        countedScanFilter(),
      ),
    )
    .where(gt(sessionExpectedQuantities.expectedQty, 0))
    .groupBy(sessionExpectedQuantities.sessionId)
    .all();

  const bySession = <T extends { sessionId: number }>(rows: T[]) =>
    new Map(rows.map((r) => [r.sessionId, r]));
  const scansBy = bySession(scanTotals);
  const lateBy = bySession(lateTotals);
  const expectedBy = bySession(expectedTotals);
  const countedBy = bySession(countedExpected);

  return sessions.map(({ id }) => ({
    sessionId: id,
    expectedProducts: expectedBy.get(id)?.expected ?? 0,
    countedExpectedProducts: countedBy.get(id)?.counted ?? 0,
    scans: scansBy.get(id)?.scans ?? 0,
    countedUnits: scansBy.get(id)?.units ?? 0,
    lastScanAt: scansBy.get(id)?.lastScanAt ?? null,
    lateScansPending: lateBy.get(id)?.late ?? 0,
  }));
}

/** Per-person activity in one count (accepted scans only), busiest first. */
function counterActivity(db: AppDatabase, sessionId: number, since: string): CounterActivity[] {
  const rows = db
    .select({
      userId: scanEvents.userId,
      displayName: users.displayName,
      scans: sql<number>`count(*)`,
      units: sql<number>`coalesce(sum(${scanEvents.quantity}), 0)`,
      products: sql<number>`count(distinct coalesce('p' || ${scanEvents.productId}, 'b' || ${scanEvents.barcode}))`,
      lastScanAt: sql<string | null>`max(${scanEvents.scannedAt})`,
      scansLastHour: sql<number>`coalesce(sum(case when ${scanEvents.scannedAt} >= ${since} then 1 else 0 end), 0)`,
    })
    .from(scanEvents)
    .leftJoin(users, eq(scanEvents.userId, users.id))
    .where(and(eq(scanEvents.sessionId, sessionId), countedScanFilter()))
    .groupBy(scanEvents.userId)
    .all();

  return rows
    .map((row) => ({
      userId: row.userId,
      displayName: row.displayName ?? 'Sin usuario',
      scans: row.scans,
      units: row.units,
      products: row.products,
      lastScanAt: row.lastScanAt,
      scansLastHour: row.scansLastHour,
    }))
    .sort((a, b) => b.units - a.units || b.scans - a.scans);
}

function toInsight(count: LiveCount, valueVarianceCents: number | null): InsightProduct {
  return {
    productId: count.productId,
    barcode: count.barcode,
    name: count.name,
    expectedQty: count.expectedQty,
    countedQty: count.countedQty,
    variance: count.countedQty - (count.expectedQty ?? 0),
    valueVarianceCents,
  };
}

/** Everything the supervisor's summary needs for one count, computed from real scans. */
export function getSessionSummary(
  db: AppDatabase,
  session: { id: number; status: string },
  now: Date = new Date(),
): SessionSummary {
  const counts = getLiveCounts(db, session.id);
  const report = reportForSession(db, session);
  const valueByKey = new Map(report.rows.map((r) => [rowKey(r), r.valueVarianceCents]));
  const valueOf = (c: LiveCount) => valueByKey.get(rowKey(c)) ?? null;

  const breakdown = { matched: 0, short: 0, over: 0, uncounted: 0, notInFile: 0, unknown: 0 };
  const progress = {
    expectedProducts: 0,
    countedExpectedProducts: 0,
    expectedUnits: 0,
    countedUnits: 0,
  };
  const discrepancies: LiveCount[] = [];
  const uncounted: LiveCount[] = [];

  for (const c of counts) {
    progress.countedUnits += c.countedQty;
    if (c.expectedQty === null) {
      if (c.productId === null) breakdown.unknown += 1;
      else breakdown.notInFile += 1;
      continue;
    }
    progress.expectedUnits += c.expectedQty;
    if (c.expectedQty > 0) {
      progress.expectedProducts += 1;
      if (c.countedQty > 0) progress.countedExpectedProducts += 1;
    }
    if (c.countedQty === 0 && c.expectedQty > 0) {
      breakdown.uncounted += 1;
      uncounted.push(c);
    } else if (c.countedQty === c.expectedQty) {
      breakdown.matched += 1;
    } else if (c.countedQty < c.expectedQty) {
      breakdown.short += 1;
      discrepancies.push(c);
    } else {
      breakdown.over += 1;
      discrepancies.push(c);
    }
  }

  const byMoneyThenUnits = (a: LiveCount, b: LiveCount) =>
    Math.abs(valueOf(b) ?? 0) - Math.abs(valueOf(a) ?? 0) ||
    Math.abs(b.countedQty - (b.expectedQty ?? 0)) - Math.abs(a.countedQty - (a.expectedQty ?? 0));

  const since = new Date(now.getTime() - HOUR_MS).toISOString();
  const lastHour = db
    .select({
      scans: sql<number>`count(*)`,
      units: sql<number>`coalesce(sum(${scanEvents.quantity}), 0)`,
    })
    .from(scanEvents)
    .where(
      and(
        eq(scanEvents.sessionId, session.id),
        countedScanFilter(),
        gte(scanEvents.scannedAt, since),
      ),
    )
    .get();
  const counters = counterActivity(db, session.id, since);
  const late = db
    .select({ n: sql<number>`count(*)` })
    .from(scanEvents)
    .where(and(eq(scanEvents.sessionId, session.id), eq(scanEvents.late, true)))
    .get();

  const t = report.totals;
  const value = report.costEnabled
    ? {
        expectedCents: t.expectedValueCents ?? 0,
        countedCents: t.countedValueCents ?? 0,
        varianceCents: t.valueVarianceCents ?? 0,
      }
    : null;

  return {
    sessionId: session.id,
    generatedAt: now.toISOString(),
    progress,
    breakdown,
    value,
    activity: {
      scans: counters.reduce((sum, c) => sum + c.scans, 0),
      lastScanAt: counters.reduce<string | null>(
        (latest, c) => (c.lastScanAt && (!latest || c.lastScanAt > latest) ? c.lastScanAt : latest),
        null,
      ),
      scansLastHour: lastHour?.scans ?? 0,
      unitsLastHour: lastHour?.units ?? 0,
    },
    counters,
    lateScansPending: late?.n ?? 0,
    areas: areasOverview(db, session.id),
    topDiscrepancies: discrepancies
      .sort(byMoneyThenUnits)
      .slice(0, LIST_LIMIT)
      .map((c) => toInsight(c, valueOf(c))),
    uncounted: uncounted
      .sort(
        (a, b) =>
          (b.expectedUnitCostCents ?? 0) * (b.expectedQty ?? 0) -
            (a.expectedUnitCostCents ?? 0) * (a.expectedQty ?? 0) ||
          (b.expectedQty ?? 0) - (a.expectedQty ?? 0),
      )
      .slice(0, LIST_LIMIT)
      .map((c) => toInsight(c, valueOf(c))),
  };
}
