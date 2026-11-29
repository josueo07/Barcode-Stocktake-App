import type {
  AreaEvent,
  AreasOverview,
  CreateAreaInput,
  RecountAreaInput,
  ScanForReview,
  SessionArea,
  SessionAreaWithProgress,
  UpdateAreaInput,
} from '@barcode-stocktake/shared';
import { cacheAreas, getCachedAreas } from '../db/offlineQueue';
import { ApiError, httpClient } from './httpClient';

export interface AreasResponse {
  areas: SessionAreaWithProgress[];
  /** Only for the leader. */
  overview: AreasOverview | null;
  /** True when the list comes from this phone's saved copy (no connection). */
  offline?: boolean;
}

/**
 * The areas of a count. A counter gets only their own; the copy is saved on the phone so they
 * can open their area in airplane mode.
 */
export async function listAreas(sessionId: number, userId?: number): Promise<AreasResponse> {
  try {
    const result = await httpClient.get<AreasResponse>(`/api/sessions/${sessionId}/areas`);
    if (userId !== undefined) await cacheAreas(sessionId, userId, result.areas).catch(() => {});
    return result;
  } catch (err) {
    if (!(err instanceof ApiError) && userId !== undefined) {
      const cached = await getCachedAreas(sessionId, userId).catch(() => undefined);
      if (cached) return { areas: cached, overview: null, offline: true };
    }
    throw err;
  }
}

const base = (sessionId: number) => `/api/sessions/${sessionId}/areas`;

export const createArea = (sessionId: number, input: CreateAreaInput) =>
  httpClient.post<{ area: SessionArea }>(base(sessionId), input).then((r) => r.area);

export const updateArea = (sessionId: number, areaId: number, input: UpdateAreaInput) =>
  httpClient
    .patch<{ area: SessionArea }>(`${base(sessionId)}/${areaId}`, input)
    .then((r) => r.area);

export const deleteArea = (sessionId: number, areaId: number) =>
  httpClient.delete<void>(`${base(sessionId)}/${areaId}`);

export const markAreaDone = (sessionId: number, areaId: number) =>
  httpClient.post<{ area: SessionArea }>(`${base(sessionId)}/${areaId}/done`).then((r) => r.area);

export const reopenArea = (sessionId: number, areaId: number) =>
  httpClient.post<{ area: SessionArea }>(`${base(sessionId)}/${areaId}/reopen`).then((r) => r.area);

export const requestRecount = (sessionId: number, areaId: number, input: RecountAreaInput) =>
  httpClient.post<{ area: SessionArea; excludedScans: number }>(
    `${base(sessionId)}/${areaId}/recount`,
    input,
  );

export const listAreaEvents = (sessionId: number, areaId?: number) =>
  httpClient
    .get<{ events: AreaEvent[] }>(
      `${base(sessionId)}/events${areaId !== undefined ? `?areaId=${areaId}` : ''}`,
    )
    .then((r) => r.events);

export const listScansForReview = (sessionId: number) =>
  httpClient
    .get<{ scans: ScanForReview[] }>(`/api/sessions/${sessionId}/review-scans`)
    .then((r) => r.scans);

export const resolveScans = (sessionId: number, scanIds: number[], action: 'keep' | 'exclude') =>
  httpClient.post<{ changed: number }>(`/api/sessions/${sessionId}/review-scans`, {
    scanIds,
    action,
  });
