import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_PRIOR_BALLS_FOR_NEW_BOWLER,
  type DeliveryRow,
  type ReconstructionInput,
  reconstructDecisionPoint,
} from '../src/services/captain-mode/match-state.js';
import { batterStatistics, bowlerStatistics, ratio } from '../src/services/captain-mode/statistics.js';
import { classifySituation } from '../src/services/captain-mode/challenges.service.js';
import { statisticsCutoffDate } from '../src/services/captain-mode/scenario-generator.js';
import { CHALLENGE_CATALOGUE, catalogueKey } from '../src/services/captain-mode/catalogue.js';
import { buildFixtureMatch, fixtureTeams } from './support/t20-fixture.js';

/**
 * Pure Captain Mode rules on a synthetic match (see support/t20-fixture.ts):
 * innings 1 = 120/0, innings 2 = 1 run a ball with one wicket on the last
 * ball of the 4th over; Fixture XI bowlers F7..F11 rotate over by over.
 */
const [FIXTURE, SAMPLE] = fixtureTeams();

function input(overrides: Partial<ReconstructionInput> = {}, mutate?: (d: DeliveryRow[]) => DeliveryRow[]): ReconstructionInput {
  const match = buildFixtureMatch(FIXTURE, SAMPLE);
  return {
    ...match,
    deliveries: mutate ? mutate(match.deliveries) : match.deliveries,
    innings: 2,
    overNumber: 16,
    priorLegalBalls: new Map(),
    ...overrides,
  };
}

function ok(result: ReturnType<typeof reconstructDecisionPoint>) {
  assert.ok(result.ok, `expected a valid scenario, got: ${result.ok ? '' : result.reasons.join('; ')}`);
  return result;
}

function rejected(result: ReturnType<typeof reconstructDecisionPoint>, pattern: RegExp) {
  assert.equal(result.ok, false, 'expected the scenario to be rejected');
  if (!result.ok) assert.ok(result.reasons.some((r) => pattern.test(r)), `reasons: ${result.reasons.join('; ')}`);
}

const setBowler = (innings: number, over: number, fromBall: number, bowlerId: string) => (rows: DeliveryRow[]) =>
  rows.map((d) => (d.innings === innings && d.overNumber === over && d.ballNumber >= fromBall ? { ...d, bowlerId } : d));

describe('match state reconstruction', () => {
  it('rebuilds score, wickets, target and balls before the over', () => {
    const { state } = ok(reconstructDecisionPoint(input()));
    assert.equal(state.innings, 2);
    assert.equal(state.battingTeam, 'Sample XI');
    assert.equal(state.bowlingTeam, 'Fixture XI');
    assert.equal(state.score, 95, '16 overs at a run a ball, minus the wicket ball');
    assert.equal(state.wickets, 1);
    assert.equal(state.legalBalls, 96);
    assert.equal(state.target, 121);
    assert.equal(state.requiredRuns, 26);
    assert.equal(state.remainingBalls, 24);
    assert.deepEqual(state.firstInnings, { battingTeam: 'Fixture XI', runs: 120, wickets: 0, legalBalls: 120 });
  });

  it('describes the batters at the crease, partnership and who is still to bat', () => {
    const { state } = ok(reconstructDecisionPoint(input()));
    const atCrease = [state.striker.id, state.nonStriker.id].toSorted();
    assert.deepEqual(atCrease, ['S2', 'S3'], 'S1 was bowled in the 4th over and replaced by S3');
    // Every ball they faced scored one run; the wicket ball was faced by S1.
    for (const batter of [state.striker, state.nonStriker]) {
      assert.equal(batter.runs, batter.balls);
      assert.ok(batter.balls > 0);
    }
    assert.ok(state.striker.balls + state.nonStriker.balls < 96);
    assert.deepEqual(state.partnership, { runs: 72, balls: 72 }, 'overs 5-16 since the wicket');
    assert.equal(state.yetToBat.length, 8);
    assert.ok(!state.yetToBat.some((p) => ['S1', 'S2', 'S3'].includes(p.id)));
  });

  it('summarises every completed over and nothing after the decision point', () => {
    const { state } = ok(reconstructDecisionPoint(input()));
    assert.equal(state.overs.length, 16);
    assert.deepEqual(state.overs[3], { over: 4, runs: 5, wickets: 1 });
    assert.deepEqual(state.overs.at(-1), { over: 16, runs: 6, wickets: 0 });
  });

  it('is unaffected by anything that happens from the decision over onwards', () => {
    const baseline = ok(reconstructDecisionPoint(input())).state;
    const changed = ok(
      reconstructDecisionPoint(
        input({}, (rows) =>
          rows.map((d) => (d.innings === 2 && d.overNumber >= 16 && d.ballNumber > 1 ? { ...d, batterRuns: 0, totalRuns: 0 } : d)),
        ),
      ),
    ).state;
    assert.deepEqual(changed, baseline);
  });

  it('records the actual bowler and over outcome separately from the state', () => {
    const result = ok(reconstructDecisionPoint(input()));
    assert.deepEqual(result.actual, {
      bowlerId: 'F8', bowlerName: 'Fixture XI Player 8', runsConceded: 6, totalRuns: 6, wickets: 0, legalBalls: 6, deliveries: 6,
    });
    assert.equal(JSON.stringify(result.state).includes('"actual'), false);
  });
});

describe('over and innings boundaries', () => {
  it('accepts the first over after the powerplay and rejects the powerplay', () => {
    ok(reconstructDecisionPoint(input({ overNumber: 6 })));
    rejected(reconstructDecisionPoint(input({ overNumber: 5 })), /between 7 and 20/);
  });

  it('rejects an over beyond the 20th and an innings other than 1 or 2', () => {
    rejected(reconstructDecisionPoint(input({ overNumber: 20 })), /between 7 and 20/);
    rejected(reconstructDecisionPoint(input({ innings: 3 })), /two regular innings/);
  });

  it('supports first-innings scenarios with no target', () => {
    const { state } = ok(reconstructDecisionPoint(input({ innings: 1, overNumber: 12 })));
    assert.equal(state.target, null);
    assert.equal(state.requiredRuns, null);
    assert.equal(state.firstInnings, null);
    assert.equal(state.score, 72);
  });

  it('rejects an over that does not have exactly six legal balls', () => {
    const result = reconstructDecisionPoint(
      input({}, (rows) => rows.map((d) => (d.innings === 2 && d.overNumber === 10 && d.ballNumber === 6 ? { ...d, wides: 1 } : d))),
    );
    rejected(result, /over 11 has 5 legal balls/);
  });

  it('rejects a possibly reduced match (first innings short of 20 overs, not all out)', () => {
    rejected(
      reconstructDecisionPoint(input({}, (rows) => rows.filter((d) => !(d.innings === 1 && d.overNumber === 19)))),
      /first innings/,
    );
  });

  it('rejects a chase that stopped early without a result (possible revised target)', () => {
    rejected(
      reconstructDecisionPoint(input({}, (rows) => rows.filter((d) => !(d.innings === 2 && d.overNumber >= 18)))),
      /revised target/,
    );
  });

  it('ignores super overs when reconstructing', () => {
    const extra = input().deliveries.filter((d) => d.innings === 2 && d.overNumber === 0).map((d) => ({ ...d, innings: 3, isSuperOver: true }));
    const { state } = ok(reconstructDecisionPoint(input({}, (rows) => [...rows, ...extra])));
    assert.equal(state.score, 95);
  });
});

describe('bowling options', () => {
  it('excludes a bowler who has bowled four overs', () => {
    const { state } = ok(reconstructDecisionPoint(input()));
    assert.deepEqual(state.candidates.map((c) => c.id), ['F8', 'F9', 'F10', 'F11']);
    assert.deepEqual(state.unavailable.map((u) => [u.id, u.reason, u.overs]), [['F7', 'quota_complete', 4]]);
    for (const c of state.candidates) assert.equal(c.oversRemaining, 4 - c.overs);
  });

  it('excludes the bowler of the previous over', () => {
    const { state } = ok(reconstructDecisionPoint(input({ overNumber: 15 })));
    assert.ok(!state.candidates.some((c) => c.id === 'F11'));
    assert.deepEqual(state.unavailable.find((u) => u.id === 'F11')?.reason, 'bowled_previous_over');
  });

  it('carries this innings figures, including wickets credited to the bowler', () => {
    const { state } = ok(reconstructDecisionPoint(input()));
    const f10 = state.candidates.find((c) => c.id === 'F10')!;
    assert.deepEqual(
      { overs: f10.overs, balls: f10.balls, runsConceded: f10.runsConceded, wickets: f10.wickets },
      { overs: 3, balls: 18, runsConceded: 17, wickets: 1 },
    );
  });

  it('treats a bowler replaced mid-over as unavailable and counts the part-over for both', () => {
    const { state } = ok(reconstructDecisionPoint(input({}, setBowler(2, 12, 4, 'F6'))));
    const f9 = state.unavailable.find((u) => u.id === 'F9');
    assert.equal(f9?.reason, 'left_mid_over');
    assert.equal(f9?.overs, 3);
    const f6 = state.candidates.find((c) => c.id === 'F6');
    assert.equal(f6?.overs, 1, 'a part-over counts as an over towards the limit');
    assert.equal(f6?.bowledThisInnings, true);
  });

  it('offers unused squad members only with enough prior T20 bowling', () => {
    const at19 = (prior: Map<string, number>) => reconstructDecisionPoint(input({ overNumber: 19, priorLegalBalls: prior }));
    rejected(at19(new Map()), /fewer than 3 eligible bowlers/);
    rejected(at19(new Map([['F5', MIN_PRIOR_BALLS_FOR_NEW_BOWLER - 1], ['F6', MIN_PRIOR_BALLS_FOR_NEW_BOWLER - 1]])), /fewer than 3/);
    const { state } = ok(at19(new Map([['F5', MIN_PRIOR_BALLS_FOR_NEW_BOWLER], ['F6', 500]])));
    // Bowlers already used come first, then the rest by name.
    assert.deepEqual(state.candidates.map((c) => c.id), ['F11', 'F5', 'F6']);
    assert.equal(state.candidates.find((c) => c.id === 'F5')?.bowledThisInnings, false);
  });

  it('rejects an over bowled by more than one bowler (actual choice ambiguous)', () => {
    rejected(reconstructDecisionPoint(input({}, setBowler(2, 16, 4, 'F9'))), /more than one bowler/);
  });

  it('rejects a scenario whose actual bowler would not be an eligible option', () => {
    const withF1 = (prior: Map<string, number>) => reconstructDecisionPoint(input({ priorLegalBalls: prior }, setBowler(2, 16, 1, 'F1')));
    rejected(withF1(new Map()), /not among the eligible options/);
    ok(withF1(new Map([['F1', 200]])));
  });

  it('rejects a bowler or batter who is not in the match squads', () => {
    rejected(reconstructDecisionPoint(input({}, setBowler(2, 9, 1, 'X99'))), /not in the bowling squad/);
  });

  it('rejects a state where a batter at the crease was already out', () => {
    const base = input();
    const firstBall = base.deliveries.find((d) => d.innings === 2 && d.overNumber === 16 && d.ballNumber === 1)!;
    const wickets = [...base.wickets, { innings: 2, overNumber: 10, ballNumber: 3, playerOutId: firstBall.batterId, kind: 'run out' }];
    rejected(reconstructDecisionPoint({ ...base, wickets }), /already been dismissed/);
  });
});

describe('snapshot statistics', () => {
  it('rounds ratios half up to 2 dp and returns null for a zero denominator', () => {
    assert.equal(ratio(1, 8), 0.13);
    assert.equal(ratio(10, 3, 6), 20);
    assert.equal(ratio(7, 6, 6), 7);
    assert.equal(ratio(5, 0, 6), null);
  });

  it('gives a player with no prior record zero counts and N/A ratios, never invented values', () => {
    const bowler = bowlerStatistics('New Bowler', undefined, [], [], ['B1']);
    assert.equal(bowler.bowling.balls, 0);
    assert.equal(bowler.bowling.economy, null);
    assert.equal(bowler.bowling.average, null);
    assert.equal(bowler.bowling.strikeRate, null);
    assert.equal(bowler.deathOvers.economy, null);
    assert.equal(bowler.recentForm.economy, null);
    assert.deepEqual(bowler.vsBatters.B1, { ballsFaced: 0, runs: 0, dismissals: 0, strikeRate: null, dotBalls: 0, fours: 0, sixes: 0 });
    const batter = batterStatistics('New Batter', undefined);
    assert.equal(batter.batting.average, null);
    assert.equal(batter.batting.strikeRate, null);
  });

  it('computes economy, average and strike rate from counts', () => {
    const stats = bowlerStatistics(
      'Bowler',
      {
        playerId: 'B', matches: 10, innings: 10, balls: 230, runsConceded: 290, wickets: 12, dotBalls: 92,
        deathBalls: 60, deathRunsConceded: 85, deathWickets: 4, deathDotBalls: 20, firstMatchDate: '2020-01-01', lastMatchDate: '2021-01-01',
      },
      [{ playerId: 'B', matchDate: '2021-01-01', opponent: 'X', competition: null, balls: 24, runsConceded: 30, wickets: 2 }],
      [],
      [],
    );
    assert.equal(stats.bowling.economy, 7.57);
    assert.equal(stats.bowling.average, 24.17);
    assert.equal(stats.bowling.strikeRate, 19.17);
    assert.equal(stats.bowling.dotBallPercentage, 40);
    assert.equal(stats.deathOvers.economy, 8.5);
    assert.equal(stats.recentForm.economy, 7.5);
  });

  it('cuts statistics off the day before the match', () => {
    assert.equal(statisticsCutoffDate('2024-06-01'), '2024-05-31');
    assert.equal(statisticsCutoffDate('2024-03-01'), '2024-02-29');
    assert.equal(statisticsCutoffDate('2025-01-01'), '2024-12-31');
  });
});

describe('situation classification', () => {
  const base = { innings: 2, battingTeam: 'A', bowlingTeam: 'B', score: 100, target: 150 };

  it('labels a tight late chase as high pressure', () => {
    const s = classifySituation({ ...base, overNumber: 16, wickets: 4, requiredRuns: 30, remainingBalls: 24 });
    assert.equal(s.phase, 'death');
    assert.equal(s.pressure.level, 'high');
    assert.equal(s.requiredRunRate, 7.5);
    assert.equal(s.overToBowl, 17);
    assert.match(s.summary, /A need 30 from 24 balls with 6 wickets in hand/);
  });

  it('labels other chases medium, and first innings by phase', () => {
    assert.equal(classifySituation({ ...base, overNumber: 12, wickets: 1, requiredRuns: 67, remainingBalls: 48 }).pressure.level, 'medium');
    assert.equal(classifySituation({ ...base, overNumber: 18, wickets: 9, requiredRuns: 20, remainingBalls: 12 }).pressure.level, 'medium');
    const first = { ...base, innings: 1, target: null, requiredRuns: null, wickets: 2 };
    assert.equal(classifySituation({ ...first, overNumber: 16, remainingBalls: 24 }).pressure.level, 'medium');
    const middle = classifySituation({ ...first, overNumber: 12, remainingBalls: 48 });
    assert.equal(middle.pressure.level, 'low');
    assert.equal(middle.phase, 'middle');
    assert.equal(middle.currentRunRate, 8.33);
  });
});

describe('challenge catalogue', () => {
  it('is a fixed, duplicate-free list of 5-10 decision points', () => {
    assert.ok(CHALLENGE_CATALOGUE.length >= 5 && CHALLENGE_CATALOGUE.length <= 10);
    const keys = CHALLENGE_CATALOGUE.map(catalogueKey);
    assert.equal(new Set(keys).size, keys.length);
    for (const entry of CHALLENGE_CATALOGUE) assert.ok(entry.over >= 7 && entry.over <= 20);
  });
});
