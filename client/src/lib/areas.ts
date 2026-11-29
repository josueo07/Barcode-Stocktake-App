import type { SessionArea } from '@barcode-stocktake/shared';

/** «Sin empezar», «En curso», «Terminada» or «Reconteo · ronda N». */
export function areaStatusLabel(area: Pick<SessionArea, 'status' | 'round'>): string {
  if (area.status === 'done') return 'Terminada';
  if (area.round > 1) return `Reconteo · ronda ${area.round}`;
  return area.status === 'in_progress' ? 'En curso' : 'Sin empezar';
}
