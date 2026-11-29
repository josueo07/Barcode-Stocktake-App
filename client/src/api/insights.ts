import type { SessionOverview, SessionSummary } from '@barcode-stocktake/shared';
import { httpClient } from './httpClient';

/** Progress of every count, for the supervisor's home screen. */
export function getSessionsOverview(): Promise<SessionOverview[]> {
  return httpClient
    .get<{ overview: SessionOverview[] }>('/api/sessions/overview')
    .then((r) => r.overview);
}

/** Analysis of one count: progress, differences, people and alerts. */
export function getSessionSummary(sessionId: number): Promise<SessionSummary> {
  return httpClient
    .get<{ summary: SessionSummary }>(`/api/sessions/${sessionId}/summary`)
    .then((r) => r.summary);
}
