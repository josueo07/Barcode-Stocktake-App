/**
 * An area of the store (aisle, shelf, back room…) that the leader delegates to one person.
 * - pending: nobody has scanned in the current round yet,
 * - in_progress: someone scanned in the current round,
 * - done: the responsible person (or the leader) marked it finished.
 * A recount starts a new round: earlier rounds' scans are kept but no longer counted.
 */
export type AreaStatus = 'pending' | 'in_progress' | 'done';

/** Why a scan needs the leader's attention. Null when it doesn't. */
export type ScanReviewReason =
  /** Its author is no longer the area's responsible (the area was reassigned before syncing). */
  | 'reassigned'
  /** It arrived after the area was marked done (it still counts). */
  | 'after_done'
  /** It belongs to a round replaced by a recount (kept, not counted). */
  | 'old_round'
  /** The count has areas but the scan came without one (e.g. queued by an older app version). */
  | 'no_area';

export interface SessionArea {
  id: number;
  sessionId: number;
  name: string;
  assignedUserId: number | null;
  assignedUserName: string | null;
  status: AreaStatus;
  /** 1 for the first count; 2, 3… after each recount. */
  round: number;
  /** What the leader asked to check, when a recount was requested. */
  recountNote: string | null;
  completedAt: string | null;
  completedByUserId: number | null;
  createdAt: string;
  updatedAt: string;
}

/** Progress of one area in its current round, plus scans the leader should look at. */
export interface AreaProgress {
  scans: number;
  units: number;
  products: number;
  lastScanAt: string | null;
  /** People who scanned in the current round (more than one after a reassignment). */
  authors: { userId: number | null; displayName: string; scans: number; units: number }[];
  /** Scans waiting for the leader (reassigned before syncing, after done, no area). */
  needsReview: number;
  /** Scans kept but not counted (replaced by a recount or excluded by the leader). */
  excluded: number;
}

export interface SessionAreaWithProgress extends SessionArea {
  progress: AreaProgress;
}

export type AreaEventType =
  | 'created'
  | 'assigned'
  | 'renamed'
  | 'done'
  | 'reopened'
  | 'recount'
  | 'deleted';

/** One line of an area's history: who did what, when. */
export interface AreaEvent {
  id: number;
  areaId: number;
  type: AreaEventType;
  actorUserId: number | null;
  actorName: string | null;
  fromUserId: number | null;
  toUserId: number | null;
  round: number;
  note: string | null;
  createdAt: string;
}

/** A scan the leader should resolve, with its author and area. */
export interface ScanForReview {
  id: number;
  areaId: number | null;
  areaName: string | null;
  areaRound: number | null;
  userId: number | null;
  authorName: string | null;
  barcode: string;
  productName: string | null;
  quantity: number;
  scannedAt: string;
  syncedAt: string;
  reason: ScanReviewReason;
  /** True when this scan is part of the verified total. */
  counted: boolean;
}

export interface AreasOverview {
  total: number;
  pending: number;
  inProgress: number;
  done: number;
  /** Areas in a recount round that aren't done yet. */
  recounting: number;
  needsReview: number;
}

export interface CreateAreaInput {
  name: string;
  assignedUserId?: number | null;
}

export interface UpdateAreaInput {
  name?: string;
  assignedUserId?: number | null;
}

export interface RecountAreaInput {
  note?: string | null;
  /** Optionally give the recount to someone else. */
  assignedUserId?: number | null;
}
