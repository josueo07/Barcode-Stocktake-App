import { useState } from 'react';
import type { StocktakeSession, SessionOverview } from '@barcode-stocktake/shared';
import { formatNumber, signed } from '../../lib/format';
import { ErrorBanner } from '../common/ErrorBanner';

export function ClosedComparison({
  sessions,
  overview,
}: {
  sessions: StocktakeSession[];
  overview: Map<number, SessionOverview>;
}) {
  const [base, setBase] = useState(0);
  const [other, setOther] = useState(0);
  const first = overview.get(base);
  const second = overview.get(other);
  if (sessions.length < 2) return <p>Podrás comparar cuando haya dos auditorías finalizadas.</p>;
  const selectors = [
    { title: 'Auditoría de referencia', value: base, exclude: other, change: setBase },
    { title: 'Auditoría a comparar', value: other, exclude: base, change: setOther },
  ];
  return (
    <section className="jr-comparison">
      {selectors.map(({ title, value, exclude, change }) => (
        <label key={title}>
          {title}
          <select value={value} onChange={(e) => change(Number(e.target.value))}>
            <option value={0}>Seleccionar inventario</option>
            {sessions
              .filter((s) => s.id !== exclude)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </label>
      ))}
      {first && second ? (
        <table>
          <caption>Totales de auditorías finalizadas</caption>
          <thead>
            <tr>
              <th>Indicador</th>
              <th>Referencia</th>
              <th>Comparado</th>
              <th>Cambio</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                ['countedUnits', 'Unidades contadas'],
                ['expectedProducts', 'Productos esperados'],
                ['countedExpectedProducts', 'Productos esperados contados'],
              ] as const
            ).map(([key, label]) => (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td>{formatNumber(first[key])}</td>
                <td>{formatNumber(second[key])}</td>
                <td>{signed(second[key] - first[key])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : base && other ? (
        <ErrorBanner message="Los totales de estas auditorías todavía no están disponibles." />
      ) : null}
    </section>
  );
}
