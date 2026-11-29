import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SessionOverview, StocktakeSession } from '@barcode-stocktake/shared';
import { getSessionsOverview } from '../api/insights';
import { listSessions } from '../api/sessions';
import { useAuth } from '../auth/AuthContext';
import { ErrorBanner } from '../components/common/ErrorBanner';
import { Icon, type IconName } from '../components/common/Icon';
import { LoadingIndicator } from '../components/common/LoadingIndicator';
import { ProgressBar } from '../components/common/ProgressBar';
import { InventorySearch } from '../components/home/InventorySearch';
import { formatDate, formatNumber, percent } from '../lib/format';
import { lastActiveSession, workflowDestination } from '../lib/inventoryNavigation';

function Solution({
  icon,
  title,
  detail,
  to,
}: {
  icon: IconName;
  title: string;
  detail: string;
  to: string;
}) {
  return (
    <Link to={to} className="jr-solution">
      <Icon name={icon} />
      <strong>{title}</strong>
      <small>{detail}</small>
    </Link>
  );
}

export function HomePage() {
  const { user, isSupervisor } = useAuth();
  const [sessions, setSessions] = useState<StocktakeSession[] | null>(null);
  const [overview, setOverview] = useState(new Map<number, SessionOverview>());
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    setError('');
    listSessions()
      .then((rows) => {
        if (current) setSessions(rows);
      })
      .catch(() => {
        if (current) setError('No se pudieron cargar los inventarios.');
      });
    if (isSupervisor)
      getSessionsOverview()
        .then((rows) => {
          if (current) setOverview(new Map(rows.map((r) => [r.sessionId, r])));
        })
        .catch(() => {
          /* Sessions remain usable with the offline list. */
        });
    return () => {
      current = false;
    };
  }, [isSupervisor, attempt]);

  const rows = sessions ?? [];
  const active = rows.filter((s) => s.status === 'active');
  const completed = rows
    .filter((s) => s.status === 'completed')
    .sort(
      (a, b) =>
        (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt) || b.id - a.id,
    );
  const last = user && lastActiveSession(user.id);
  const resume = active.find((s) => s.id === last) ?? active[0];
  const progress = resume && overview.get(resume.id);
  const coverage = progress && percent(progress.countedExpectedProducts, progress.expectedProducts);
  const alerts = isSupervisor
    ? completed.filter((s) => (overview.get(s.id)?.lateScansPending ?? 0) > 0)
    : [];
  const scanLink = workflowDestination('escanear', rows);
  return (
    <main className="jr-home">
      <header className="jr-head">
        <h1>
          <Icon name="boxes" size={30} />
          Inventario JR
        </h1>
        <div>
          {alerts.length > 0 && (
            <a href="#jr-alertas" aria-label="Ir a asuntos que requieren atención">
              <Icon name="bell" />
            </a>
          )}
          <Link to="/perfil" aria-label="Mi perfil">
            <Icon name="profile" />
          </Link>
        </div>
      </header>
      <InventorySearch sessions={rows} isSupervisor={isSupervisor} />
      {error && (
        <>
          <ErrorBanner message={error} />
          <button onClick={() => retry((n) => n + 1)}>Reintentar</button>
        </>
      )}
      {!sessions && !error && <LoadingIndicator />}
      {sessions && (
        <>
          {isSupervisor && (
            <div className="jr-metrics">
              <Link to="/inventarios?estado=active">
                <span>Inventarios activos</span>
                <strong>{formatNumber(active.length)}</strong>
              </Link>
              <Link to="/inventarios?estado=completed">
                <span>Finalizados</span>
                <strong>{formatNumber(completed.length)}</strong>
              </Link>
            </div>
          )}
          {alerts.length > 0 && (
            <section id="jr-alertas">
              <h2>Requieren atención</h2>
              {alerts.map((s) => (
                <Link key={s.id} className="jr-row jr-alert" to={`/sessions/${s.id}?tarea=tardios`}>
                  <Icon name="alert" />
                  <span>
                    {s.name}
                    <small>
                      Escaneos pendientes de revisión · {overview.get(s.id)?.lateScansPending}
                    </small>
                  </span>
                  <Icon name="chevron" size={16} />
                </Link>
              ))}
            </section>
          )}
          {isSupervisor && (
            <section>
              <h2>Soluciones de inventario</h2>
              <div className="jr-grid">
                <Solution
                  icon="plus"
                  title="Nuevo inventario"
                  detail="Iniciar auditoría"
                  to="/inventarios?nuevo=1"
                />
                <Solution
                  icon="scan"
                  title="Conteo rápido"
                  detail="Escanear productos"
                  to={scanLink}
                />
                <Solution
                  icon="check"
                  title="Verificación"
                  detail="Revisar diferencias"
                  to={workflowDestination('verificar', rows)}
                />
                <Solution
                  icon="upload"
                  title="Importar inventario"
                  detail="CSV o Excel"
                  to={workflowDestination('importar', rows)}
                />
                <Solution
                  icon="compare"
                  title="Comparar inventarios"
                  detail="Comparar totales de cierre"
                  to="/inventarios?accion=comparar"
                />
                <Solution
                  icon="clock"
                  title="Historial"
                  detail="Consultar auditorías"
                  to="/inventarios?estado=completed"
                />
              </div>
            </section>
          )}
          <section>
            <div className="jr-section-head">
              <h2>Continuar trabajando</h2>
              {active.length > 0 && <Link to="/inventarios?estado=active">Ver todos</Link>}
            </div>
            {resume ? (
              <Link
                className="jr-resume"
                to={`/sessions/${resume.id}${isSupervisor ? '' : '/areas'}`}
              >
                <span className="jr-resume-title">
                  <strong>{resume.name}</strong>
                  <span className="jr-badge">En progreso</span>
                </span>
                {progress && progress.expectedProducts > 0 ? (
                  <>
                    <small>
                      {formatNumber(progress.countedExpectedProducts)} de{' '}
                      {formatNumber(progress.expectedProducts)} productos contados
                    </small>
                    <ProgressBar value={coverage ?? 0} label={`Progreso de ${resume.name}`} />
                    <small>{coverage}% contado</small>
                  </>
                ) : (
                  <small>
                    {isSupervisor ? 'Abrir resumen de la auditoría' : 'Mis áreas · continuar'}
                  </small>
                )}
              </Link>
            ) : (
              <p className="jr-empty">Todavía no hay auditorías en curso.</p>
            )}
          </section>
          {isSupervisor && (
            <section>
              <h2>Inventarios recientes</h2>
              {completed.length === 0 ? (
                <p className="jr-empty">Aquí aparecerán las auditorías finalizadas.</p>
              ) : (
                completed.slice(0, 3).map((s) => (
                  <Link className="jr-row" key={s.id} to={`/sessions/${s.id}/report`}>
                    <Icon name="folder" />
                    <span>
                      <strong>{s.name}</strong>
                      <small>
                        {formatDate(s.completedAt ?? s.createdAt)}
                        {overview.has(s.id) &&
                          ` · ${formatNumber(overview.get(s.id)!.countedUnits)} unidades`}
                      </small>
                    </span>
                    <Icon name="chevron" size={16} />
                  </Link>
                ))
              )}
            </section>
          )}
          {isSupervisor && (
            <Link className="jr-row jr-team" to="/users">
              <Icon name="people" />
              <span>Equipo de trabajo</span>
              <Icon name="chevron" size={16} />
            </Link>
          )}
        </>
      )}
      <nav className="jr-nav" aria-label="Navegación principal">
        <Link to="/" aria-current="page">
          <Icon name="home" />
          Inicio
        </Link>
        <Link to="/inventarios">
          <Icon name="clipboard" />
          Inventarios
        </Link>
        <Link to={scanLink}>
          <Icon name="scan" />
          Escanear
        </Link>
        {isSupervisor && (
          <Link to={workflowDestination('reportes', rows)}>
            <Icon name="chart" />
            Reportes
          </Link>
        )}
        <Link to="/perfil">
          <Icon name="profile" />
          Ajustes
        </Link>
      </nav>
    </main>
  );
}
