import { Panel, Stat, Tag, cx } from '../../components/ui';
import { formatDecimal, formatInteger, formatOvers, plural } from '../../lib/format';
import type { BatterAtCrease, ChallengeDetail } from './types';

/** Fewer balls than this and a batter's strike rate is flagged as a small sample. */
const SMALL_BATTING_SAMPLE = 100;

export function Scoreboard({ challenge }: { challenge: ChallengeDetail }) {
  const s = challenge.situation;
  const oversLeft = formatOvers(s.remainingBalls);
  return (
    <Panel title="The situation" subtitle={`Before over ${s.overToBowl} · ${s.innings === 1 ? '1st innings' : '2nd innings, chasing'}`}>
      <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
        <div>
          <p className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">{s.battingTeam}</p>
          <p className="tabular font-display text-5xl leading-none font-bold text-ink sm:text-6xl">
            {s.score}/{s.wickets}
          </p>
          <p className="tabular mt-1 text-sm text-ink-muted">{formatOvers(s.oversCompleted * 6)} overs</p>
        </div>
        {s.requiredRuns !== null && (
          <div className="rounded-md border border-trophy-400/30 bg-trophy-950/40 px-4 py-3">
            <p className="text-[11px] font-semibold tracking-wider text-trophy-400 uppercase">To win</p>
            <p className="tabular font-display text-3xl leading-none font-semibold text-ink">
              {s.requiredRuns} <span className="text-lg text-ink-secondary">from {s.remainingBalls}</span>
            </p>
          </div>
        )}
      </div>
      <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-5 border-t border-line pt-5 sm:grid-cols-4 xl:grid-cols-2">
        {s.target !== null && <Stat size="sm" label="Target" value={formatInteger(s.target)} />}
        {s.requiredRunRate !== null && <Stat size="sm" label="Required rate" value={formatDecimal(s.requiredRunRate)} />}
        <Stat size="sm" label="Current rate" value={formatDecimal(s.currentRunRate)} />
        {s.target === null && <Stat size="sm" label="Overs left" value={oversLeft} hint={plural(s.remainingBalls, 'ball')} />}
        <Stat size="sm" label="Wickets in hand" value={formatInteger(10 - s.wickets)} />
      </dl>
      {challenge.firstInnings && (
        <p className="tabular mt-5 text-sm text-ink-secondary">
          First innings: {challenge.firstInnings.battingTeam} {challenge.firstInnings.runs}/{challenge.firstInnings.wickets} (
          {formatOvers(challenge.firstInnings.legalBalls)} ov)
        </p>
      )}
    </Panel>
  );
}

function BatterCard({ batter, onStrike }: { batter: BatterAtCrease; onStrike: boolean }) {
  const career = batter.statistics?.batting;
  const small = (career?.ballsFaced ?? 0) < SMALL_BATTING_SAMPLE;
  return (
    <div className="rounded-md border border-line bg-surface-950/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-ink">{batter.name}</p>
        {onStrike ? <Tag tone="pitch">On strike</Tag> : <Tag tone="outline">Non-striker</Tag>}
      </div>
      <p className="tabular mt-2 font-display text-2xl font-semibold text-ink">
        {batter.runs}
        <span className="text-base text-ink-muted"> ({batter.balls})</span>
        <span className="ml-2 text-sm font-normal text-ink-muted">
          {batter.fours}×4 · {batter.sixes}×6
        </span>
      </p>
      <dl className="mt-3 grid grid-cols-3 gap-3 border-t border-line pt-3">
        <Stat size="sm" label="T20 SR" value={formatDecimal(career?.strikeRate)} />
        <Stat size="sm" label="Average" value={formatDecimal(career?.average)} />
        <Stat size="sm" label="Death SR" value={formatDecimal(career?.deathStrikeRate)} />
      </dl>
      <p className="mt-2 text-xs text-ink-muted">
        {career
          ? `Before this match: ${plural(career.innings, 'innings', 'innings')}, ${plural(career.ballsFaced, 'ball')} faced, ${plural(career.deathBallsFaced, 'death-over ball')}.`
          : 'No earlier T20 record in the dataset.'}
        {career && small && ' Small sample.'}
      </p>
    </div>
  );
}

export function AtTheCrease({ challenge }: { challenge: ChallengeDetail }) {
  const { batting } = challenge;
  return (
    <Panel title="At the crease" subtitle="Records before this match. Death SR = strike rate in overs 16–20.">
      <div className="grid gap-3 sm:grid-cols-2">
        <BatterCard batter={batting.striker} onStrike />
        <BatterCard batter={batting.nonStriker} onStrike={false} />
      </div>
      <div className="mt-4 flex flex-wrap gap-x-8 gap-y-2 text-sm text-ink-secondary">
        <p>
          Partnership:{' '}
          <span className="tabular text-ink">
            {batting.partnership.runs} ({batting.partnership.balls})
          </span>
        </p>
        <details className="group">
          <summary className="cursor-pointer list-none text-ink-secondary hover:text-ink">
            Still to bat: <span className="text-ink">{batting.yetToBat.length}</span>{' '}
            <span className="text-xs text-pitch-400 group-open:hidden">show</span>
          </summary>
          <p className="mt-1 text-xs text-ink-muted">
            {batting.yetToBat.length > 0 ? batting.yetToBat.map((p) => p.name).join(', ') : 'Nobody'}. Batting order
            is not known, so names are alphabetical.
          </p>
        </details>
      </div>
    </Panel>
  );
}

/** Runs per completed over, with wickets marked: the momentum the captain has seen so far. */
export function InningsProgress({ challenge }: { challenge: ChallengeDetail }) {
  const { overs, situation } = challenge;
  const required = situation.requiredRunRate;
  const max = Math.max(...overs.map((o) => o.runs), required ?? 0, 6);
  return (
    <Panel
      title="How the innings has gone"
      subtitle={required !== null ? 'Runs per over so far. The line is the rate now required.' : 'Runs per over so far.'}
    >
      <figure>
        <div className="relative">
          <ol className="flex h-40 items-end gap-1 border-b border-line-strong" aria-label="Runs per over">
            {overs.map((o) => (
              <li key={o.over} className="flex h-full flex-1 flex-col items-center justify-end" title={`Over ${o.over}: ${o.runs} runs${o.wickets ? `, ${plural(o.wickets, 'wicket')}` : ''}`}>
                <span className="sr-only">
                  Over {o.over}: {o.runs} runs{o.wickets ? `, ${plural(o.wickets, 'wicket')}` : ''}
                </span>
                {o.wickets > 0 && (
                  <span aria-hidden className="mb-0.5 text-[10px] font-bold text-leather-400">
                    {o.wickets > 1 ? `${o.wickets}W` : 'W'}
                  </span>
                )}
                <span aria-hidden className="tabular mb-0.5 hidden text-[10px] text-ink-muted sm:block">
                  {o.runs}
                </span>
                <span
                  aria-hidden
                  className={cx('w-full rounded-t-sm', o.over > 15 ? 'bg-pitch-300' : o.over > 6 ? 'bg-pitch-500' : 'bg-pitch-600')}
                  style={{ height: `${Math.max((o.runs / max) * 100, 2)}%` }}
                />
              </li>
            ))}
          </ol>
          {required !== null && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 border-t border-dashed border-trophy-400"
              style={{ bottom: `${(required / max) * 100}%` }}
            >
              <span className="tabular absolute -top-5 right-0 rounded bg-surface-900 px-1 text-[10px] text-trophy-400">
                Required {formatDecimal(required)}
              </span>
            </div>
          )}
        </div>
        <div className="tabular mt-1 flex gap-1 text-[10px] text-ink-muted" aria-hidden>
          {overs.map((o) => (
            <span key={o.over} className="flex-1 text-center">
              {o.over % 5 === 0 || o.over === 1 ? o.over : ''}
            </span>
          ))}
        </div>
        <figcaption className="mt-2 text-xs text-ink-muted">
          Over number along the bottom · W = wicket in that over · shading marks powerplay, middle and death overs
        </figcaption>
      </figure>
    </Panel>
  );
}
