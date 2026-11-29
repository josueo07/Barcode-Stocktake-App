import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@barcode-stocktake/shared';
import { SessionInsightsPanel } from '../../src/components/dashboard/SessionInsightsPanel';

const now = new Date('2026-11-29T22:00:00Z');

const summary: SessionSummary = {
  sessionId: 7,
  generatedAt: now.toISOString(),
  progress: {
    expectedProducts: 4,
    countedExpectedProducts: 3,
    expectedUnits: 40,
    countedUnits: 37,
  },
  breakdown: { matched: 1, short: 1, over: 1, uncounted: 1, notInFile: 1, unknown: 1 },
  value: { expectedCents: 10000, countedCents: 9600, varianceCents: -400 },
  activity: {
    scans: 12,
    lastScanAt: '2026-11-29T21:30:00Z',
    scansLastHour: 12,
    unitsLastHour: 37,
  },
  counters: [
    {
      userId: 2,
      displayName: 'Ana Ríos',
      scans: 8,
      units: 30,
      products: 3,
      lastScanAt: '2026-11-29T21:30:00Z',
      scansLastHour: 8,
    },
  ],
  lateScansPending: 2,
  areas: { total: 0, pending: 0, inProgress: 0, done: 0, recounting: 0, needsReview: 0 },
  topDiscrepancies: [
    {
      productId: 1,
      barcode: '222',
      name: 'Curitas',
      expectedQty: 5,
      countedQty: 3,
      variance: -2,
      valueVarianceCents: -400,
    },
  ],
  uncounted: [
    {
      productId: 3,
      barcode: '333',
      name: 'Jarabe',
      expectedQty: 4,
      countedQty: 0,
      variance: -4,
      valueVarianceCents: -4000,
    },
  ],
};

function renderPanel(status: 'active' | 'completed', data = summary) {
  return render(
    <MemoryRouter>
      <SessionInsightsPanel summary={data} status={status} sessionId={7} now={now} />
    </MemoryRouter>,
  );
}

describe('SessionInsightsPanel', () => {
  it('shows progress, differences in units and money, and each counter', () => {
    renderPanel('active');
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(screen.getByText('3 de 4 productos contados')).toBeInTheDocument();
    expect(screen.getAllByText('−$4.00')).toHaveLength(2); // total and Curitas

    const diffs = screen.getByRole('heading', { name: 'Mayores diferencias' });
    expect(diffs.parentElement).toHaveTextContent('Ver reporte');
    expect(screen.getByText('Curitas')).toBeInTheDocument();
    expect(screen.getByText('Jarabe')).toBeInTheDocument();
    expect(screen.getByText('Ana Ríos')).toBeInTheDocument();
    expect(screen.getByText(/8 escaneos · 3 productos · hace 30 min/)).toBeInTheDocument();
  });

  it('raises alerts for late scans, unknown codes, codes outside the file and idle counting', () => {
    renderPanel('active');
    const alerts = within(screen.getByRole('list', { name: 'Alertas' })).getAllByRole('listitem');
    const text = alerts.map((a) => a.textContent);
    expect(text).toEqual([
      '2 escaneos llegaron después del cierre. Revísalos abajo.',
      'Nadie ha escaneado desde hace 30 min.',
      '1 código no tiene nombre de producto.',
      '1 producto contado no está en el archivo del cliente.',
    ]);
  });

  it('warns when a closed count left products uncounted, and skips the idle alert', () => {
    renderPanel('completed', { ...summary, lateScansPending: 0 });
    expect(screen.getByText('Se cerró con 1 producto del archivo sin contar.')).toBeInTheDocument();
    expect(screen.queryByText(/nadie ha escaneado/i)).not.toBeInTheDocument();
  });

  it('works without a client file: shows units counted and no target', () => {
    renderPanel('active', {
      ...summary,
      progress: {
        expectedProducts: 0,
        countedExpectedProducts: 0,
        expectedUnits: 0,
        countedUnits: 9,
      },
      breakdown: { matched: 0, short: 0, over: 0, uncounted: 0, notInFile: 0, unknown: 0 },
      value: null,
      lateScansPending: 0,
      activity: { ...summary.activity, lastScanAt: now.toISOString() },
      topDiscrepancies: [],
      uncounted: [],
    });
    expect(screen.getByText(/sin archivo del cliente, no hay meta/)).toBeInTheDocument();
    expect(screen.getByText('Sin alertas.')).toBeInTheDocument();
    expect(screen.queryByText('Cuadran')).not.toBeInTheDocument();
  });
});
