import { Link } from 'react-router-dom';
import type { InsightProduct, SessionStatus, SessionSummary } from '@barcode-stocktake/shared';
import { Avatar } from '../common/Avatar';
import { Icon, type IconName } from '../common/Icon';
import { ProgressBar } from '../common/ProgressBar';
import { formatMoney, formatNumber, percent, signed, timeAgo } from '../../lib/format';

/** An active count with no scan for this long gets an "is anyone counting?" alert. */
const IDLE_MINUTES = 15;

interface Alert {
  tone: 'warning' | 'info';
  icon: IconName;
  text: string;
  href?: string;
}

function buildAlerts(
  summary: SessionSummary,
  status: SessionStatus,
  now: Date,
  sessionId: number,
): Alert[] {
  const alerts: Alert[] = [];
  const { breakdown, lateScansPending, activity, areas } = summary;
  const areasHref = `/sessions/${sessionId}/areas`;
  if (areas && areas.needsReview > 0) {
    alerts.push({
      tone: 'warning',
      icon: 'alert',
      text: `${areas.needsReview} ${areas.needsReview === 1 ? 'lectura espera' : 'lecturas esperan'} tu revisión en Áreas (reasignadas, tras terminar o sin área).`,
      href: areasHref,
    });
  }
  if (areas && areas.total > 0) {
    const missing = areas.total - areas.done;
    alerts.push({
      tone: 'info',
      icon: 'clipboard',
      text:
        missing === 0
          ? `Las ${areas.total} áreas están terminadas.`
          : `${areas.done} de ${areas.total} áreas terminadas · faltan ${missing}${
              areas.recounting > 0 ? ` (${areas.recounting} en reconteo)` : ''
            }.`,
      href: areasHref,
    });
  }
  if (lateScansPending > 0) {
    alerts.push({
      tone: 'warning',
      icon: 'alert',
      text: `${lateScansPending} ${lateScansPending === 1 ? 'escaneo llegó' : 'escaneos llegaron'} después del cierre. Revísalos abajo.`,
      href: '#escaneos-tardios',
    });
  }
  if (status === 'active' && activity.lastScanAt) {
    const idle = (now.getTime() - new Date(activity.lastScanAt).getTime()) / 60_000;
    if (idle >= IDLE_MINUTES) {
      alerts.push({
        tone: 'info',
        icon: 'clock',
        text: `Nadie ha escaneado desde ${timeAgo(activity.lastScanAt, now)}.`,
      });
    }
  }
  if (breakdown.unknown > 0) {
    alerts.push({
      tone: 'warning',
      icon: 'alert',
      text: `${breakdown.unknown} ${breakdown.unknown === 1 ? 'código no tiene' : 'códigos no tienen'} nombre de producto.`,
    });
  }
  if (breakdown.notInFile > 0) {
    alerts.push({
      tone: 'info',
      icon: 'alert',
      text: `${breakdown.notInFile} ${breakdown.notInFile === 1 ? 'producto contado no está' : 'productos contados no están'} en el archivo del cliente.`,
    });
  }
  if (status === 'completed' && breakdown.uncounted > 0) {
    alerts.push({
      tone: 'warning',
      icon: 'alert',
      text: `Se cerró con ${breakdown.uncounted} ${breakdown.uncounted === 1 ? 'producto' : 'productos'} del archivo sin contar.`,
    });
  }
  return alerts;
}

function ProductList({ items, showValue }: { items: InsightProduct[]; showValue: boolean }) {
  return (
    <ul className="list-group insight-list">
      {items.map((p) => (
        <li key={p.productId ?? p.barcode} className="list-row insight-row">
          <span className="insight-row-text">
            <span className="insight-row-name">{p.name ?? '(sin nombre)'}</span>
            <span className="insight-row-sub">
              {p.barcode} · contado {formatNumber(p.countedQty)} de{' '}
              {p.expectedQty === null ? '—' : formatNumber(p.expectedQty)}
            </span>
          </span>
          <span className="insight-row-value">
            <span className={p.variance < 0 ? 'variance-negative' : 'variance-positive'}>
              {signed(p.variance)}
            </span>
            {showValue && p.valueVarianceCents !== null && p.valueVarianceCents !== 0 && (
              <span className="insight-row-money">
                {formatMoney(p.valueVarianceCents, { sign: true })}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

interface SessionInsightsPanelProps {
  summary: SessionSummary;
  status: SessionStatus;
  sessionId: number;
  now?: Date;
}

/** The supervisor's analysis of a count: progress, alerts, differences and people. */
export function SessionInsightsPanel({
  summary,
  status,
  sessionId,
  now = new Date(),
}: SessionInsightsPanelProps) {
  const { progress, breakdown, value, activity, counters } = summary;
  const hasFile = progress.expectedProducts > 0;
  const pct = percent(progress.countedExpectedProducts, progress.expectedProducts);
  const alerts = buildAlerts(summary, status, now, sessionId);
  const topUnits = Math.max(1, ...counters.map((c) => c.units));
  const reportHref = `/sessions/${sessionId}/report`;

  return (
    <section className="insights" aria-label="Análisis del conteo">
      <div className="card insight-progress">
        {hasFile ? (
          <>
            <div className="insight-progress-head">
              <span className="insight-big">{pct}%</span>
              <span className="insight-progress-label">
                {formatNumber(progress.countedExpectedProducts)} de{' '}
                {formatNumber(progress.expectedProducts)} productos contados
              </span>
            </div>
            <ProgressBar value={pct} label="Productos contados" />
            <p className="insight-progress-sub">
              {formatNumber(progress.countedUnits)} de {formatNumber(progress.expectedUnits)}{' '}
              unidades esperadas
            </p>
          </>
        ) : (
          <div className="insight-progress-head">
            <span className="insight-big">{formatNumber(progress.countedUnits)}</span>
            <span className="insight-progress-label">
              unidades contadas · sin archivo del cliente, no hay meta
            </span>
          </div>
        )}
        <p className="insight-pace">
          <Icon name="clock" size={15} />
          {activity.scans === 0
            ? 'Sin escaneos todavía'
            : status !== 'active'
              ? `${formatNumber(activity.scans)} escaneos · último ${
                  activity.lastScanAt ? timeAgo(activity.lastScanAt, now) : '—'
                }`
              : `${formatNumber(activity.scansLastHour)} escaneos en la última hora · último ${
                  activity.lastScanAt ? timeAgo(activity.lastScanAt, now) : '—'
                }`}
        </p>
      </div>

      {alerts.length > 0 ? (
        <ul className="insight-alerts" aria-label="Alertas">
          {alerts.map((a) => (
            <li key={a.text} className={`insight-alert insight-alert--${a.tone}`}>
              <Icon name={a.icon} size={18} />
              {a.href?.startsWith('/') ? (
                <Link to={a.href}>{a.text}</Link>
              ) : a.href ? (
                <a href={a.href}>{a.text}</a>
              ) : (
                <span>{a.text}</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        activity.scans > 0 && (
          <p className="insight-alert insight-alert--ok">
            <Icon name="check" size={18} />
            Sin alertas.
          </p>
        )
      )}

      {(hasFile || activity.scans > 0) && (
        <div className="breakdown-grid">
          {hasFile && (
            <>
              <div className="stat breakdown breakdown--ok">
                <span className="stat-value">{formatNumber(breakdown.matched)}</span>
                <span className="stat-label">Cuadran</span>
              </div>
              <div className="stat breakdown breakdown--short">
                <span className="stat-value">{formatNumber(breakdown.short)}</span>
                <span className="stat-label">Faltan</span>
              </div>
              <div className="stat breakdown breakdown--over">
                <span className="stat-value">{formatNumber(breakdown.over)}</span>
                <span className="stat-label">Sobran</span>
              </div>
              <div className="stat breakdown">
                <span className="stat-value">{formatNumber(breakdown.uncounted)}</span>
                <span className="stat-label">Sin contar</span>
              </div>
            </>
          )}
          <div className="stat breakdown">
            <span className="stat-value">
              {formatNumber(breakdown.notInFile + breakdown.unknown)}
            </span>
            <span className="stat-label">Fuera del archivo</span>
          </div>
          {value && (
            <div className="stat breakdown breakdown--money">
              <span
                className={`stat-value ${
                  value.varianceCents < 0
                    ? 'variance-negative'
                    : value.varianceCents > 0
                      ? 'variance-positive'
                      : ''
                }`}
              >
                {formatMoney(value.varianceCents, { sign: true })}
              </span>
              <span className="stat-label">Diferencia en $</span>
            </div>
          )}
        </div>
      )}

      {summary.topDiscrepancies.length > 0 && (
        <>
          <div className="section-head">
            <h2>Mayores diferencias</h2>
            <Link to={reportHref}>Ver reporte</Link>
          </div>
          <ProductList items={summary.topDiscrepancies} showValue={value !== null} />
        </>
      )}

      {summary.uncounted.length > 0 && (
        <>
          <div className="section-head">
            <h2>Pendientes de contar</h2>
            <span className="section-head-note">{formatNumber(breakdown.uncounted)} en total</span>
          </div>
          <ProductList items={summary.uncounted} showValue={false} />
        </>
      )}

      {counters.length > 0 && (
        <>
          <div className="section-head">
            <h2>Contadores</h2>
          </div>
          <ul className="list-group counter-list">
            {counters.map((c) => (
              <li key={c.userId ?? 'none'} className="list-row counter-row">
                <Avatar name={c.displayName} size="sm" />
                <span className="counter-text">
                  <span className="counter-name">{c.displayName}</span>
                  <span className="counter-sub">
                    {formatNumber(c.scans)} escaneos · {formatNumber(c.products)} productos
                    {c.lastScanAt ? ` · ${timeAgo(c.lastScanAt, now)}` : ''}
                  </span>
                  <ProgressBar
                    value={(c.units / topUnits) * 100}
                    label={`Unidades de ${c.displayName}`}
                  />
                </span>
                <span className="counter-units">
                  <strong>{formatNumber(c.units)}</strong>
                  <span>unid.</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
