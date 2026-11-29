import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { SessionOverview, SessionStatus, StocktakeSession } from '@barcode-stocktake/shared';
import { getSessionsOverview } from '../api/insights';
import { createSession, deleteSession, listSessions } from '../api/sessions';
import { useAuth } from '../auth/AuthContext';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { Icon } from '../components/common/Icon';
import { LoadingIndicator } from '../components/common/LoadingIndicator';
import { ClosedComparison } from '../components/home/ClosedComparison';
import {
  acceptsSession,
  sessionDestination,
  workflows,
  type Workflow,
} from '../lib/inventoryNavigation';
import { SessionStatusBadge } from '../components/dashboard/SessionStatusBadge';
import { formatDate, formatNumber } from '../lib/format';

type Filter = 'all' | SessionStatus;

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Todos' },
  { value: 'active', label: 'En curso' },
  { value: 'draft', label: 'Borradores' },
  { value: 'completed', label: 'Cerrados' },
];

const STATUS_ORDER: Record<SessionStatus, number> = { active: 0, draft: 1, completed: 2 };

/** Active first, then drafts, then closed; newest first inside each group. */
function sortSessions(sessions: StocktakeSession[]): StocktakeSession[] {
  return [...sessions].sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.id - a.id,
  );
}

/** "Cerrado el 28 nov. 2026 · 1,248 unidades" — the most useful line for each status. */
function sessionMeta(session: StocktakeSession, overview?: SessionOverview): string {
  const parts: string[] = [];
  if (session.status === 'completed' && session.completedAt) {
    parts.push(`Cerrado el ${formatDate(session.completedAt)}`);
  } else if (session.status === 'active' && session.startedAt) {
    parts.push(`Empezó el ${formatDate(session.startedAt)}`);
  } else {
    parts.push(`Creado el ${formatDate(session.createdAt)}`);
  }
  if (overview && overview.countedUnits > 0) {
    parts.push(`${formatNumber(overview.countedUnits)} unidades`);
  } else if (overview && overview.expectedProducts > 0) {
    parts.push(`${formatNumber(overview.expectedProducts)} productos en el archivo`);
  }
  return parts.join(' · ');
}

export function SessionListPage() {
  const [sessions, setSessions] = useState<StocktakeSession[] | null>(null);
  const [overview, setOverview] = useState<Map<number, SessionOverview>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [newSessionName, setNewSessionName] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [params] = useSearchParams();
  const [showNewForm, setShowNewForm] = useState(params.get('nuevo') === '1');
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>(
    () => FILTERS.find((f) => f.value === params.get('estado'))?.value ?? 'all',
  );
  const newNameInput = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { isSupervisor } = useAuth();
  const actionParam = params.get('accion');
  const workflow = Object.keys(workflows).find(
    (key) => key === actionParam && (isSupervisor || key === 'escanear'),
  ) as Workflow | undefined;
  const compare = isSupervisor && actionParam === 'comparar';

  const refresh = useCallback(async () => {
    try {
      setSessions(await listSessions());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los conteos');
    }
    if (isSupervisor) {
      // Extra numbers only; the list still works without them (e.g. offline).
      try {
        const rows = await getSessionsOverview();
        setOverview(new Map(rows.map((r) => [r.sessionId, r])));
      } catch {
        /* keep the last numbers */
      }
    }
  }, [isSupervisor]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (showNewForm) newNameInput.current?.focus();
  }, [showNewForm]);

  const sorted = useMemo(() => (sessions ? sortSessions(sessions) : []), [sessions]);
  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('es');
    return sorted.filter(
      (s) =>
        (workflow ? acceptsSession(workflow, s) : filter === 'all' || s.status === filter) &&
        (!q || s.name.toLocaleLowerCase('es').includes(q)),
    );
  }, [sorted, query, filter, workflow]);

  const handleDelete = async (session: StocktakeSession) => {
    if (deletingId !== null) return;
    const message = `¿Borrar «${session.name}»? Se eliminarán permanentemente los escaneos, las cantidades esperadas y el reporte de este conteo.`;
    if (!window.confirm(message)) return;
    setDeletingId(session.id);
    try {
      await deleteSession(session.id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo borrar el conteo');
    } finally {
      setDeletingId(null);
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newSessionName.trim()) return;

    setIsCreating(true);
    try {
      const session = await createSession({ name: newSessionName.trim() });
      setNewSessionName('');
      navigate(`/sessions/${session.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el conteo');
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <main className="page session-list-page">
      <h1 className="large-title">
        {compare ? 'Comparar inventarios' : workflow ? workflows[workflow] : 'Inventarios'}
      </h1>
      {workflow && <p>Selecciona la auditoría.</p>}
      {error && <ErrorBanner message={error} />}
      {!sessions && !error && <LoadingIndicator />}
      {compare && sessions && (
        <ClosedComparison
          overview={overview}
          sessions={sorted.filter((s) => s.status === 'completed')}
        />
      )}
      {isSupervisor &&
        !compare &&
        (!workflow || workflow === 'importar') &&
        !showNewForm &&
        sessions &&
        sessions.length > 0 && (
          <button type="button" onClick={() => setShowNewForm(true)}>
            Nuevo inventario
          </button>
        )}
      {isSupervisor &&
        !compare &&
        (!workflow || workflow === 'importar') &&
        (showNewForm || sessions?.length === 0) && (
          <form className="card new-session-form" onSubmit={handleCreate}>
            <input
              ref={newNameInput}
              placeholder="ej. Inventario anual 2026"
              aria-label="Nombre del conteo nuevo"
              value={newSessionName}
              onChange={(e) => setNewSessionName(e.target.value)}
            />
            <button type="submit" disabled={isCreating || !newSessionName.trim()}>
              {isCreating ? 'Creando…' : 'Crear'}
            </button>
          </form>
        )}

      {!compare && sessions && sessions.length === 0 && (
        <p className="empty-state">Todavía no hay conteos.</p>
      )}

      {!compare && sessions && sessions.length > 0 && (
        <section aria-labelledby="all-title">
          <h2 id="all-title">{workflow ? 'Auditorías disponibles' : 'Todos los conteos'}</h2>
          {sessions.length > 3 && (
            <label className="search-field">
              <Icon name="search" size={18} />
              <input
                type="search"
                placeholder="Buscar conteo"
                aria-label="Buscar conteo"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          )}
          {!workflow && (
            <div className="filter-chips" role="group" aria-label="Filtrar conteos">
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  className={`chip${filter === f.value ? ' chip--selected' : ''}`}
                  aria-pressed={filter === f.value}
                  onClick={() => setFilter(f.value)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          {visible.length === 0 ? (
            <p className="empty-state">
              {workflow
                ? 'No hay auditorías disponibles para esta acción.'
                : 'Ningún conteo coincide.'}
            </p>
          ) : (
            <ul className="list-group session-list">
              {visible.map((session) => {
                const o = overview.get(session.id);
                return (
                  <li key={session.id}>
                    <Link
                      to={sessionDestination(
                        session.id,
                        workflow ??
                          (!isSupervisor && session.status === 'active' ? 'escanear' : undefined),
                      )}
                    >
                      <span className="session-list-text">
                        <span className="session-list-name">{session.name}</span>
                        <span className="session-list-meta">{sessionMeta(session, o)}</span>
                      </span>
                      <span className="session-list-badges">
                        {o && o.lateScansPending > 0 && (
                          <span className="alert-chip" title="Escaneos después del cierre">
                            {o.lateScansPending} tardíos
                          </span>
                        )}
                        <SessionStatusBadge status={session.status} />
                      </span>
                    </Link>
                    {isSupervisor && !workflow && (
                      <button
                        type="button"
                        className="link-button session-delete-button"
                        title="Borrar este conteo"
                        disabled={deletingId !== null}
                        aria-label={`Borrar conteo ${session.name}`}
                        onClick={() => handleDelete(session)}
                      >
                        {deletingId === session.id ? 'Borrando…' : 'Borrar'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
