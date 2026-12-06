import { useEffect, useState, type ComponentType, type ReactNode, type SVGProps } from 'react';
import { Link, useRouter } from '../lib/router';
import { BrandMark } from './brand-mark';
import { CaptainIcon, CloseIcon, DashboardIcon, IqIcon, MatchIcon, MenuIcon, PlayerIcon } from './icons';
import { cx } from './ui';

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** Path prefixes that mark this item as current. */
  match: (pathname: string) => boolean;
}

const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: DashboardIcon, match: (p) => p === '/' },
  { to: '/matches', label: 'Match Centre', icon: MatchIcon, match: (p) => p.startsWith('/matches') },
  { to: '/players', label: 'Player Intelligence', icon: PlayerIcon, match: (p) => p.startsWith('/players') },
  { to: '/captain-mode', label: 'Captain Mode', icon: CaptainIcon, match: (p) => p.startsWith('/captain-mode') },
  { to: '/cricket-iq', label: 'Cricket IQ', icon: IqIcon, match: (p) => p.startsWith('/cricket-iq') },
];

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const { location } = useRouter();
  return (
    <ul className="space-y-1">
      {NAV.map((item) => {
        const active = item.match(location.pathname);
        const Icon = item.icon;
        return (
          <li key={item.to}>
            <Link
              to={item.to}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cx(
                'group flex min-h-11 items-center gap-3 rounded-md border-l-2 px-3 text-sm font-medium transition-colors',
                active
                  ? 'border-pitch-400 bg-surface-800 text-ink'
                  : 'border-transparent text-ink-secondary hover:bg-surface-800/60 hover:text-ink',
              )}
            >
              <Icon className={cx('size-5 shrink-0', active ? 'text-pitch-400' : 'text-ink-muted group-hover:text-ink-secondary')} />
              <span className="flex-1">{item.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function SidebarFooter() {
  return (
    <div className="border-t border-line px-5 py-4 text-xs leading-relaxed text-ink-muted">
      <p>
        Historical T20I and IPL data from{' '}
        <a
          href="https://cricsheet.org/"
          target="_blank"
          rel="noreferrer"
          className="text-ink-secondary underline decoration-line-strong underline-offset-2 hover:text-ink"
        >
          cricsheet.org
        </a>{' '}
        (ODC-BY)
      </p>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { location } = useRouter();

  // Close the mobile menu whenever the route changes.
  useEffect(() => setMenuOpen(false), [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <div className="min-h-dvh lg:pl-64">
      <a
        href="#main"
        className="sr-only z-50 rounded bg-pitch-400 px-3 py-2 text-sm font-semibold text-surface-950 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>

      {/* Desktop navigation rail */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-line bg-surface-900 lg:flex">
        <Link to="/" className="block px-5 pt-6 pb-7" aria-label="Captain's Call home">
          <BrandMark />
        </Link>
        <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3">
          <NavLinks />
        </nav>
        <SidebarFooter />
      </aside>

      {/* Mobile / tablet top bar */}
      <header className="sticky top-0 z-30 border-b border-line bg-surface-900/95 backdrop-blur lg:hidden">
        <div className="flex h-14 items-center justify-between px-4">
          <Link to="/" aria-label="Captain's Call home">
            <BrandMark />
          </Link>
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-expanded={menuOpen}
            aria-controls="mobile-nav"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            className="inline-flex size-11 items-center justify-center rounded-md text-ink-secondary hover:bg-surface-800 hover:text-ink"
          >
            {menuOpen ? <CloseIcon /> : <MenuIcon />}
          </button>
        </div>
        {menuOpen && (
          <nav id="mobile-nav" aria-label="Primary" className="border-t border-line px-3 py-3">
            <NavLinks onNavigate={() => setMenuOpen(false)} />
          </nav>
        )}
      </header>

      <main id="main" className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8 lg:py-10">
        {children}
      </main>
    </div>
  );
}
