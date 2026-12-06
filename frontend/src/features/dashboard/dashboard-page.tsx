import { ArrowRightIcon } from '../../components/icons';
import { buttonStyles } from '../../components/ui';
import { Link } from '../../lib/router';
import { useDocumentTitle } from '../../lib/use-document-title';
import { SystemStatusPanel } from '../system-status/system-status-panel';
import { FeaturedMatches } from './featured-matches';
import { FeaturedPlayers } from './featured-players';
import { OverviewStats } from './overview-stats';

const STEPS = [
  { title: 'Read the situation', text: 'A real T20 match, frozen just before an over.' },
  { title: 'Make the call', text: 'Pick the bowler using only pre-match statistics, and explain why.' },
  { title: 'Get judged on reasoning', text: 'AI feedback on your thinking, never the outcome. Then see the real captain’s choice.' },
];

export function DashboardPage() {
  useDocumentTitle(null);
  return (
    <div className="space-y-10 lg:space-y-12">
      <section aria-labelledby="hero-heading" className="rounded-xl border border-line bg-surface-900 p-6 sm:p-10">
        <p className="text-[11px] font-semibold tracking-[0.2em] text-pitch-400 uppercase">Cricket decision intelligence</p>
        <h1
          id="hero-heading"
          className="mt-4 font-display text-4xl leading-[0.95] font-bold tracking-tight text-ink uppercase sm:text-6xl"
        >
          Think like the captain.
        </h1>
        <p className="mt-4 max-w-xl text-base text-ink-secondary">
          Step into real T20 matches at the moment a captain had to choose who bowls next, with only what they knew at the time.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link to="/captain-mode" className={buttonStyles.primary}>
            Take a challenge <ArrowRightIcon className="size-4" />
          </Link>
          <Link to="/cricket-iq" className={buttonStyles.secondary}>
            Your Cricket IQ
          </Link>
        </div>
        <ol className="mt-8 grid gap-5 border-t border-line pt-6 md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex gap-3">
              <span className="tabular font-mono text-xs leading-5 text-pitch-400">{index + 1}</span>
              <div>
                <h2 className="text-sm font-semibold text-ink">{step.title}</h2>
                <p className="mt-0.5 text-sm text-ink-muted">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <OverviewStats />
      <FeaturedMatches />
      <FeaturedPlayers />
      <SystemStatusPanel />
    </div>
  );
}
