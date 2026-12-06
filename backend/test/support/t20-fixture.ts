import type { DeliveryRow, SquadMember, WicketRow } from '../../src/services/captain-mode/match-state.js';

/**
 * Builds a synthetic, fully known 20-over match for Captain Mode tests.
 * Clearly fictional: two teams of 11 placeholder players.
 *
 *  - Every legal ball scores exactly 1 run, so innings 1 totals 120 (target 121).
 *  - Innings 2 has one wicket (bowled) on the last ball of over 4 (0-based 3),
 *    so it ends on 119/1 after 20 overs: a complete, unrevised chase.
 *  - Bowlers rotate through the last five players of the fielding side:
 *    over o is bowled by player index 6 + (o % 5), i.e. four overs each and
 *    never two in a row.
 */
export interface FixtureTeam {
  name: string;
  /** 11 player ids, in batting order. */
  players: string[];
}

export interface FixtureMatch {
  deliveries: DeliveryRow[];
  wickets: WicketRow[];
  squads: SquadMember[];
}

export const WICKET_POSITION = { innings: 2, overNumber: 3, ballNumber: 6 } as const;

export function rotationBowler(team: FixtureTeam, over: number): string {
  return team.players[6 + (over % 5)]!;
}

function buildInnings(innings: number, batting: FixtureTeam, bowling: FixtureTeam, deliveries: DeliveryRow[], wickets: WicketRow[]) {
  let striker = batting.players[0]!;
  let nonStriker = batting.players[1]!;
  let nextBatter = 2;
  for (let over = 0; over < 20; over++) {
    for (let ball = 1; ball <= 6; ball++) {
      const isWicket = innings === WICKET_POSITION.innings && over === WICKET_POSITION.overNumber
        && ball === WICKET_POSITION.ballNumber;
      deliveries.push({
        innings,
        overNumber: over,
        ballNumber: ball,
        battingTeam: batting.name,
        bowlingTeam: bowling.name,
        batterId: striker,
        nonStrikerId: nonStriker,
        bowlerId: rotationBowler(bowling, over),
        batterRuns: isWicket ? 0 : 1,
        totalRuns: isWicket ? 0 : 1,
        wides: 0,
        noballs: 0,
        nonBoundary: false,
        isSuperOver: false,
      });
      if (isWicket) {
        wickets.push({ innings, overNumber: over, ballNumber: ball, playerOutId: striker, kind: 'bowled' });
        striker = batting.players[nextBatter++]!;
      } else {
        [striker, nonStriker] = [nonStriker, striker];
      }
    }
    [striker, nonStriker] = [nonStriker, striker];
  }
}

export function buildFixtureMatch(teamA: FixtureTeam, teamB: FixtureTeam): FixtureMatch {
  const deliveries: DeliveryRow[] = [];
  const wickets: WicketRow[] = [];
  buildInnings(1, teamA, teamB, deliveries, wickets);
  buildInnings(2, teamB, teamA, deliveries, wickets);
  const squads: SquadMember[] = [
    ...teamA.players.map((id, i) => ({ team: teamA.name, playerId: id, name: `${teamA.name} Player ${i + 1}` })),
    ...teamB.players.map((id, i) => ({ team: teamB.name, playerId: id, name: `${teamB.name} Player ${i + 1}` })),
  ];
  return { deliveries, wickets, squads };
}

export function fixtureTeams(): [FixtureTeam, FixtureTeam] {
  return [
    { name: 'Fixture XI', players: Array.from({ length: 11 }, (_, i) => `F${i + 1}`) },
    { name: 'Sample XI', players: Array.from({ length: 11 }, (_, i) => `S${i + 1}`) },
  ];
}
