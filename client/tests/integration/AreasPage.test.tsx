import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionAreaWithProgress, StocktakeSession } from '@barcode-stocktake/shared';
import { config } from '../../src/config';
import { AuthContext, type AuthContextValue } from '../../src/auth/AuthContext';
import { SessionContext } from '../../src/context/useSessionContext';
import { enqueueScan, getPendingScans, offlineDb } from '../../src/db/offlineQueue';
import { AreasPage } from '../../src/pages/AreasPage';
import { server } from '../mocks/server';

const session: StocktakeSession = {
  id: 7,
  name: 'Anual',
  status: 'active',
  notes: null,
  costEnabled: false,
  startedAt: null,
  completedAt: null,
  createdAt: '2026-11-29T20:00:00Z',
};

const progress = {
  scans: 2,
  units: 5,
  products: 1,
  lastScanAt: '2026-11-29T20:30:00Z',
  authors: [{ userId: 2, displayName: 'Ana', scans: 2, units: 5 }],
  needsReview: 0,
  excluded: 0,
};

const area = (over: Partial<SessionAreaWithProgress>): SessionAreaWithProgress => ({
  id: 1,
  sessionId: 7,
  name: 'Pasillo 1',
  assignedUserId: 2,
  assignedUserName: 'Ana',
  status: 'in_progress',
  round: 1,
  recountNote: null,
  completedAt: null,
  completedByUserId: null,
  createdAt: '2026-11-29T20:00:00Z',
  updatedAt: '2026-11-29T20:00:00Z',
  progress,
  ...over,
});

const auth = (role: 'supervisor' | 'counter'): AuthContextValue => ({
  user: { id: role === 'supervisor' ? 1 : 2, username: role, displayName: role, role },
  isSupervisor: role === 'supervisor',
  login: async () => {},
  logout: async () => true,
  updateCurrentUser: () => {},
});

function renderAreas(role: 'supervisor' | 'counter') {
  return render(
    <AuthContext.Provider value={auth(role)}>
      <SessionContext.Provider value={{ session, refreshSession: async () => {}, socket: null }}>
        <MemoryRouter>
          <AreasPage />
        </MemoryRouter>
      </SessionContext.Provider>
    </AuthContext.Provider>,
  );
}

const api = (path: string) => `${config.apiBaseUrl}/api/sessions/7${path}`;

describe('Áreas', () => {
  beforeEach(async () => {
    await offlineDb.scans.clear();
    await offlineDb.areas.clear();
  });

  it('el empleado abre su área, ve lo pendiente del teléfono y la marca terminada', async () => {
    let done = false;
    server.use(
      http.get(api('/areas'), () =>
        HttpResponse.json({
          areas: [area({ status: done ? 'done' : 'in_progress' })],
          overview: null,
        }),
      ),
      http.post(api('/areas/1/done'), () => {
        done = true;
        return HttpResponse.json({ area: area({ status: 'done' }) });
      }),
    );
    await enqueueScan(7, { clientScanId: 'x', barcode: '1', scannedAt: 'now', areaId: 1 }, 2);

    renderAreas('counter');
    expect(await screen.findByRole('heading', { name: 'Mis áreas' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Escanear en Pasillo 1' })).toHaveAttribute(
      'href',
      '/scan?area=1',
    );
    expect(await screen.findByText(/1 sin enviar en este teléfono/)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Marcar terminada' }));
    await user.click(screen.getByRole('button', { name: 'Sí, terminé Pasillo 1' }));
    expect(await screen.findByText('Terminada')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Escanear en/ })).not.toBeInTheDocument();
  });

  it('sin conexión, el empleado ve la última lista guardada de sus áreas', async () => {
    server.use(
      http.get(api('/areas'), () =>
        HttpResponse.json({
          areas: [area({ round: 2, recountNote: 'Fila de abajo' })],
          overview: null,
        }),
      ),
    );
    const first = renderAreas('counter');
    await screen.findByText('Pasillo 1');
    first.unmount();

    server.use(http.get(api('/areas'), () => HttpResponse.error()));
    renderAreas('counter');
    expect(await screen.findByText(/Sin conexión/)).toBeInTheDocument();
    expect(screen.getByText('Reconteo · ronda 2')).toBeInTheDocument();
    expect(screen.getByText(/«Fila de abajo»/)).toBeInTheDocument();
  });

  it('el líder ve el avance, reasigna y resuelve lecturas por revisar', async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const record =
      (method: string) =>
      async ({ request }: { request: Request }) => {
        calls.push({ method, path: new URL(request.url).pathname, body: await request.json() });
        return HttpResponse.json({ area: area({}), changed: 1 });
      };
    server.use(
      http.get(api('/areas'), () =>
        HttpResponse.json({
          areas: [
            area({ progress: { ...progress, needsReview: 1 } }),
            area({ id: 2, name: 'Pasillo 2', assignedUserId: 3, assignedUserName: 'Beto' }),
          ],
          overview: { total: 2, pending: 0, inProgress: 2, done: 0, recounting: 0, needsReview: 1 },
        }),
      ),
      http.get(`${config.apiBaseUrl}/api/users`, () =>
        HttpResponse.json({
          users: [
            { id: 2, username: 'ana', displayName: 'Ana', role: 'counter', active: true },
            { id: 3, username: 'beto', displayName: 'Beto', role: 'counter', active: true },
          ],
        }),
      ),
      http.get(api('/review-scans'), () =>
        HttpResponse.json({
          scans: [
            {
              id: 55,
              areaId: 2,
              areaName: 'Pasillo 2',
              areaRound: 1,
              userId: 3,
              authorName: 'Beto',
              barcode: '0300450123456',
              productName: 'Acetaminofén',
              quantity: 2,
              scannedAt: '2026-11-29T20:10:00Z',
              syncedAt: '2026-11-29T20:40:00Z',
              reason: 'reassigned',
              counted: true,
            },
          ],
        }),
      ),
      http.patch(api('/areas/2'), record('PATCH')),
      http.post(api('/review-scans'), record('POST')),
    );

    renderAreas('supervisor');
    expect(await screen.findByLabelText('Avance por áreas')).toHaveTextContent('0/2terminadas');
    expect(screen.getByText('Hecha antes de reasignar el área')).toBeInTheDocument();
    expect(
      screen.getByText(/Acetaminofén · 2 u. · Beto · Pasillo 2 \(ronda 1\)/),
    ).toBeInTheDocument();

    const user = userEvent.setup();
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Responsable de Pasillo 2' })).toHaveTextContent(
        'Ana',
      ),
    );
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Responsable de Pasillo 2' }),
      '2',
    );
    await user.click(screen.getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls).toEqual([
      { method: 'PATCH', path: '/api/sessions/7/areas/2', body: { assignedUserId: 2 } },
      {
        method: 'POST',
        path: '/api/sessions/7/review-scans',
        body: { scanIds: [55], action: 'exclude' },
      },
    ]);
  });

  it('la cola del teléfono conserva el área y la ronda de cada lectura', async () => {
    await enqueueScan(
      7,
      { clientScanId: 'y', barcode: '1', scannedAt: 'now', areaId: 2, areaRound: 3 },
      2,
    );
    expect((await getPendingScans(7, 2))[0]).toMatchObject({ areaId: 2, areaRound: 3, userId: 2 });
  });
});
