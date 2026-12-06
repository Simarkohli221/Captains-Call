import { Panel, Stat, StatGrid } from '../../components/ui';
import type { PlayerStatistics } from '../../lib/api-types';
import { formatDecimal, formatInteger, formatOvers, formatPercent } from '../../lib/format';

/** Batting, bowling and death-over panels for one player. Missing ratios show as N/A. */

export function BattingPanel({ batting }: { batting: PlayerStatistics['batting'] }) {
  if (batting.innings === 0) {
    return (
      <Panel title="Batting">
        <p className="text-sm text-ink-muted">No batting innings in the imported matches.</p>
      </Panel>
    );
  }
  return (
    <Panel title="Batting" subtitle={`${formatInteger(batting.innings)} innings · ${formatInteger(batting.ballsFaced)} balls faced`}>
      <StatGrid>
        <Stat label="Runs" value={formatInteger(batting.runs)} size="lg" />
        <Stat
          label="Average"
          value={formatDecimal(batting.average)}
          hint={batting.average === null ? 'Never dismissed' : `${formatInteger(batting.dismissals)} dismissals`}
        />
        <Stat label="Strike rate" value={formatDecimal(batting.strikeRate)} hint="Runs per 100 balls" />
        <Stat label="Boundary %" value={formatPercent(batting.boundaryPercentage)} hint="Balls hit for 4 or 6" />
        <Stat label="Fours" value={formatInteger(batting.fours)} size="sm" />
        <Stat label="Sixes" value={formatInteger(batting.sixes)} size="sm" />
      </StatGrid>
    </Panel>
  );
}

export function BowlingPanel({ bowling }: { bowling: PlayerStatistics['bowling'] }) {
  if (bowling.innings === 0) {
    return (
      <Panel title="Bowling">
        <p className="text-sm text-ink-muted">Did not bowl in the imported matches.</p>
      </Panel>
    );
  }
  return (
    <Panel title="Bowling" subtitle={`${formatInteger(bowling.innings)} innings · ${formatOvers(bowling.balls)} overs`}>
      <StatGrid>
        <Stat label="Wickets" value={formatInteger(bowling.wickets)} size="lg" />
        <Stat label="Economy" value={formatDecimal(bowling.economy)} hint="Runs per over" />
        <Stat
          label="Average"
          value={formatDecimal(bowling.average)}
          hint={bowling.average === null ? 'No wickets' : 'Runs per wicket'}
        />
        <Stat label="Strike rate" value={formatDecimal(bowling.strikeRate)} hint="Balls per wicket" />
        <Stat label="Dot ball %" value={formatPercent(bowling.dotBallPercentage)} size="sm" />
        <Stat label="Runs conceded" value={formatInteger(bowling.runsConceded)} size="sm" />
      </StatGrid>
    </Panel>
  );
}

export function DeathOversPanel({
  death,
  bowling,
}: {
  death: PlayerStatistics['deathOvers'];
  bowling: PlayerStatistics['bowling'];
}) {
  if (death.balls === 0) {
    return (
      <Panel title="Death overs" subtitle="Overs 16–20">
        <p className="text-sm text-ink-muted">
          {bowling.innings === 0 ? 'Did not bowl in the imported matches.' : 'Has not bowled in overs 16–20 in the imported matches.'}
        </p>
      </Panel>
    );
  }
  const share = bowling.balls > 0 ? (death.balls / bowling.balls) * 100 : null;
  const diff = death.economy !== null && bowling.economy !== null ? death.economy - bowling.economy : null;
  return (
    <Panel title="Death overs" subtitle={`Overs 16–20 · ${formatOvers(death.balls)} overs bowled`}>
      <StatGrid>
        <Stat label="Wickets" value={formatInteger(death.wickets)} size="lg" />
        <Stat
          label="Economy"
          value={formatDecimal(death.economy)}
          hint={diff === null ? undefined : `${diff >= 0 ? '+' : ''}${diff.toFixed(2)} vs overall`}
        />
        <Stat label="Dot ball %" value={formatPercent(death.dotBallPercentage)} />
        <Stat label="Share of overs" value={formatPercent(share)} hint="Of all overs bowled" />
        <Stat label="Runs conceded" value={formatInteger(death.runsConceded)} size="sm" />
        <Stat label="Dot balls" value={formatInteger(death.dotBalls)} size="sm" />
      </StatGrid>
      {death.balls < 60 && (
        <p className="mt-4 text-xs text-ink-muted">
          Small sample: fewer than 10 overs at the death. Treat these figures with caution.
        </p>
      )}
    </Panel>
  );
}
