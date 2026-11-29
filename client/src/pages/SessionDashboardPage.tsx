import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LiveCount, SessionStatus, SessionSummary } from '@barcode-stocktake/shared';
import { SOCKET_EVENTS } from '@barcode-stocktake/shared';
import { getSessionSummary } from '../api/insights';
import { getCounts } from '../api/scans';
import { deleteExpectedQuantity, updateSession } from '../api/sessions';
import { useAuth } from '../auth/AuthContext';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { LateScansPanel } from '../components/dashboard/LateScansPanel';
import { LiveCountTable } from '../components/dashboard/LiveCountTable';
import { SessionInsightsPanel } from '../components/dashboard/SessionInsightsPanel';
import { Icon } from '../components/common/Icon';
import { CsvUploadForm } from '../components/import/CsvUploadForm';
import { ManualEntryForm } from '../components/import/ManualEntryForm';
import { useSessionContext } from '../context/useSessionContext';

type CountFilter = 'all' | 'diff' | 'uncounted' | 'outside';

const COUNT_FILTERS: { value: CountFilter; label: string }[] = [
  { value: 'all', label: 'Todos' },
  { value: 'diff', label: 'Diferencias' },
  { value: 'uncounted', label: 'Sin contar' },
  { value: 'outside', label: 'Fuera del archivo' },
];

function matchesFilter(count: LiveCount, filter: CountFilter): boolean {
  switch (filter) {
    case 'diff':
      return (
        count.expectedQty !== null && count.countedQty > 0 && count.countedQty !== count.expectedQty
      );
    case 'uncounted':
      return count.expectedQty !== null && count.expectedQty > 0 && count.countedQty === 0;
    case 'outside':
      return count.expectedQty === null;
    default:
      return true;
  }
}

/** Socket bursts (several phones scanning) refresh the analysis at most this often. */
const SUMMARY_REFRESH_MS = 2_000;

const NEXT_STATUS: Partial<Record<SessionStatus, SessionStatus>> = {
  draft: 'active',
  active: 'completed',
};

const NEXT_STATUS_LABEL: Partial<Record<SessionStatus, string>> = {
  draft: 'Iniciar conteo',
  active: 'Cerrar conteo',
};

export function SessionDashboardPage() {
  const { session, refreshSession, socket } = useSessionContext();
  const [counts, setCounts] = useState<LiveCount[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isChangingStatus, setIsChangingStatus] = useState(false);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [query, setQuery] = useState('');
  const [params] = useSearchParams();
  const task = params.get('tarea');
  const [countFilter, setCountFilter] = useState<CountFilter>(
    task === 'verificar' ? 'diff' : 'all',
  );
  const taskTarget = useRef<HTMLElement | null>(null);
  useEffect(() => {
    taskTarget.current?.scrollIntoView?.({ block: 'start' });
  }, [task]);
  const summaryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { isSupervisor } = useAuth();

  const refreshSummary = useCallback(async () => {
    if (!isSupervisor) return;
    try {
      setSummary(await getSessionSummary(session.id));
      setNow(new Date());
    } catch {
      /* the analysis is extra; keep the last one (e.g. offline) */
    }
  }, [isSupervisor, session.id]);

  const scheduleSummary = useCallback(() => {
    if (summaryTimer.current) return;
    summaryTimer.current = setTimeout(() => {
      summaryTimer.current = null;
      void refreshSummary();
    }, SUMMARY_REFRESH_MS);
  }, [refreshSummary]);

  useEffect(() => {
    void refreshSummary();
    // Keeps "hace 5 min" and the idle alert current even when nobody is scanning.
    const interval = setInterval(() => void refreshSummary(), 60_000);
    return () => {
      clearInterval(interval);
      if (summaryTimer.current) clearTimeout(summaryTimer.current);
      summaryTimer.current = null;
    };
  }, [refreshSummary, session.status]);

  const refreshCounts = useCallback(async () => {
    try {
      setCounts(await getCounts(session.id));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los conteos');
    }
  }, [session.id]);

  useEffect(() => {
    refreshCounts();
  }, [refreshCounts]);

  useEffect(() => {
    if (!socket) return undefined;
    const onChange = () => {
      void refreshCounts();
      scheduleSummary();
    };
    socket.on(SOCKET_EVENTS.COUNT_UPDATE, onChange);
    socket.on(SOCKET_EVENTS.EXPECTED_QTY_UPDATED, onChange);
    return () => {
      socket.off(SOCKET_EVENTS.COUNT_UPDATE, onChange);
      socket.off(SOCKET_EVENTS.EXPECTED_QTY_UPDATED, onChange);
    };
  }, [socket, refreshCounts, scheduleSummary]);

  const visibleCounts = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('es');
    return counts.filter(
      (c) =>
        matchesFilter(c, countFilter) &&
        (!q ||
          c.barcode.includes(q) ||
          (c.name ?? '').toLocaleLowerCase('es').includes(q) ||
          (c.sku ?? '').toLocaleLowerCase('es').includes(q)),
    );
  }, [counts, query, countFilter]);
  const hasExpected = counts.some((c) => c.expectedQty !== null);

  const refreshAll = useCallback(async () => {
    await refreshCounts();
    await refreshSummary();
  }, [refreshCounts, refreshSummary]);
  const navigate = useNavigate();
  const nextStatus = isSupervisor ? NEXT_STATUS[session.status] : null;

  const handleRemoveExpected = async (productId: number) => {
    try {
      await deleteExpectedQuantity(session.id, productId);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo quitar el esperado');
    }
  };

  const handleToggleCost = async (costEnabled: boolean) => {
    setIsChangingStatus(true);
    try {
      await updateSession(session.id, { costEnabled });
      await refreshSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar el ajuste de costo');
    } finally {
      setIsChangingStatus(false);
    }
  };

  const handleAdvanceStatus = async () => {
    if (!nextStatus) return;
    if (
      nextStatus === 'completed' &&
      !window.confirm(
        '¿Cerrar el conteo? Después de cerrarlo no se pueden cambiar los esperados ni borrar escaneos, y lo que llegue tarde quedará aparte para revisión.',
      )
    ) {
      return;
    }
    setIsChangingStatus(true);
    try {
      await updateSession(session.id, { status: nextStatus });
      await refreshSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar el estado');
    } finally {
      setIsChangingStatus(false);
    }
  };

  const importForm = isSupervisor && session.status !== 'completed' && (
    <details
      ref={(el) => {
        if (task === 'importar') taskTarget.current = el;
      }}
      className="dashboard-import"
      open={task === 'importar' || !hasExpected}
    >
      <summary>
        <Icon name="upload" size={18} />
        {hasExpected ? 'Cantidades esperadas (archivo cargado)' : 'Subir archivo del cliente'}
      </summary>
      <CsvUploadForm
        sessionId={session.id}
        onImported={(summary) => {
          if (summary.errors.length === 0) navigate(`/sessions/${session.id}/report`);
          else void refreshAll();
        }}
      />
      <ManualEntryForm sessionId={session.id} onAdded={refreshAll} />
    </details>
  );

  return (
    <div className="session-dashboard-page">
      {error && <ErrorBanner message={error} />}

      <section className="dashboard-actions">
        {nextStatus && (
          <button type="button" onClick={handleAdvanceStatus} disabled={isChangingStatus}>
            {isChangingStatus ? 'Actualizando…' : NEXT_STATUS_LABEL[session.status]}
          </button>
        )}
        {session.status === 'completed' && (
          <p>Este conteo está cerrado. Mira el reporte de diferencias.</p>
        )}
        {isSupervisor && (
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={session.costEnabled}
              disabled={session.status === 'completed' || isChangingStatus}
              onChange={(e) => handleToggleCost(e.target.checked)}
            />
            Anotar costo al escanear
          </label>
        )}
      </section>

      {/* Before the file is loaded, uploading it is the next step; afterwards it folds away. */}
      {!hasExpected && importForm}

      {isSupervisor && summary && (
        <SessionInsightsPanel
          summary={summary}
          status={session.status}
          sessionId={session.id}
          now={now}
        />
      )}

      {isSupervisor && session.status === 'completed' && (
        <LateScansPanel
          focusOnLoad={task === 'tardios'}
          sessionId={session.id}
          onAccepted={refreshAll}
        />
      )}

      <section
        className="dashboard-counts"
        ref={(el) => {
          if (task === 'verificar') taskTarget.current = el;
        }}
      >
        <h2>Conteo en vivo</h2>
        {counts.length > 0 && (
          <div className="count-tools">
            <label className="search-field">
              <Icon name="search" size={18} />
              <input
                type="search"
                placeholder="Buscar producto, código o SKU"
                aria-label="Buscar en el conteo"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="filter-chips" role="group" aria-label="Filtrar productos">
              {COUNT_FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  className={`chip${countFilter === f.value ? ' chip--selected' : ''}`}
                  aria-pressed={countFilter === f.value}
                  onClick={() => setCountFilter(f.value)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {counts.length > 0 && visibleCounts.length === 0 ? (
          <p className="empty-state">Ningún producto coincide.</p>
        ) : (
          <LiveCountTable
            counts={visibleCounts}
            onRemoveExpected={
              isSupervisor && session.status !== 'completed' ? handleRemoveExpected : undefined
            }
          />
        )}
      </section>

      {hasExpected && importForm}
    </div>
  );
}
