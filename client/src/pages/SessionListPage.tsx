import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { SessionOverview, SessionStatus, StocktakeSession } from '@barcode-stocktake/shared';
import { getSessionsOverview } from '../api/insights';
import { createSession, deleteSession, listSessions } from '../api/sessions';
import { useAuth } from '../auth/AuthContext';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { Icon } from '../components/common/Icon';
import { LoadingIndicator } from '../components/common/LoadingIndicator';
import { ProgressBar } from '../components/common/ProgressBar';
import { SessionStatusBadge } from '../components/dashboard/SessionStatusBadge';
import { formatDate, formatNumber, percent, timeAgo } from '../lib/format';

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
  const [showNewForm, setShowNewForm] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const newNameInput = useRef<HTMLInputElement>(null);
  const listTitle = useRef<HTMLHeadingElement>(null);
  const navigate = useNavigate();
  const { user, isSupervisor } = useAuth();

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
  const active = sorted.filter((s) => s.status === 'active');
  const countBy = (status: SessionStatus) => sorted.filter((s) => s.status === status).length;
  const reportTarget = sorted.find((s) => s.status === 'active' || s.status === 'completed');

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('es');
    return sorted.filter(
      (s) =>
        (filter === 'all' || s.status === filter) &&
        (!q || s.name.toLocaleLowerCase('es').includes(q)),
    );
  }, [sorted, query, filter]);

  const showFilter = (value: Filter) => {
    setFilter(value);
    listTitle.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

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

  const firstName = user?.displayName.trim().split(/\s+/)[0];

  return (
    <div className="page session-list-page">
      {isSupervisor ? (
        <header className="home-header">
          <h1 className="large-title">{firstName ? `Hola, ${firstName}` : 'Inicio'}</h1>
          <p className="home-sub">
            {active.length === 0
              ? 'No hay conteos en curso.'
              : active.length === 1
                ? '1 conteo en curso.'
                : `${active.length} conteos en curso.`}
          </p>
        </header>
      ) : (
        <h1 className="large-title">Conteos</h1>
      )}

      {error && <ErrorBanner message={error} />}
      {!sessions && !error && <LoadingIndicator />}

      {isSupervisor && sessions && (
        <>
          <div className="stat-grid home-stats">
            {(
              [
                ['active', 'En curso'],
                ['draft', 'Borradores'],
                ['completed', 'Cerrados'],
              ] as const
            ).map(([status, label]) => (
              <button
                key={status}
                type="button"
                className={`stat stat-button stat-button--${status}`}
                aria-label={`Ver ${label.toLowerCase()}: ${countBy(status)}`}
                onClick={() => showFilter(status)}
              >
                <span className="stat-value">{countBy(status)}</span>
                <span className="stat-label">{label}</span>
              </button>
            ))}
          </div>

          <nav className="quick-actions" aria-label="Accesos rápidos">
            <button
              type="button"
              className="quick-action"
              aria-expanded={showNewForm}
              onClick={() => setShowNewForm((v) => !v)}
            >
              <Icon name="plus" />
              <span className="quick-action-title">Nuevo conteo</span>
              <span className="quick-action-sub">Crear y subir archivo</span>
            </button>
            {active[0] ? (
              <Link className="quick-action" to={`/sessions/${active[0].id}/scan`}>
                <Icon name="scan" />
                <span className="quick-action-title">Escanear</span>
                <span className="quick-action-sub">{active[0].name}</span>
              </Link>
            ) : (
              <span className="quick-action quick-action--disabled" aria-disabled="true">
                <Icon name="scan" />
                <span className="quick-action-title">Escanear</span>
                <span className="quick-action-sub">Sin conteo en curso</span>
              </span>
            )}
            {reportTarget ? (
              <Link className="quick-action" to={`/sessions/${reportTarget.id}/report`}>
                <Icon name="chart" />
                <span className="quick-action-title">Reporte</span>
                <span className="quick-action-sub">{reportTarget.name}</span>
              </Link>
            ) : (
              <span className="quick-action quick-action--disabled" aria-disabled="true">
                <Icon name="chart" />
                <span className="quick-action-title">Reporte</span>
                <span className="quick-action-sub">Todavía no hay datos</span>
              </span>
            )}
            <Link className="quick-action" to="/users">
              <Icon name="people" />
              <span className="quick-action-title">Personas</span>
              <span className="quick-action-sub">Contadores y PIN</span>
            </Link>
          </nav>
        </>
      )}

      {isSupervisor && (showNewForm || sessions?.length === 0) && (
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

      {isSupervisor && active.length > 0 && (
        <section aria-labelledby="continue-title">
          <h2 id="continue-title">Continuar trabajando</h2>
          <div className="continue-list">
            {active.map((session) => {
              const o = overview.get(session.id);
              const pct = o ? percent(o.countedExpectedProducts, o.expectedProducts) : 0;
              return (
                <Link
                  key={session.id}
                  to={`/sessions/${session.id}`}
                  className="card continue-card"
                >
                  <span className="continue-card-top">
                    <span className="continue-card-name">{session.name}</span>
                    <SessionStatusBadge status={session.status} />
                  </span>
                  {o && o.expectedProducts > 0 ? (
                    <>
                      <span className="continue-card-line">
                        {formatNumber(o.countedExpectedProducts)} de{' '}
                        {formatNumber(o.expectedProducts)} productos
                      </span>
                      <ProgressBar value={pct} label={`Progreso de ${session.name}`} />
                      <span className="continue-card-pct">{pct}% contado</span>
                    </>
                  ) : (
                    <span className="continue-card-line">
                      {o
                        ? `${formatNumber(o.countedUnits)} unidades · ${formatNumber(o.scans)} escaneos`
                        : 'Sin archivo del cliente'}
                    </span>
                  )}
                  <span className="continue-card-meta">
                    <Icon name="clock" size={15} />
                    {o?.lastScanAt
                      ? `Último escaneo ${timeAgo(o.lastScanAt)}`
                      : 'Sin escaneos todavía'}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {!isSupervisor && active.length > 0 && (
        <div className="continue-list">
          {active.map((session) => (
            <Link
              key={session.id}
              to={`/sessions/${session.id}/scan`}
              className="card continue-card continue-card--scan"
            >
              <Icon name="scan" />
              <span className="continue-card-name">Escanear en {session.name}</span>
            </Link>
          ))}
        </div>
      )}

      {sessions && sessions.length === 0 && <p className="empty-state">Todavía no hay conteos.</p>}

      {sessions && sessions.length > 0 && (
        <section aria-labelledby="all-title">
          <h2 id="all-title" ref={listTitle}>
            {isSupervisor ? 'Todos los conteos' : 'Lista'}
          </h2>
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
          {isSupervisor && (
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
            <p className="empty-state">Ningún conteo coincide.</p>
          ) : (
            <ul className="list-group session-list">
              {visible.map((session) => {
                const o = overview.get(session.id);
                return (
                  <li key={session.id}>
                    <Link to={`/sessions/${session.id}`}>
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
                    {isSupervisor && (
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
    </div>
  );
}
