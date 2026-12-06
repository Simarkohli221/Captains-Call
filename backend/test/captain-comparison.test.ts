import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { ChallengeRow } from '../src/db/repositories/captain-challenges.repository.js';
import { COMPARISON_NOTES, ComparisonError, buildComparison } from '../src/services/captain-mode/comparison.js';

// ── A synthetic challenge: a chase before the 17th over ────────────────────
const ID = {
  striker: '00000000-0000-4000-8000-0000000000a1',
  nonStriker: '00000000-0000-4000-8000-0000000000a2',
  ace: '00000000-0000-4000-8000-0000000000b1', // strong record, bowling well tonight
  rookie: '00000000-0000-4000-8000-0000000000b2', // tiny sample
  steady: '00000000-0000-4000-8000-0000000000b3', // solid, fresh
};

const matchup = (balls: number, runs: number, dismissals = 0) => ({
  ballsFaced: balls, runs, dismissals, strikeRate: balls ? Math.round((runs * 10000) / balls) / 100 : null, dotBalls: 0, fours: 0, sixes: 0,
});

function bowler(name: string, o: { balls: number; runs: number; wickets: number; deathBalls: number; deathRuns: number; formBalls: number; formRuns: number; vsStriker: ReturnType<typeof matchup>; vsNon: ReturnType<typeof matchup> }) {
  const eco = (r: number, b: number) => (b ? Math.round((r * 600) / b) / 100 : null);
  return {
    role: 'bowling_option',
    name,
    firstMatchDate: '2020-01-01',
    lastMatchDate: '2024-05-01',
    bowling: {
      matches: 20, innings: 20, balls: o.balls, runsConceded: o.runs, wickets: o.wickets,
      economy: eco(o.runs, o.balls), average: o.wickets ? Math.round((o.runs * 100) / o.wickets) / 100 : null,
      strikeRate: o.wickets ? Math.round((o.balls * 100) / o.wickets) / 100 : null, dotBallPercentage: o.balls ? 40 : null,
    },
    deathOvers: { balls: o.deathBalls, runsConceded: o.deathRuns, wickets: 1, economy: eco(o.deathRuns, o.deathBalls), dotBallPercentage: null },
    recentForm: { matches: [{ date: '2024-05-01', opponent: 'X', competition: null, balls: o.formBalls, runsConceded: o.formRuns, wickets: 0 }], balls: o.formBalls, runsConceded: o.formRuns, wickets: 0, economy: eco(o.formRuns, o.formBalls) },
    vsBatters: { [ID.striker]: o.vsStriker, [ID.nonStriker]: o.vsNon },
  };
}

function challengeRow(overrides: Partial<ChallengeRow> = {}): ChallengeRow {
  return {
    id: '00000000-0000-4000-8000-0000000000c1',
    innings: 2,
    overNumber: 16,
    battingTeam: 'Sample XI',
    bowlingTeam: 'Fixture XI',
    score: 130,
    wickets: 4,
    target: 157,
    requiredRuns: 27,
    remainingBalls: 24,
    availablePlayers: {
      decisionType: 'bowler_selection',
      batting: {
        striker: { id: ID.striker, name: 'Strike Batter', runs: 40, balls: 30, fours: 3, sixes: 1 },
        nonStriker: { id: ID.nonStriker, name: 'Other Batter', runs: 12, balls: 10, fours: 1, sixes: 0 },
      },
      bowling: {
        candidates: [
          { id: ID.ace, name: 'Ace Bowler', overs: 3, balls: 18, runsConceded: 20, wickets: 2, oversRemaining: 1, bowledThisInnings: true },
          { id: ID.rookie, name: 'Rookie Bowler', overs: 2, balls: 12, runsConceded: 25, wickets: 0, oversRemaining: 2, bowledThisInnings: true },
          { id: ID.steady, name: 'Steady Bowler', overs: 0, balls: 0, runsConceded: 0, wickets: 0, oversRemaining: 4, bowledThisInnings: false },
        ],
        unavailable: [],
      },
      innings: { overs: [], firstInnings: null },
    },
    playerStatistics: {
      [ID.ace]: bowler('Ace Bowler', { balls: 600, runs: 650, wickets: 30, deathBalls: 200, deathRuns: 260, formBalls: 72, formRuns: 80, vsStriker: matchup(40, 38, 2), vsNon: matchup(0, 0) }),
      [ID.rookie]: bowler('Rookie Bowler', { balls: 60, runs: 90, wickets: 1, deathBalls: 6, deathRuns: 14, formBalls: 12, formRuns: 20, vsStriker: matchup(6, 12), vsNon: matchup(0, 0) }),
      [ID.steady]: bowler('Steady Bowler', { balls: 900, runs: 1100, wickets: 40, deathBalls: 150, deathRuns: 230, formBalls: 60, formRuns: 75, vsStriker: matchup(35, 50, 1), vsNon: matchup(12, 10, 1) }),
    },
    statisticsAsOf: '2024-05-31',
    competition: 'Fixture League',
    season: '2024',
    venue: 'Fixture Ground',
    city: 'Fixtureville',
    matchDate: '2024-06-01',
    teamA: 'Fixture XI',
    teamB: 'Sample XI',
    gender: 'male',
    dataset: 'ipl',
    ...overrides,
  };
}

const ALL_KEYS = (value: unknown, keys = new Set<string>()): Set<string> => {
  if (Array.isArray(value)) value.forEach((v) => ALL_KEYS(v, keys));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      keys.add(k);
      ALL_KEYS(v, keys);
    }
  }
  return keys;
};

const OUTCOME_WORDS = /\b(won|lost|win|defeat|result|went for|conceded in the over|turned out|proved|paid off|backfired|correct choice|right choice|wrong choice|better choice)\b/i;

describe('Captain vs You comparison (pure)', () => {
  const different = buildComparison(challengeRow(), ID.rookie, ID.ace);

  it('identifies both choices and the documented fact', () => {
    assert.equal(different.sameChoice, false);
    assert.equal(different.you.bowler.name, 'Rookie Bowler');
    assert.equal(different.captain.bowler.name, 'Ace Bowler');
    assert.equal(different.captain.documented, 'Ball-by-ball records show Ace Bowler bowled over 17 for Fixture XI.');
    assert.equal(different.optionsCount, 3);
    assert.equal(different.situation.overToBowl, 17);
    assert.equal(different.statisticsAsOf, '2024-05-31');
  });

  it('shows statistics for both selections, with ranks among all options', () => {
    const eco = different.metrics.find((m) => m.key === 'preMatchEconomy')!;
    assert.equal(eco.you, 9);
    assert.equal(eco.captain, 6.5);
    assert.equal(eco.captainRank, 1);
    assert.equal(eco.youRank, 3);
    assert.equal(eco.rankedOptions, 3);
    assert.equal(eco.edge, 'captain');
    assert.deepEqual(eco.smallSample, { you: true, captain: false });
    const overs = different.metrics.find((m) => m.key === 'oversRemaining')!;
    assert.equal(overs.direction, 'none');
    assert.equal(overs.edge, null, 'overs left is context, not better/worse');
    assert.equal(different.bowlers.you.vsBatters[0]!.batter, 'Strike Batter');
    assert.equal(different.bowlers.captain.thisInnings.economy, 6.67);
    assert.ok(different.bowlers.you.smallSamples.includes('Rookie Bowler: only 60 T20 balls before this match'));
  });

  it('states facts that come straight from the snapshot', () => {
    assert.equal(different.facts[0], 'You chose Rookie Bowler; the captain chose Ace Bowler for over 17.');
    assert.ok(different.facts.includes('Rookie Bowler had bowled 2 overs for 25 runs and 0 wickets, with 2 left.'));
    assert.ok(different.facts.includes('Similarity: both bowlers had already bowled in this innings.'));
    assert.ok(different.facts.some((f) => f.startsWith('T20 economy before this match: Ace Bowler 6.5 vs Rookie Bowler 9') && f.endsWith('(small sample).')));
    assert.ok(different.facts.includes('Similarity: the same figure for “Dot-ball percentage” (40%).'));
  });

  it('applies the same interpretation rules to both bowlers, each with its basis', () => {
    const captainPoints = different.interpretations.captain.map((p) => p.point);
    assert.ok(captainPoints.includes('Among the most economical options before this match.'));
    assert.ok(captainPoints.includes('A strong death-overs record for a death-overs decision.'));
    assert.ok(captainPoints.some((p) => p.startsWith('A good previous record against the striker')));
    assert.ok(captainPoints.includes('Already taking wickets in this innings.'));
    for (const p of [...different.interpretations.captain, ...different.interpretations.you]) assert.ok(p.basis.length > 0);

    // The same strong profile earns the same points when the USER picks it.
    const reversed = buildComparison(challengeRow(), ID.ace, ID.rookie);
    assert.deepEqual(reversed.interpretations.you, different.interpretations.captain);
    assert.deepEqual(reversed.interpretations.captain, different.interpretations.you);
  });

  it('never presents the historical choice as automatically better or uses the outcome', () => {
    assert.ok(different.notes.includes(COMPARISON_NOTES.notAutomaticallyBetter));
    assert.ok(different.notes.includes(COMPARISON_NOTES.noOutcome));
    assert.ok(different.notes.includes(COMPARISON_NOTES.interpretation));
    const keys = ALL_KEYS(different);
    for (const forbidden of ['actualOutcome', 'outcome', 'result', 'winner', 'deliveries', 'source', 'revealedAt', 'runsInOver']) {
      assert.ok(!keys.has(forbidden), forbidden);
    }
    const text = [...different.facts, ...different.interpretations.captain.flatMap((p) => [p.point, p.basis]), ...different.interpretations.you.flatMap((p) => [p.point, p.basis])];
    for (const line of text) assert.doesNotMatch(line, OUTCOME_WORDS, line);
  });

  it('handles the same choice without declaring it correct', () => {
    const same = buildComparison(challengeRow(), ID.ace, ID.ace);
    assert.equal(same.sameChoice, true);
    assert.equal(same.facts[0], 'You and the captain both chose Ace Bowler for over 17.');
    assert.ok(same.notes.includes(COMPARISON_NOTES.sameChoice));
    assert.ok(same.metrics.every((m) => m.edge === null));
    assert.deepEqual(same.interpretations.you, same.interpretations.captain);
  });

  it('flags a fresh bowler and falls back honestly when nothing stands out', () => {
    const fresh = buildComparison(challengeRow(), ID.steady, ID.ace);
    assert.ok(fresh.interpretations.you.some((p) => p.point === 'A fresh option who had not bowled yet in this innings.'));
    assert.ok(fresh.facts.includes('Steady Bowler had not bowled yet in this innings (4 overs available).'));
    const rookie = buildComparison(challengeRow(), ID.ace, ID.rookie);
    assert.ok(rookie.interpretations.captain.length > 0);
    assert.ok(
      rookie.interpretations.captain.every((p) => !/most economical|wicket-taking|death-overs record/.test(p.point)),
      'small samples never earn a statistical "case"',
    );
  });

  it('in the middle overs, can suggest keeping the best death bowler for later', () => {
    const middle = challengeRow({ innings: 1, overNumber: 11, target: null, requiredRuns: null, remainingBalls: 54, score: 80 });
    const c = buildComparison(middle, ID.ace, ID.steady);
    assert.ok(c.interpretations.captain.some((p) => p.point === 'Using Steady Bowler now keeps Ace Bowler available for the death overs.'));
  });

  it('refuses selections that are not options in the snapshot', () => {
    assert.throws(() => buildComparison(challengeRow(), ID.striker, ID.ace), ComparisonError);
    assert.throws(() => buildComparison(challengeRow(), ID.ace, ID.striker), ComparisonError);
    assert.throws(() => buildComparison(challengeRow({ availablePlayers: {} }), ID.ace, ID.ace), ComparisonError);
  });

  it('the comparison code never reads deliveries, outcomes or other match data', async () => {
    for (const file of ['../src/services/captain-mode/comparison.ts', '../src/services/captain-mode/comparison.service.ts']) {
      const source = await readFile(new URL(file, import.meta.url), 'utf8');
      assert.doesNotMatch(source, /\.query\s*\(/, `${file}: no SQL of its own`);
      assert.doesNotMatch(source, /\.actualOutcome\b|\.source\b|match-detail\.repository|historical-statistics\.repository|matches\.repository/, file);
    }
  });
});
