import { lazy, Suspense } from 'react';
import { createBrowserRouter } from 'react-router-dom';
import { LoadingIndicator } from './components/common/LoadingIndicator';
import { AppShell } from './AppShell';
import { SessionLayout } from './context/SessionLayout';
import { AreasPage } from './pages/AreasPage';
import { HomePage } from './pages/HomePage';
import { ProfilePage } from './pages/ProfilePage';
import { SessionDashboardPage } from './pages/SessionDashboardPage';
import { SessionListPage } from './pages/SessionListPage';
import { UsersPage } from './pages/UsersPage';
import { VarianceReportPage } from './pages/VarianceReportPage';

// Lazy-loaded: @ericblade/quagga2 is the bulk of the app's JS weight and is only needed
// once someone opens the Scan tab, not for the dashboard/report views most sessions live in.
const ScanPage = lazy(() => import('./pages/ScanPage').then((m) => ({ default: m.ScanPage })));

export const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/inventarios', element: <SessionListPage /> },
      { path: '/perfil', element: <ProfilePage /> },
      { path: '/users', element: <UsersPage /> },
      {
        path: '/sessions/:id',
        element: <SessionLayout />,
        children: [
          { index: true, element: <SessionDashboardPage /> },
          {
            path: 'scan',
            element: (
              <Suspense fallback={<LoadingIndicator label="Cargando escáner…" />}>
                <ScanPage />
              </Suspense>
            ),
          },
          { path: 'areas', element: <AreasPage /> },
          { path: 'report', element: <VarianceReportPage /> },
        ],
      },
    ],
  },
]);
