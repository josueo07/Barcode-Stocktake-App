import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../../src/config';
import { AuthContext, type AuthContextValue } from '../../src/auth/AuthContext';
import { HomePage } from '../../src/pages/HomePage';
import { SessionListPage } from '../../src/pages/SessionListPage';
import { server } from '../mocks/server';

const draftSession = {
  id: 1,
  name: 'Draft Session',
  status: 'draft' as const,
  notes: null,
  startedAt: null,
  completedAt: null,
  createdAt: new Date().toISOString(),
};

const activeSession = {
  ...draftSession,
  id: 2,
  name: 'Active Session',
  status: 'active' as const,
};

const supervisorAuth: AuthContextValue = {
  user: { id: 1, username: 'sup', displayName: 'Sup', role: 'supervisor' },
  isSupervisor: true,
  login: async () => {},
  logout: async () => true,
  updateCurrentUser: () => {},
};

const noOverview = http.get(`${config.apiBaseUrl}/api/sessions/overview`, () =>
  HttpResponse.json({ overview: [] }),
);

function renderPage(page = <SessionListPage />, auth = supervisorAuth) {
  return render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter>{page}</MemoryRouter>
    </AuthContext.Provider>,
  );
}

describe('SessionListPage', () => {
  afterEach(() => vi.restoreAllMocks());
  it('shows the delete action for drafts and active sessions', async () => {
    server.use(
      noOverview,
      http.get(`${config.apiBaseUrl}/api/sessions`, () =>
        HttpResponse.json({ sessions: [draftSession, activeSession] }),
      ),
    );

    renderPage();

    await waitFor(() => expect(screen.getByText('Draft Session')).toBeInTheDocument());

    const items = screen.getAllByRole('listitem');
    const draftItem = items.find((li) => li.textContent?.includes('Draft Session'));
    const activeItem = items.find((li) => li.textContent?.includes('Active Session'));

    expect(
      within(draftItem as HTMLElement).getByRole('button', { name: /borrar/i }),
    ).toBeInTheDocument();
    expect(
      within(activeItem as HTMLElement).getByRole('button', { name: /borrar/i }),
    ).toBeInTheDocument();
  });

  it('removes a session from the list after a successful delete', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    let sessions = [draftSession];
    server.use(
      noOverview,
      http.get(`${config.apiBaseUrl}/api/sessions`, () => HttpResponse.json({ sessions })),
      http.delete(`${config.apiBaseUrl}/api/sessions/1`, ({ request }) => {
        expect(new URL(request.url).searchParams.get('confirm')).toBe('true');
        sessions = [];
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const user = userEvent.setup();
    renderPage();

    await waitFor(() => expect(screen.getByText('Draft Session')).toBeInTheDocument());
    const deleteButton = screen.getByRole('button', { name: /borrar/i });
    await user.click(deleteButton);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(draftSession.name));
    expect(sessions).toEqual([draftSession]);
    await user.click(deleteButton);

    await waitFor(() => expect(screen.getByText(/todavía no hay conteos/i)).toBeInTheDocument());
  });

  it('shows an error banner when delete fails and keeps the session listed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    server.use(
      noOverview,
      http.get(`${config.apiBaseUrl}/api/sessions`, () =>
        HttpResponse.json({ sessions: [draftSession] }),
      ),
      http.delete(`${config.apiBaseUrl}/api/sessions/1`, () =>
        HttpResponse.json({ error: { message: 'No se pudo borrar el conteo.' } }, { status: 409 }),
      ),
    );

    const user = userEvent.setup();
    renderPage();

    await waitFor(() => expect(screen.getByText('Draft Session')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /borrar/i }));

    await waitFor(() =>
      expect(screen.getByText(/no se pudo borrar el conteo/i)).toBeInTheDocument(),
    );
    expect(screen.getByText('Draft Session')).toBeInTheDocument();
  });

  it('shows the leader home: counts by status, quick actions and progress of active counts', async () => {
    server.use(
      http.get(`${config.apiBaseUrl}/api/sessions`, () =>
        HttpResponse.json({
          sessions: [
            draftSession,
            activeSession,
            { ...draftSession, id: 3, name: 'Cerrado 2025', status: 'completed' },
          ],
        }),
      ),
      http.get(`${config.apiBaseUrl}/api/sessions/overview`, () =>
        HttpResponse.json({
          overview: [
            {
              sessionId: 2,
              expectedProducts: 200,
              countedExpectedProducts: 50,
              scans: 80,
              countedUnits: 310,
              lastScanAt: new Date().toISOString(),
              lateScansPending: 0,
            },
            {
              sessionId: 3,
              expectedProducts: 0,
              countedExpectedProducts: 0,
              scans: 4,
              countedUnits: 4,
              lastScanAt: null,
              lateScansPending: 2,
            },
          ],
        }),
      ),
    );

    const user = userEvent.setup();
    const home = renderPage(<HomePage />);
    await screen.findByText('50 de 200 productos contados');
    expect(screen.getByRole('heading', { name: 'Inventario JR' })).toBeInTheDocument();
    expect(screen.getByText('25% contado')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: /active session/i })).toHaveAttribute(
      'aria-valuenow',
      '25',
    );
    expect(screen.getByRole('link', { name: /inventarios activos/i })).toHaveAttribute(
      'href',
      '/inventarios?estado=active',
    );
    expect(screen.getByRole('link', { name: 'Escanear' })).toHaveAttribute(
      'href',
      '/sessions/2/scan',
    );
    expect(screen.getByText(/pendientes de revisión · 2/)).toBeInTheDocument();
    home.unmount();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Cerrados' }));
    const list = screen.getByRole('list');
    expect(within(list).getByText('Cerrado 2025')).toBeInTheDocument();
    expect(within(list).queryByText('Draft Session')).not.toBeInTheDocument();
  });

  it('resumes the employee’s last active inventory and asks which to scan when several are active', async () => {
    localStorage.setItem('jr.ultima-auditoria.1', '9');
    server.use(
      http.get(`${config.apiBaseUrl}/api/sessions`, () =>
        HttpResponse.json({
          sessions: [activeSession, { ...activeSession, id: 9, name: 'Turno de noche' }],
        }),
      ),
    );
    renderPage(<HomePage />, {
      ...supervisorAuth,
      isSupervisor: false,
      user: { ...supervisorAuth.user!, role: 'counter' },
    });
    // The employee enters through «Mis áreas» (fase 2: delegación por áreas).
    expect(await screen.findByRole('link', { name: /Turno de noche/ })).toHaveAttribute(
      'href',
      '/sessions/9/areas',
    );
    expect(screen.getByRole('link', { name: 'Escanear' })).toHaveAttribute(
      'href',
      '/inventarios?accion=escanear',
    );
    expect(screen.queryByText('Soluciones de inventario')).not.toBeInTheDocument();
    expect(screen.queryByText('Reportes')).not.toBeInTheDocument();
    localStorage.removeItem('jr.ultima-auditoria.1');
  });
});
