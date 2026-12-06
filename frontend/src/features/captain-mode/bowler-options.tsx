import type { ReactNode } from 'react';
import { Panel, cx } from '../../components/ui';
import { formatDecimal, formatInteger, formatOvers, formatPercent, plural } from '../../lib/format';
import type { BatterAtCrease, Candidate, ChallengeDetail, MatchupStatistics, UnavailableReason } from './types';

/** Sample-size thresholds below which a figure is flagged. */
const SMALL = { career: 120, death: 60, matchup: 30 } as const;

const UNAVAILABLE_TEXT: Record<UnavailableReason, string> = {
  quota_complete: 'has bowled the maximum four overs',
  bowled_previous_over: 'bowled the previous over (no bowler may bowl two in a row)',
  left_mid_over: 'did not finish an over earlier in this innings and did not bowl again (for example, injury)',
};

function figures(c: Candidate): string {
  const t = c.thisInnings;
  return t.bowledThisInnings
    ? `${formatOvers(t.balls)}–${t.runsConceded}–${t.wickets}`
    : 'Not bowled yet';
}

function Matchup({ label, batter, m }: { label: string; batter: BatterAtCrease; m: MatchupStatistics | undefined }) {
  const met = m && m.ballsFaced > 0;
  return (
    <div className="min-w-0">
      <dt className="truncate text-[11px] text-ink-muted" title={batter.name}>
        {label} <span className="text-ink-secondary">{batter.name}</span>
      </dt>
      <dd className="tabular mt-0.5 text-sm text-ink">
        {met ? (
          <>
            {m.runs} off {m.ballsFaced}
            {m.dismissals > 0 && <span className="font-semibold text-trophy-400"> · {plural(m.dismissals, 'out', 'outs')}</span>}
            {m.ballsFaced < SMALL.matchup && <span className="text-xs text-ink-muted"> · small sample</span>}
          </>
        ) : (
          <span className="text-ink-muted">No previous meeting</span>
        )}
      </dd>
    </div>
  );
}

function MiniStat({ label, value, hint }: { label: string; value: string; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] tracking-wider text-ink-muted uppercase">{label}</dt>
      <dd className={cx('tabular mt-0.5 font-display text-lg leading-none font-semibold', value === 'N/A' ? 'text-ink-muted' : 'text-ink')}>
        {value}
      </dd>
      {hint && <dd className="mt-0.5 text-[11px] text-ink-muted">{hint}</dd>}
    </div>
  );
}

function CandidateCard({
  candidate,
  challenge,
  selected,
  disabled,
  onSelect,
}: {
  candidate: Candidate;
  challenge: ChallengeDetail;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const s = candidate.statistics;
  const { striker, nonStriker } = challenge.batting;
  const careerBalls = s?.bowling.balls ?? 0;
  const deathBalls = s?.deathOvers.balls ?? 0;
  const form = s?.recentForm;
  return (
    <li>
      <label
        className={cx(
          'flex h-full cursor-pointer flex-col gap-4 rounded-lg border bg-surface-900 p-4 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-pitch-400',
          selected ? 'border-pitch-400 bg-pitch-950/30 ring-1 ring-pitch-400' : 'border-line hover:border-line-strong',
          disabled && 'cursor-default',
          disabled && !selected && 'opacity-60',
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-display text-xl leading-tight font-bold tracking-wide text-ink uppercase">{candidate.name}</p>
            <p className="tabular mt-0.5 text-sm text-ink-secondary">
              This innings: {figures(candidate)}
              <span className="text-ink-muted"> · {plural(candidate.thisInnings.oversRemaining, 'over')} left</span>
            </p>
          </div>
          <input
            type="radio"
            name="bowler"
            value={candidate.id}
            checked={selected}
            disabled={disabled}
            onChange={onSelect}
            className="mt-1 size-5 shrink-0 accent-pitch-400"
            aria-label={`Choose ${candidate.name}`}
          />
        </div>

        {careerBalls === 0 ? (
          <p className="text-sm text-ink-muted">No earlier T20 bowling in the dataset.</p>
        ) : (
          <dl className="grid grid-cols-3 gap-3">
            <MiniStat
              label="Economy"
              value={formatDecimal(s?.bowling.economy)}
              hint={
                <>
                  <span className="block">{plural(s?.bowling.wickets ?? 0, 'wkt', 'wkts')}</span>
                  <span className="block">{formatOvers(careerBalls)} ov</span>
                  {careerBalls < SMALL.career && <span className="block text-trophy-400">Small sample</span>}
                </>
              }
            />
            <MiniStat
              label="Death econ"
              value={formatDecimal(s?.deathOvers.economy)}
              hint={
                deathBalls === 0 ? (
                  'No death overs'
                ) : (
                  <>
                    <span className="block">{plural(s?.deathOvers.wickets ?? 0, 'wkt', 'wkts')}</span>
                    <span className="block">{formatOvers(deathBalls)} ov</span>
                    {deathBalls < SMALL.death && <span className="block text-trophy-400">Small sample</span>}
                  </>
                )
              }
            />
            <MiniStat
              label="Form econ"
              value={form && form.matches.length > 0 ? formatDecimal(form.economy) : 'N/A'}
              hint={
                form && form.matches.length > 0 ? (
                  <>
                    <span className="block">{plural(form.wickets, 'wkt', 'wkts')}</span>
                    <span className="block">Last {form.matches.length} matches</span>
                  </>
                ) : undefined
              }
            />
          </dl>
        )}

        <dl className="mt-auto grid gap-2 border-t border-line pt-3 sm:grid-cols-2">
          <Matchup label="v" batter={striker} m={s?.vsBatters[striker.id]} />
          <Matchup label="v" batter={nonStriker} m={s?.vsBatters[nonStriker.id]} />
        </dl>
      </label>
    </li>
  );
}

type Column = {
  label: string;
  title: string;
  value: (c: Candidate) => number | null;
  format: (v: number | null) => string;
  /** Which end is better, for the gold highlight; omitted = no highlight. */
  better?: 'low' | 'high';
  /** Minimum sample (balls) for the value to compete for the highlight. */
  sample?: (c: Candidate) => number;
  minSample?: number;
};

const COLUMNS: Column[] = [
  { label: 'Left', title: 'Overs this bowler may still bowl', value: (c) => c.thisInnings.oversRemaining, format: (v) => formatInteger(v) },
  {
    label: 'Today',
    title: 'Economy in this innings so far',
    value: (c) => (c.thisInnings.balls > 0 ? Math.round((c.thisInnings.runsConceded * 600) / c.thisInnings.balls) / 100 : null),
    format: (v) => formatDecimal(v),
  },
  {
    label: 'Econ', title: 'Career T20 economy before this match', value: (c) => c.statistics?.bowling.economy ?? null,
    format: (v) => formatDecimal(v), better: 'low', sample: (c) => c.statistics?.bowling.balls ?? 0, minSample: SMALL.career,
  },
  {
    label: 'Avg', title: 'Runs per wicket', value: (c) => c.statistics?.bowling.average ?? null,
    format: (v) => formatDecimal(v), better: 'low', sample: (c) => c.statistics?.bowling.balls ?? 0, minSample: SMALL.career,
  },
  {
    label: 'SR', title: 'Balls per wicket', value: (c) => c.statistics?.bowling.strikeRate ?? null,
    format: (v) => formatDecimal(v), better: 'low', sample: (c) => c.statistics?.bowling.balls ?? 0, minSample: SMALL.career,
  },
  {
    label: 'Dot %', title: 'Share of legal balls with no run conceded', value: (c) => c.statistics?.bowling.dotBallPercentage ?? null,
    format: (v) => formatPercent(v), better: 'high', sample: (c) => c.statistics?.bowling.balls ?? 0, minSample: SMALL.career,
  },
  {
    label: 'Death econ', title: 'Economy in overs 16–20 before this match', value: (c) => c.statistics?.deathOvers.economy ?? null,
    format: (v) => formatDecimal(v), better: 'low', sample: (c) => c.statistics?.deathOvers.balls ?? 0, minSample: SMALL.death,
  },
  {
    label: 'Death wkts', title: 'Wickets in overs 16–20', value: (c) => ((c.statistics?.deathOvers.balls ?? 0) > 0 ? c.statistics!.deathOvers.wickets : null),
    format: (v) => formatInteger(v),
  },
  {
    label: 'Form econ', title: 'Economy across the last five matches before this one', value: (c) => c.statistics?.recentForm.economy ?? null,
    format: (v) => formatDecimal(v),
  },
];

function bestValues(candidates: Candidate[]): Map<string, number> {
  const best = new Map<string, number>();
  for (const col of COLUMNS) {
    if (!col.better) continue;
    const values = candidates
      .filter((c) => !col.sample || col.sample(c) >= (col.minSample ?? 0))
      .map(col.value)
      .filter((v): v is number => v !== null);
    if (values.length > 1) best.set(col.label, col.better === 'low' ? Math.min(...values) : Math.max(...values));
  }
  return best;
}

function ComparisonTable({ challenge, selectedId }: { challenge: ChallengeDetail; selectedId: string | null }) {
  const best = bestValues(challenge.candidates);
  return (
    <div className="-mx-4 overflow-x-auto sm:-mx-5">
      <table className="w-full min-w-[720px] text-sm">
        <caption className="sr-only">Bowling options compared</caption>
        <thead className="border-y border-line">
          <tr className="text-[11px] tracking-wider text-ink-muted uppercase">
            <th scope="col" className="px-4 py-2 text-left font-semibold sm:pl-5">Bowler</th>
            {COLUMNS.map((col) => (
              <th key={col.label} scope="col" title={col.title} className="px-3 py-2 text-right font-semibold whitespace-nowrap last:pr-4 sm:last:pr-5">
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {challenge.candidates.map((c) => (
            <tr key={c.id} className={cx(c.id === selectedId && 'bg-pitch-950/40')}>
              <th scope="row" className="px-4 py-2.5 text-left font-medium whitespace-nowrap text-ink sm:pl-5">
                {c.name}
              </th>
              {COLUMNS.map((col) => {
                const v = col.value(c);
                const eligible = !col.sample || col.sample(c) >= (col.minSample ?? 0);
                const isBest = v !== null && eligible && best.get(col.label) === v;
                return (
                  <td
                    key={col.label}
                    className={cx(
                      'tabular px-3 py-2.5 text-right last:pr-4 sm:last:pr-5',
                      v === null ? 'text-ink-muted' : isBest ? 'font-semibold text-trophy-400' : 'text-ink-secondary',
                    )}
                  >
                    {col.format(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BowlerOptions({
  challenge,
  selectedId,
  locked,
  onSelect,
}: {
  challenge: ChallengeDetail;
  selectedId: string | null;
  locked: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="space-y-4">
      <Panel
        title="Compare the options"
        subtitle="T20 records before this match. Gold marks the best figure among bowlers with a reasonable sample (120+ balls, or 60+ at the death)."
        flush
      >
        <ComparisonTable challenge={challenge} selectedId={selectedId} />
      </Panel>

      <Panel
        title={locked ? 'Your bowler' : `Pick your bowler for over ${challenge.situation.overToBowl}`}
        subtitle={`${plural(challenge.candidates.length, 'eligible bowler')} from ${challenge.situation.bowlingTeam}, with their record against the two batters.`}
      >
        <fieldset disabled={locked}>
          <legend className="sr-only">Choose a bowler</legend>
          <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {challenge.candidates.map((c) => (
              <CandidateCard
                key={c.id}
                candidate={c}
                challenge={challenge}
                selected={c.id === selectedId}
                disabled={locked}
                onSelect={() => onSelect(c.id)}
              />
            ))}
          </ul>
        </fieldset>
        {challenge.unavailable.length > 0 && (
          <div className="mt-4 rounded-md border border-line px-3 py-2.5 text-sm text-ink-secondary">
            <p className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">Not available</p>
            <ul className="mt-1 space-y-0.5">
              {challenge.unavailable.map((u) => (
                <li key={u.id}>
                  <span className="text-ink">{u.name}</span> {UNAVAILABLE_TEXT[u.reason]}
                  <span className="tabular text-ink-muted">
                    {' '}
                    ({formatOvers(u.balls)}–{u.runsConceded}–{u.wickets})
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>
    </div>
  );
}
