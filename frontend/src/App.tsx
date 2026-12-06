import type { ReactNode } from 'react';
import { AppShell } from './components/app-shell';
import { EmptyState } from './components/data-state';
import { buttonStyles } from './components/ui';
import { ChallengeListPage } from './features/captain-mode/challenge-list-page';
import { ChallengePage } from './features/captain-mode/challenge-page';
import { CricketIqPage } from './features/cricket-iq/cricket-iq-page';
import { DashboardPage } from './features/dashboard/dashboard-page';
import { MatchCentrePage } from './features/match-centre/match-centre-page';
import { MatchDetailPage } from './features/match-centre/match-detail-page';
import { PlayerDirectoryPage } from './features/players/player-directory-page';
import { PlayerProfilePage } from './features/players/player-profile-page';
import { Link, RouterProvider, matchPath, useRouter } from './lib/router';
import { useDocumentTitle } from './lib/use-document-title';

function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <EmptyState
      title="Page not found"
      action={
        <Link to="/" className={buttonStyles.secondary}>
          Back to the dashboard
        </Link>
      }
    >
      There&rsquo;s nothing at this address.
    </EmptyState>
  );
}

function Routes(): ReactNode {
  const { pathname } = useRouter().location;
  let params: Record<string, string> | null;

  if (matchPath('/', pathname)) return <DashboardPage />;
  if (matchPath('/matches', pathname)) return <MatchCentrePage />;
  if ((params = matchPath('/matches/:id', pathname))) return <MatchDetailPage key={params.id} id={params.id ?? ''} />;
  if (matchPath('/players', pathname)) return <PlayerDirectoryPage />;
  if ((params = matchPath('/players/:id', pathname))) return <PlayerProfilePage key={params.id} id={params.id ?? ''} />;
  if (matchPath('/captain-mode', pathname)) return <ChallengeListPage />;
  if ((params = matchPath('/captain-mode/:id', pathname))) return <ChallengePage key={params.id} id={params.id ?? ''} />;
  if (matchPath('/cricket-iq', pathname)) return <CricketIqPage />;
  return <NotFoundPage />;
}

export default function App() {
  return (
    <RouterProvider>
      <AppShell>
        <Routes />
      </AppShell>
    </RouterProvider>
  );
}
