import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type {
  AreaEvent,
  AreaEventType,
  AreasOverview,
  AuthUser,
  CreateAreaInput,
  RecountAreaInput,
  ScanForReview,
  ScanReviewReason,
  ScanSubmission,
  SessionArea,
  SessionAreaWithProgress,
  UpdateAreaInput,
} from '@barcode-stocktake/shared';
import type { AppDatabase } from '../db/client';
import {
  areaEvents,
  products,
  scanEvents,
  sessionAreas,
  stocktakeSessions,
  users,
} from '../db/schema';
import { AppError } from '../middleware/errorHandler';

type AreaRow = typeof sessionAreas.$inferSelect;
type Actor = Pick<AuthUser, 'id' | 'role'>;

/** Scans that are part of the verified total: not late, not replaced by a recount, not excluded. */
export function countedScanFilter() {
  return and(eq(scanEvents.late, false), eq(scanEvents.excluded, false));
}

function now(): string {
  return new Date().toISOString();
}

function toArea(row: AreaRow, assignedUserName: string | null): SessionArea {
  return {
    id: row.id,
    sessionId: row.sessionId,
    name: row.name,
    assignedUserId: row.assignedUserId,
    assignedUserName,
    status: row.status,
    round: row.round,
    recountNote: row.recountNote,
    completedAt: row.completedAt,
    completedByUserId: row.completedByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function sessionOrThrow(db: AppDatabase, sessionId: number) {
  const session = db
    .select()
    .from(stocktakeSessions)
    .where(eq(stocktakeSessions.id, sessionId))
    .get();
  if (!session) throw new AppError(`Conteo ${sessionId} no encontrado (not found)`, 404);
  return session;
}

function assertSessionOpen(db: AppDatabase, sessionId: number) {
  const session = sessionOrThrow(db, sessionId);
  if (session.status === 'completed') {
    throw new AppError('Este conteo está cerrado; ya no se pueden cambiar sus áreas.', 409);
  }
  return session;
}

export function getAreaOrThrow(db: AppDatabase, sessionId: number, areaId: number): AreaRow {
  const area = db
    .select()
    .from(sessionAreas)
    .where(and(eq(sessionAreas.id, areaId), eq(sessionAreas.sessionId, sessionId)))
    .get();
  if (!area) throw new AppError('Área no encontrada en este conteo.', 404);
  return area;
}

function activeUserOrThrow(db: AppDatabase, userId: number) {
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user || !user.active) throw new AppError('Esa persona no existe o está desactivada.', 400);
  return user;
}

function assertUniqueName(db: AppDatabase, sessionId: number, name: string, exceptId?: number) {
  const clash = db
    .select({ id: sessionAreas.id })
    .from(sessionAreas)
    .where(
      and(eq(sessionAreas.sessionId, sessionId), sql`lower(${sessionAreas.name}) = lower(${name})`),
    )
    .all()
    .find((row) => row.id !== exceptId);
  if (clash) throw new AppError(`Ya hay un área llamada «${name}» en este conteo.`, 409);
}

function logEvent(
  db: AppDatabase,
  area: Pick<AreaRow, 'id' | 'sessionId' | 'round'>,
  type: AreaEventType,
  actorUserId: number | null,
  extra: { fromUserId?: number | null; toUserId?: number | null; note?: string | null } = {},
) {
  db.insert(areaEvents)
    .values({
      sessionId: area.sessionId,
      areaId: area.id,
      type,
      actorUserId,
      fromUserId: extra.fromUserId ?? null,
      toUserId: extra.toUserId ?? null,
      round: area.round,
      note: extra.note ?? null,
    })
    .run();
}

function userNames(db: AppDatabase): Map<number, string> {
  return new Map(
    db
      .select({ id: users.id, name: users.displayName })
      .from(users)
      .all()
      .map((u) => [u.id, u.name]),
  );
}

/** Whether the session has any areas (scans without one are then flagged for the leader). */
export function sessionHasAreas(db: AppDatabase, sessionId: number): boolean {
  return !!db
    .select({ id: sessionAreas.id })
    .from(sessionAreas)
    .where(eq(sessionAreas.sessionId, sessionId))
    .get();
}

/**
 * Areas of a session with their progress in the current round. A counter only gets the areas
 * assigned to them; the leader gets all of them.
 */
export function listAreas(
  db: AppDatabase,
  sessionId: number,
  viewer: Actor,
): SessionAreaWithProgress[] {
  sessionOrThrow(db, sessionId);
  const rows = db
    .select()
    .from(sessionAreas)
    .where(
      viewer.role === 'supervisor'
        ? eq(sessionAreas.sessionId, sessionId)
        : and(eq(sessionAreas.sessionId, sessionId), eq(sessionAreas.assignedUserId, viewer.id)),
    )
    .orderBy(asc(sessionAreas.id))
    .all();
  if (rows.length === 0) return [];

  const names = userNames(db);
  const areaIds = rows.map((r) => r.id);
  const scans = db
    .select({
      areaId: scanEvents.areaId,
      areaRound: scanEvents.areaRound,
      userId: scanEvents.userId,
      productId: scanEvents.productId,
      barcode: scanEvents.barcode,
      quantity: scanEvents.quantity,
      late: scanEvents.late,
      excluded: scanEvents.excluded,
      reviewReason: scanEvents.reviewReason,
      reviewedAt: scanEvents.reviewedAt,
      scannedAt: scanEvents.scannedAt,
    })
    .from(scanEvents)
    .where(and(eq(scanEvents.sessionId, sessionId), inArray(scanEvents.areaId, areaIds)))
    .all();

  return rows.map((row) => {
    const mine = scans.filter((s) => s.areaId === row.id);
    const counted = mine.filter((s) => !s.late && !s.excluded);
    const authors = new Map<number | null, { scans: number; units: number }>();
    const productKeys = new Set<string>();
    let lastScanAt: string | null = null;
    for (const s of counted) {
      const a = authors.get(s.userId) ?? { scans: 0, units: 0 };
      a.scans += 1;
      a.units += s.quantity;
      authors.set(s.userId, a);
      productKeys.add(s.productId !== null ? `p${s.productId}` : `b${s.barcode}`);
      if (!lastScanAt || s.scannedAt > lastScanAt) lastScanAt = s.scannedAt;
    }
    return {
      ...toArea(row, row.assignedUserId !== null ? (names.get(row.assignedUserId) ?? null) : null),
      progress: {
        scans: counted.length,
        units: counted.reduce((sum, s) => sum + s.quantity, 0),
        products: productKeys.size,
        lastScanAt,
        authors: Array.from(authors.entries()).map(([userId, a]) => ({
          userId,
          displayName: userId !== null ? (names.get(userId) ?? 'Persona borrada') : 'Sin cuenta',
          ...a,
        })),
        needsReview: mine.filter((s) => s.reviewReason !== null && s.reviewedAt === null).length,
        excluded: mine.filter((s) => s.excluded).length,
      },
    };
  });
}

export function areasOverview(db: AppDatabase, sessionId: number): AreasOverview {
  const areas = db
    .select({ status: sessionAreas.status, round: sessionAreas.round })
    .from(sessionAreas)
    .where(eq(sessionAreas.sessionId, sessionId))
    .all();
  const needsReview =
    db
      .select({ n: sql<number>`count(*)` })
      .from(scanEvents)
      .where(
        and(
          eq(scanEvents.sessionId, sessionId),
          isNotNull(scanEvents.reviewReason),
          isNull(scanEvents.reviewedAt),
        ),
      )
      .get()?.n ?? 0;
  return {
    total: areas.length,
    pending: areas.filter((a) => a.status === 'pending').length,
    inProgress: areas.filter((a) => a.status === 'in_progress').length,
    done: areas.filter((a) => a.status === 'done').length,
    recounting: areas.filter((a) => a.round > 1 && a.status !== 'done').length,
    needsReview,
  };
}

export function createArea(
  db: AppDatabase,
  sessionId: number,
  input: CreateAreaInput,
  actor: Actor,
): SessionArea {
  assertSessionOpen(db, sessionId);
  const name = input.name.trim();
  assertUniqueName(db, sessionId, name);
  const assignee = input.assignedUserId ? activeUserOrThrow(db, input.assignedUserId) : null;
  return db.transaction(() => {
    const row = db
      .insert(sessionAreas)
      .values({ sessionId, name, assignedUserId: assignee?.id ?? null })
      .returning()
      .get();
    logEvent(db, row, 'created', actor.id, { toUserId: assignee?.id ?? null });
    return toArea(row, assignee?.displayName ?? null);
  });
}

/**
 * Renames and/or (re)assigns an area. Scans already made keep their author and area: a
 * reassignment only changes who may continue it.
 */
export function updateArea(
  db: AppDatabase,
  sessionId: number,
  areaId: number,
  input: UpdateAreaInput,
  actor: Actor,
): SessionArea {
  assertSessionOpen(db, sessionId);
  const area = getAreaOrThrow(db, sessionId, areaId);
  const name = input.name?.trim();
  if (name !== undefined && name !== area.name) assertUniqueName(db, sessionId, name, area.id);
  const reassign =
    input.assignedUserId !== undefined && input.assignedUserId !== area.assignedUserId;
  if (reassign && input.assignedUserId) activeUserOrThrow(db, input.assignedUserId);

  return db.transaction(() => {
    const updated = db
      .update(sessionAreas)
      .set({
        ...(name !== undefined ? { name } : {}),
        ...(reassign ? { assignedUserId: input.assignedUserId ?? null } : {}),
        updatedAt: now(),
      })
      .where(eq(sessionAreas.id, area.id))
      .returning()
      .get();
    if (name !== undefined && name !== area.name) {
      logEvent(db, updated, 'renamed', actor.id, { note: `${area.name} → ${name}` });
    }
    if (reassign) {
      logEvent(db, updated, 'assigned', actor.id, {
        fromUserId: area.assignedUserId,
        toUserId: input.assignedUserId ?? null,
      });
    }
    const names = userNames(db);
    return toArea(
      updated,
      updated.assignedUserId !== null ? (names.get(updated.assignedUserId) ?? null) : null,
    );
  });
}

/** Only an area nobody has scanned in can be deleted, so no reading loses its area. */
export function deleteArea(db: AppDatabase, sessionId: number, areaId: number, actor: Actor) {
  assertSessionOpen(db, sessionId);
  const area = getAreaOrThrow(db, sessionId, areaId);
  const used = db
    .select({ id: scanEvents.id })
    .from(scanEvents)
    .where(eq(scanEvents.areaId, area.id))
    .get();
  if (used) {
    throw new AppError(
      'Esta área ya tiene lecturas; no se puede borrar. Puedes renombrarla o reasignarla.',
      409,
    );
  }
  db.transaction(() => {
    logEvent(db, area, 'deleted', actor.id, { note: area.name });
    db.delete(sessionAreas).where(eq(sessionAreas.id, area.id)).run();
  });
}

/** The responsible person (or the leader) says the area is finished. */
export function markAreaDone(
  db: AppDatabase,
  sessionId: number,
  areaId: number,
  actor: Actor,
): SessionArea {
  const session = sessionOrThrow(db, sessionId);
  const area = getAreaOrThrow(db, sessionId, areaId);
  if (actor.role !== 'supervisor' && area.assignedUserId !== actor.id) {
    throw new AppError('Esta área no está asignada a ti.', 403);
  }
  if (session.status !== 'active') {
    throw new AppError('El conteo no está en curso.', 409);
  }
  if (area.status === 'done') return toArea(area, null);
  return db.transaction(() => {
    const updated = db
      .update(sessionAreas)
      .set({ status: 'done', completedAt: now(), completedByUserId: actor.id, updatedAt: now() })
      .where(eq(sessionAreas.id, area.id))
      .returning()
      .get();
    logEvent(db, updated, 'done', actor.id);
    return toArea(updated, null);
  });
}

/** The leader reopens a finished area so its responsible can keep scanning (same round). */
export function reopenArea(
  db: AppDatabase,
  sessionId: number,
  areaId: number,
  actor: Actor,
): SessionArea {
  assertSessionOpen(db, sessionId);
  const area = getAreaOrThrow(db, sessionId, areaId);
  if (area.status !== 'done') return toArea(area, null);
  return db.transaction(() => {
    const updated = db
      .update(sessionAreas)
      .set({ status: 'in_progress', completedAt: null, completedByUserId: null, updatedAt: now() })
      .where(eq(sessionAreas.id, area.id))
      .returning()
      .get();
    logEvent(db, updated, 'reopened', actor.id);
    return toArea(updated, null);
  });
}

/**
 * The leader asks for the area to be counted again. A new round starts; every scan of earlier
 * rounds stays stored (with its author and area) but leaves the verified total, so the report
 * counts the area once: with the recount. Scans of the old round still queued on a phone are
 * recognised by their round when they arrive and are kept the same way.
 */
export function requestRecount(
  db: AppDatabase,
  sessionId: number,
  areaId: number,
  input: RecountAreaInput,
  actor: Actor,
): { area: SessionArea; excludedScans: number } {
  const session = assertSessionOpen(db, sessionId);
  if (session.status !== 'active') throw new AppError('El conteo no está en curso.', 409);
  const area = getAreaOrThrow(db, sessionId, areaId);
  const reassign =
    input.assignedUserId !== undefined && input.assignedUserId !== area.assignedUserId;
  if (reassign && input.assignedUserId) activeUserOrThrow(db, input.assignedUserId);
  const note = input.note?.trim() || null;

  return db.transaction(() => {
    const round = area.round + 1;
    const excludedScans = db
      .update(scanEvents)
      .set({ excluded: true })
      .where(
        and(
          eq(scanEvents.areaId, area.id),
          eq(scanEvents.excluded, false),
          or(isNull(scanEvents.areaRound), lt(scanEvents.areaRound, round)),
        ),
      )
      .run().changes;
    const updated = db
      .update(sessionAreas)
      .set({
        round,
        status: 'pending',
        recountNote: note,
        completedAt: null,
        completedByUserId: null,
        ...(reassign ? { assignedUserId: input.assignedUserId ?? null } : {}),
        updatedAt: now(),
      })
      .where(eq(sessionAreas.id, area.id))
      .returning()
      .get();
    if (reassign) {
      logEvent(db, area, 'assigned', actor.id, {
        fromUserId: area.assignedUserId,
        toUserId: input.assignedUserId ?? null,
      });
    }
    logEvent(db, updated, 'recount', actor.id, {
      note: note
        ? `${note} (${excludedScans} lecturas anteriores sustituidas)`
        : `${excludedScans} lecturas anteriores sustituidas`,
    });
    const names = userNames(db);
    return {
      area: toArea(
        updated,
        updated.assignedUserId !== null ? (names.get(updated.assignedUserId) ?? null) : null,
      ),
      excludedScans,
    };
  });
}

export function listAreaEvents(db: AppDatabase, sessionId: number, areaId?: number): AreaEvent[] {
  sessionOrThrow(db, sessionId);
  const names = userNames(db);
  return db
    .select()
    .from(areaEvents)
    .where(
      areaId !== undefined
        ? and(eq(areaEvents.sessionId, sessionId), eq(areaEvents.areaId, areaId))
        : eq(areaEvents.sessionId, sessionId),
    )
    .orderBy(desc(areaEvents.id))
    .all()
    .map((e) => ({
      id: e.id,
      areaId: e.areaId,
      type: e.type,
      actorUserId: e.actorUserId,
      actorName: e.actorUserId !== null ? (names.get(e.actorUserId) ?? null) : null,
      fromUserId: e.fromUserId,
      toUserId: e.toUserId,
      round: e.round,
      note: e.note,
      createdAt: e.createdAt,
    }));
}

/** True when the user was at some point responsible for the area. */
function wasEverAssigned(db: AppDatabase, areaId: number, userId: number): boolean {
  return !!db
    .select({ id: areaEvents.id })
    .from(areaEvents)
    .where(
      and(
        eq(areaEvents.areaId, areaId),
        inArray(areaEvents.type, ['created', 'assigned', 'recount']),
        eq(areaEvents.toUserId, userId),
      ),
    )
    .get();
}

export interface ScanAreaPlacement {
  areaId: number | null;
  areaRound: number | null;
  excluded: boolean;
  reviewReason: ScanReviewReason | null;
}

/**
 * Decides where an arriving scan goes. A scan is never dropped for having been made under an
 * assignment that changed while the phone was offline: it keeps its author and area and is
 * flagged for the leader. Only someone who was never responsible for the area is refused.
 */
export function placeScanInArea(
  db: AppDatabase,
  sessionId: number,
  submission: ScanSubmission,
  userId: number | null,
): ScanAreaPlacement {
  const author = userId !== null ? db.select().from(users).where(eq(users.id, userId)).get() : null;
  const isLeader = author?.role === 'supervisor';

  if (submission.areaId === undefined) {
    const flag = !isLeader && sessionHasAreas(db, sessionId);
    return {
      areaId: null,
      areaRound: null,
      excluded: false,
      reviewReason: flag ? 'no_area' : null,
    };
  }

  const area = db
    .select()
    .from(sessionAreas)
    .where(and(eq(sessionAreas.id, submission.areaId), eq(sessionAreas.sessionId, sessionId)))
    .get();
  if (!area) {
    // The area was deleted while the phone was offline: keep the reading, let the leader place it.
    return { areaId: null, areaRound: null, excluded: false, reviewReason: 'no_area' };
  }

  let reviewReason: ScanReviewReason | null = null;
  if (!isLeader && area.assignedUserId !== userId) {
    if (userId === null || !wasEverAssigned(db, area.id, userId)) {
      throw new AppError('Esta área no está asignada a ti.', 403);
    }
    reviewReason = 'reassigned';
  }

  const round = Math.min(submission.areaRound ?? area.round, area.round);
  if (round < area.round) {
    return { areaId: area.id, areaRound: round, excluded: true, reviewReason: 'old_round' };
  }
  if (area.status === 'done') reviewReason ??= 'after_done';
  return { areaId: area.id, areaRound: round, excluded: false, reviewReason };
}

/** First counted scan of a round moves the area from pending to in progress. */
export function markAreaStarted(db: AppDatabase, areaId: number) {
  db.update(sessionAreas)
    .set({ status: 'in_progress', updatedAt: now() })
    .where(and(eq(sessionAreas.id, areaId), eq(sessionAreas.status, 'pending')))
    .run();
}

/** Scans that wait for the leader: reassigned before syncing, after done, old round, no area. */
export function listScansForReview(
  db: AppDatabase,
  sessionId: number,
  includeReviewed = false,
): ScanForReview[] {
  sessionOrThrow(db, sessionId);
  const names = userNames(db);
  return db
    .select({
      id: scanEvents.id,
      areaId: scanEvents.areaId,
      areaName: sessionAreas.name,
      areaRound: scanEvents.areaRound,
      userId: scanEvents.userId,
      barcode: scanEvents.barcode,
      productName: products.name,
      quantity: scanEvents.quantity,
      scannedAt: scanEvents.scannedAt,
      syncedAt: scanEvents.syncedAt,
      reviewReason: scanEvents.reviewReason,
      late: scanEvents.late,
      excluded: scanEvents.excluded,
    })
    .from(scanEvents)
    .leftJoin(sessionAreas, eq(scanEvents.areaId, sessionAreas.id))
    .leftJoin(products, eq(scanEvents.productId, products.id))
    .where(
      and(
        eq(scanEvents.sessionId, sessionId),
        isNotNull(scanEvents.reviewReason),
        includeReviewed ? undefined : isNull(scanEvents.reviewedAt),
      ),
    )
    .orderBy(asc(scanEvents.scannedAt))
    .all()
    .map((s) => ({
      id: s.id,
      areaId: s.areaId,
      areaName: s.areaName ?? null,
      areaRound: s.areaRound,
      userId: s.userId,
      authorName: s.userId !== null ? (names.get(s.userId) ?? null) : null,
      barcode: s.barcode,
      productName: s.productName ?? null,
      quantity: s.quantity,
      scannedAt: s.scannedAt,
      syncedAt: s.syncedAt,
      reason: s.reviewReason!,
      counted: !s.late && !s.excluded,
    }));
}

/**
 * The leader resolves flagged scans: keep them as they are, or exclude them from the total
 * (they stay stored with their author and area). Returns how many changed.
 */
export function resolveReviewedScans(
  db: AppDatabase,
  sessionId: number,
  scanIds: number[],
  action: 'keep' | 'exclude',
): number {
  sessionOrThrow(db, sessionId);
  if (scanIds.length === 0) return 0;
  return db
    .update(scanEvents)
    .set({ reviewedAt: now(), ...(action === 'exclude' ? { excluded: true } : {}) })
    .where(
      and(
        eq(scanEvents.sessionId, sessionId),
        inArray(scanEvents.id, scanIds),
        isNotNull(scanEvents.reviewReason),
      ),
    )
    .run().changes;
}
