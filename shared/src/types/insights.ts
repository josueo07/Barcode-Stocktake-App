import type { AreasOverview } from './area.js';

/** Quick numbers for each count on the supervisor's home screen. */
export interface SessionOverview {
  sessionId: number;
  /** Products in the pharmacy's file with an expected quantity above 0. */
  expectedProducts: number;
  /** Of those, how many have been scanned at least once. */
  countedExpectedProducts: number;
  scans: number;
  countedUnits: number;
  lastScanAt: string | null;
  /** Scans that arrived after closing and wait for the supervisor. */
  lateScansPending: number;
}

/** What one person has counted in a session. */
export interface CounterActivity {
  /** Null for scans recorded before accounts existed. */
  userId: number | null;
  displayName: string;
  scans: number;
  units: number;
  /** Different products (or unknown codes) this person scanned. */
  products: number;
  lastScanAt: string | null;
  scansLastHour: number;
}

/** A product row shown in the supervisor's analysis lists. */
export interface InsightProduct {
  productId: number | null;
  barcode: string;
  name: string | null;
  expectedQty: number | null;
  countedQty: number;
  /** countedQty − expectedQty (expected counts as 0 when the product isn't in the file). */
  variance: number;
  /** Difference in money (cents), when a cost is known. */
  valueVarianceCents: number | null;
}

/** Analysis of one count for the supervisor: progress, differences, people and alerts. */
export interface SessionSummary {
  sessionId: number;
  generatedAt: string;
  progress: {
    expectedProducts: number;
    countedExpectedProducts: number;
    expectedUnits: number;
    countedUnits: number;
  };
  /** How the products in the count compare with the file. */
  breakdown: {
    /** Counted exactly what the file says. */
    matched: number;
    /** Counted, but fewer than the file says. */
    short: number;
    /** Counted more than the file says. */
    over: number;
    /** In the file and not scanned yet. */
    uncounted: number;
    /** Scanned, known product, but not in the file. */
    notInFile: number;
    /** Scanned code that matches no product (no name). */
    unknown: number;
  };
  /** Money totals, when any cost is known. */
  value: { expectedCents: number; countedCents: number; varianceCents: number } | null;
  activity: {
    scans: number;
    lastScanAt: string | null;
    scansLastHour: number;
    unitsLastHour: number;
  };
  counters: CounterActivity[];
  lateScansPending: number;
  /** Delegation by areas: how many are pending, in progress, done, recounting, to review. */
  areas: AreasOverview;
  /** Counted products whose quantity differs most from the file (up to 5). */
  topDiscrepancies: InsightProduct[];
  /** Products from the file still at 0, largest first (up to 5). */
  uncounted: InsightProduct[];
}
