import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type {
  AreaEvent,
  AreasOverview,
  ScanForReview,
  ScanReviewReason,
  SessionAreaWithProgress,
  UserSummary,
} from '@barcode-stocktake/shared';
import { SOCKET_EVENTS } from '@barcode-stocktake/shared';
import {
  createArea,
  deleteArea,
  listAreaEvents,
  listAreas,
  listScansForReview,
  markAreaDone,
  reopenArea,
  requestRecount,
  resolveScans,
  updateArea,
} from '../api/areas';
import { listUsers } from '../api/users';
import { useAuth } from '../auth/AuthContext';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { LoadingIndicator } from '../components/common/LoadingIndicator';
import { useSessionContext } from '../context/useSessionContext';
import { getPendingScans } from '../db/offlineQueue';
import { areaStatusLabel } from '../lib/areas';
import { formatDate, formatNumber, timeAgo } from '../lib/format';
import '../styles/areas.css';

function AreaBadge({ area }: { area: SessionAreaWithProgress }) {
  const tone =
    area.status === 'done' ? 'done' : area.round > 1 ? 'recount' : area.status.replace('_', '-');
  return <span className={`area-badge area-badge--${tone}`}>{areaStatusLabel(area)}</span>;
}

const REASONS: Record<ScanReviewReason, { title: string; help: string }> = {
  reassigned: {
    title: 'Hecha antes de reasignar el área',
    help: 'Su autor la hizo cuando el área era suya y el teléfono la envió después. Si el nuevo responsable volvió a contar esa parte, exclúyela; si no, mantenla.',
  },
  after_done: {
    title: 'Llegó después de terminar el área',
    help: 'Cuenta en el total. Mantenla si es correcta o exclúyela si ya estaba contada.',
  },
  old_round: {
    title: 'De una ronda sustituida por reconteo',
    help: 'Se guardó con su autor y área, pero no cuenta: el reconteo la sustituye.',
  },
  no_area: {
    title: 'Sin área',
    help: 'Llegó sin área (por ejemplo, de una versión anterior de la app). Cuenta en el total.',
  },
};

const EVENT_TEXT: Record<AreaEvent['type'], string> = {
  created: 'Creada',
  assigned: 'Responsable cambiado',
  renamed: 'Renombrada',
  done: 'Marcada terminada',
  reopened: 'Reabierta',
  recount: 'Reconteo pedido',
  deleted: 'Borrada',
};

/** Leader: create, assign, follow and recount areas. Employee: «Mis áreas». */
export function AreasPage() {
  const { isSupervisor } = useAuth();
  return isSupervisor ? <LeaderAreas /> : <MyAreas />;
}

function useAreas() {
  const { session, socket } = useSessionContext();
  const { user } = useAuth();
  const [areas, setAreas] = useState<SessionAreaWithProgress[] | null>(null);
  const [overview, setOverview] = useState<AreasOverview | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await listAreas(session.id, user?.id);
      setAreas(result.areas);
      setOverview(result.overview);
      setOffline(!!result.offline);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar las áreas');
    }
  }, [session.id, user?.id]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!socket) return undefined;
    socket.on(SOCKET_EVENTS.AREAS_UPDATED, refresh);
    socket.on(SOCKET_EVENTS.COUNT_UPDATE, refresh);
    socket.on('connect', refresh);
    return () => {
      socket.off(SOCKET_EVENTS.AREAS_UPDATED, refresh);
      socket.off(SOCKET_EVENTS.COUNT_UPDATE, refresh);
      socket.off('connect', refresh);
    };
  }, [socket, refresh]);

  return { areas, overview, offline, error, setError, refresh };
}

/* ---------------------------------- Employee ---------------------------------- */

function MyAreas() {
  const { session } = useSessionContext();
  const { user } = useAuth();
  const { areas, offline, error, setError, refresh } = useAreas();
  const [pending, setPending] = useState(new Map<number, number>());
  const [confirming, setConfirming] = useState<number | null>(null);

  useEffect(() => {
    getPendingScans(session.id, user?.id)
      .then((scans) => {
        const byArea = new Map<number, number>();
        for (const s of scans) {
          if (s.areaId !== undefined) byArea.set(s.areaId, (byArea.get(s.areaId) ?? 0) + 1);
        }
        setPending(byArea);
      })
      .catch(() => undefined);
  }, [session.id, user?.id, areas]);

  const finish = async (areaId: number) => {
    setConfirming(null);
    try {
      await markAreaDone(session.id, areaId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo marcar como terminada');
    }
  };

  if (!areas && !error) return <LoadingIndicator label="Cargando tus áreas…" />;

  return (
    <div className="areas-page">
      <h2>Mis áreas</h2>
      {error && <ErrorBanner message={error} />}
      {offline && (
        <p className="form-note">Sin conexión: es la última lista guardada en este teléfono.</p>
      )}
      {areas && areas.length === 0 && (
        <p className="empty-state">
          No tienes áreas asignadas en este conteo.{' '}
          {session.status === 'active' && <Link to="../scan">Escanear sin área</Link>}
        </p>
      )}
      <ul className="area-list">
        {areas?.map((area) => {
          const waiting = pending.get(area.id) ?? 0;
          const canScan = session.status === 'active' && area.status !== 'done';
          return (
            <li key={area.id} className="card area-card">
              <div className="area-card-head">
                <strong>{area.name}</strong>
                <AreaBadge area={area} />
              </div>
              {area.round > 1 && area.status !== 'done' && (
                <p className="area-note">
                  El líder pidió volver a contar esta área.
                  {area.recountNote && ` «${area.recountNote}»`}
                </p>
              )}
              <p className="area-sub">
                {formatNumber(area.progress.scans)} lecturas · {formatNumber(area.progress.units)}{' '}
                unidades
                {waiting > 0 && ` · ${waiting} sin enviar en este teléfono`}
              </p>
              {area.status === 'done' ? (
                <p className="area-sub">Terminada. Si falta algo, pide al líder que la reabra.</p>
              ) : (
                <div className="area-actions">
                  {canScan && (
                    <Link className="button-block area-scan" to={`../scan?area=${area.id}`}>
                      Escanear en {area.name}
                    </Link>
                  )}
                  {session.status === 'active' &&
                    (confirming === area.id ? (
                      <>
                        <button type="button" onClick={() => finish(area.id)}>
                          Sí, terminé {area.name}
                        </button>
                        <button
                          type="button"
                          className="button-plain"
                          onClick={() => setConfirming(null)}
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="button-secondary"
                        disabled={offline}
                        onClick={() => setConfirming(area.id)}
                      >
                        Marcar terminada
                      </button>
                    ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ----------------------------------- Leader ----------------------------------- */

function LeaderAreas() {
  const { session, socket } = useSessionContext();
  const { areas, overview, error, setError, refresh } = useAreas();
  const [people, setPeople] = useState<UserSummary[]>([]);
  const [review, setReview] = useState<ScanForReview[]>([]);
  const [name, setName] = useState('');
  const [assignee, setAssignee] = useState('');
  const open = session.status !== 'completed';

  const refreshReview = useCallback(async () => {
    try {
      setReview(await listScansForReview(session.id));
    } catch {
      /* The list of areas still works. */
    }
  }, [session.id]);

  useEffect(() => {
    listUsers()
      .then((users) => setPeople(users.filter((u) => u.active)))
      .catch(() => undefined);
    refreshReview();
  }, [refreshReview]);

  useEffect(() => {
    if (!socket) return undefined;
    socket.on(SOCKET_EVENTS.AREAS_UPDATED, refreshReview);
    socket.on(SOCKET_EVENTS.COUNT_UPDATE, refreshReview);
    return () => {
      socket.off(SOCKET_EVENTS.AREAS_UPDATED, refreshReview);
      socket.off(SOCKET_EVENTS.COUNT_UPDATE, refreshReview);
    };
  }, [socket, refreshReview]);

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar');
    }
    await Promise.all([refresh(), refreshReview()]);
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    void run(async () => {
      await createArea(session.id, {
        name: trimmed,
        assignedUserId: assignee ? Number(assignee) : null,
      });
      setName('');
    });
  };

  if (!areas && !error) return <LoadingIndicator label="Cargando áreas…" />;

  return (
    <div className="areas-page">
      {error && <ErrorBanner message={error} />}
      {overview && overview.total > 0 && (
        <div className="area-stats" aria-label="Avance por áreas">
          <span>
            <strong>
              {overview.done}/{overview.total}
            </strong>
            terminadas
          </span>
          <span>
            <strong>{overview.inProgress}</strong>en curso
          </span>
          <span>
            <strong>{overview.pending}</strong>sin empezar
          </span>
          <span className={overview.recounting > 0 ? 'area-stat--warn' : ''}>
            <strong>{overview.recounting}</strong>en reconteo
          </span>
          <span className={overview.needsReview > 0 ? 'area-stat--warn' : ''}>
            <strong>{overview.needsReview}</strong>por revisar
          </span>
        </div>
      )}

      {review.length > 0 && (
        <ReviewList
          scans={review}
          onResolve={(ids, action) => run(() => resolveScans(session.id, ids, action))}
        />
      )}

      {open && (
        <form className="card form-card area-create" onSubmit={handleCreate}>
          <h2>Nueva área</h2>
          <div className="form-row">
            <label>
              Nombre
              <input
                value={name}
                maxLength={80}
                placeholder="Pasillo 3, Nevera, Almacén…"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Responsable
              <PersonSelect people={people} value={assignee} onChange={setAssignee} />
            </label>
          </div>
          <button type="submit" disabled={!name.trim()}>
            Crear área
          </button>
        </form>
      )}

      {areas && areas.length === 0 && (
        <p className="empty-state">
          Divide la tienda en áreas y da cada una a una persona. Cada quien verá «Mis áreas» en su
          teléfono.
        </p>
      )}
      <ul className="area-list">
        {areas?.map((area) => (
          <LeaderAreaCard
            key={area.id}
            area={area}
            people={people}
            open={open}
            active={session.status === 'active'}
            sessionId={session.id}
            run={run}
          />
        ))}
      </ul>
    </div>
  );
}

function PersonSelect({
  people,
  value,
  onChange,
  label,
}: {
  people: UserSummary[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  return (
    <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
      <option value="">Sin responsable</option>
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.displayName}
          {p.role === 'supervisor' ? ' (líder)' : ''}
        </option>
      ))}
    </select>
  );
}

function LeaderAreaCard({
  area,
  people,
  open,
  active,
  sessionId,
  run,
}: {
  area: SessionAreaWithProgress;
  people: UserSummary[];
  open: boolean;
  active: boolean;
  sessionId: number;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [recounting, setRecounting] = useState(false);
  const [note, setNote] = useState('');
  const [recountTo, setRecountTo] = useState(String(area.assignedUserId ?? ''));
  const [history, setHistory] = useState<AreaEvent[] | null>(null);
  const names = new Map(people.map((p) => [p.id, p.displayName]));
  const { progress } = area;

  const toggleHistory = async () => {
    if (history) {
      setHistory(null);
      return;
    }
    try {
      setHistory(await listAreaEvents(sessionId, area.id));
    } catch {
      setHistory([]);
    }
  };

  return (
    <li className="card area-card">
      <div className="area-card-head">
        <strong>{area.name}</strong>
        <AreaBadge area={area} />
      </div>
      <label className="area-assignee">
        Responsable
        <PersonSelect
          people={people}
          label={`Responsable de ${area.name}`}
          value={String(area.assignedUserId ?? '')}
          onChange={(value) =>
            open &&
            run(() =>
              updateArea(sessionId, area.id, { assignedUserId: value ? Number(value) : null }),
            )
          }
        />
      </label>
      {area.round > 1 && area.recountNote && area.status !== 'done' && (
        <p className="area-note">Reconteo: «{area.recountNote}»</p>
      )}
      <p className="area-sub">
        {formatNumber(progress.scans)} lecturas · {formatNumber(progress.units)} unidades ·{' '}
        {formatNumber(progress.products)} productos
        {progress.lastScanAt && ` · última ${timeAgo(progress.lastScanAt)}`}
      </p>
      {progress.authors.length > 0 && (
        <p className="area-sub">
          Contaron:{' '}
          {progress.authors.map((a) => `${a.displayName} (${formatNumber(a.units)} u.)`).join(', ')}
        </p>
      )}
      {(progress.needsReview > 0 || progress.excluded > 0) && (
        <p className="area-sub area-stat--warn">
          {progress.needsReview > 0 && `${progress.needsReview} por revisar`}
          {progress.needsReview > 0 && progress.excluded > 0 && ' · '}
          {progress.excluded > 0 && `${progress.excluded} guardadas sin contar`}
        </p>
      )}

      {recounting ? (
        <form
          className="area-recount"
          onSubmit={(e) => {
            e.preventDefault();
            setRecounting(false);
            void run(() =>
              requestRecount(sessionId, area.id, {
                note: note.trim() || null,
                assignedUserId: recountTo ? Number(recountTo) : null,
              }),
            );
          }}
        >
          <p className="form-note">
            Las {formatNumber(progress.scans)} lecturas actuales se guardan con su autor, pero dejan
            de contar: el reconteo las sustituye.
          </p>
          <label>
            Qué revisar (opcional)
            <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          </label>
          <label>
            Quién vuelve a contar
            <PersonSelect people={people} value={recountTo} onChange={setRecountTo} />
          </label>
          <div className="area-actions">
            <button type="submit">Pedir reconteo</button>
            <button type="button" className="button-plain" onClick={() => setRecounting(false)}>
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        open && (
          <div className="area-actions">
            {active && (
              <button
                type="button"
                className="button-secondary"
                onClick={() => setRecounting(true)}
              >
                Pedir reconteo
              </button>
            )}
            {area.status === 'done' ? (
              <button
                type="button"
                className="button-secondary"
                onClick={() => run(() => reopenArea(sessionId, area.id))}
              >
                Reabrir
              </button>
            ) : (
              active &&
              progress.scans > 0 && (
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => run(() => markAreaDone(sessionId, area.id))}
                >
                  Marcar terminada
                </button>
              )
            )}
            {progress.scans === 0 && progress.excluded === 0 && (
              <button
                type="button"
                className="button-plain button-plain--danger"
                onClick={() => run(() => deleteArea(sessionId, area.id))}
              >
                Borrar
              </button>
            )}
          </div>
        )
      )}
      <button type="button" className="link-button" onClick={toggleHistory}>
        {history ? 'Ocultar historial' : 'Historial'}
      </button>
      {history && (
        <ul className="area-history">
          {history.length === 0 && <li>Sin cambios registrados.</li>}
          {history.map((e) => (
            <li key={e.id}>
              <span>{formatDate(e.createdAt)}</span> {EVENT_TEXT[e.type]}
              {e.type === 'assigned' &&
                ` · ${e.fromUserId ? (names.get(e.fromUserId) ?? '—') : 'nadie'} → ${
                  e.toUserId ? (names.get(e.toUserId) ?? '—') : 'nadie'
                }`}
              {e.type === 'created' && e.toUserId && ` · para ${names.get(e.toUserId) ?? '—'}`}
              {e.note && ` · ${e.note}`}
              {e.actorName && ` (por ${e.actorName})`}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function ReviewList({
  scans,
  onResolve,
}: {
  scans: ScanForReview[];
  onResolve: (ids: number[], action: 'keep' | 'exclude') => void;
}) {
  return (
    <section className="card area-review" aria-label="Lecturas por revisar">
      <h2>Lecturas por revisar ({scans.length})</h2>
      <p className="area-sub">
        Ninguna lectura se pierde. Decide si cuenta en el total; siempre queda guardada con su autor
        y su área.
      </p>
      <ul className="list-group">
        {scans.map((s) => (
          <li key={s.id} className="list-row area-review-row">
            <div>
              <strong>{REASONS[s.reason].title}</strong>
              <span className="area-sub">
                {s.productName ?? s.barcode} · {formatNumber(s.quantity)} u. ·{' '}
                {s.authorName ?? 'sin autor'} · {s.areaName ?? 'sin área'}
                {s.areaRound ? ` (ronda ${s.areaRound})` : ''} · {formatDate(s.scannedAt)}
              </span>
              <span className="area-sub">{REASONS[s.reason].help}</span>
              <span className="area-sub">{s.counted ? 'Cuenta en el total' : 'No cuenta'}</span>
            </div>
            <div className="area-actions">
              <button
                type="button"
                className="button-secondary"
                onClick={() => onResolve([s.id], 'keep')}
              >
                {s.counted ? 'Mantener' : 'Entendido'}
              </button>
              {s.counted && (
                <button
                  type="button"
                  className="button-plain button-plain--danger"
                  onClick={() => onResolve([s.id], 'exclude')}
                >
                  Excluir
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
