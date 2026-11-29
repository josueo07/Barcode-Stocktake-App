import type { StocktakeSession } from '@barcode-stocktake/shared';

export const workflows = {
  escanear: 'Escanear',
  verificar: 'Verificar diferencias',
  importar: 'Importar inventario',
  reportes: 'Reportes',
} as const;
export type Workflow = keyof typeof workflows;

export function acceptsSession(action: Workflow, session: StocktakeSession) {
  if (action === 'importar') return session.status !== 'completed';
  if (action === 'reportes') return session.status !== 'draft';
  return session.status === 'active';
}

export function sessionDestination(id: number, action?: Workflow) {
  const base = `/sessions/${id}`;
  switch (action) {
    case 'escanear':
      return base + '/scan';
    case 'reportes':
      return base + '/report';
    case 'verificar':
      return base + '?tarea=verificar';
    case 'importar':
      return base + '?tarea=importar';
    default:
      return base;
  }
}

export function workflowDestination(action: Workflow, sessions: StocktakeSession[]) {
  const eligible = sessions.filter((s) => acceptsSession(action, s));
  return eligible.length === 1
    ? sessionDestination(eligible[0].id, action)
    : `/inventarios?accion=${action}`;
}

export function lastActiveSession(userId: number) {
  try {
    return Number(localStorage.getItem(`jr.ultima-auditoria.${userId}`));
  } catch {
    return null;
  }
}

export function rememberActiveSession(userId: number, sessionId: number) {
  try {
    localStorage.setItem(`jr.ultima-auditoria.${userId}`, String(sessionId));
  } catch {
    /* Storage can be unavailable in private browsing. */
  }
}
