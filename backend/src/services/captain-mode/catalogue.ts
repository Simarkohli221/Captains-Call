/**
 * The Captain Mode challenge catalogue: a small, fixed list of historical
 * decision points. The list is the source of truth, so the challenge set is
 * deterministic and reproducible: the generator never picks scenarios at
 * random, and every entry must pass the validation in match-state.ts or it is
 * rejected (and reported) instead of stored.
 *
 * Entries were chosen for pressure (late chases, death overs and middle
 * overs in finals) using only the match and over, never the bowler who
 * actually bowled. `over` is 1-based, as on a scorecard: the decision is made
 * immediately before that over.
 *
 * Matches from IPL 2023 onwards are avoided on purpose: Impact Player
 * substitutions are not stored, so the bowling squad at a given moment cannot
 * be verified.
 */
export interface CatalogueEntry {
  /** Cricsheet match id (matches.external_id with data_source 'cricsheet'). */
  externalId: string;
  innings: 1 | 2;
  over: number;
}

export const CHALLENGE_CATALOGUE: readonly CatalogueEntry[] = [
  { externalId: '951373', innings: 2, over: 20 }, // World T20 2016 final, last over of the chase
  { externalId: '1181768', innings: 2, over: 20 }, // IPL 2019 final, last over of the chase
  { externalId: '1298179', innings: 2, over: 17 }, // Men's T20 World Cup 2022 final, death-over chase
  { externalId: '1415755', innings: 2, over: 16 }, // Men's T20 World Cup 2024 final, start of the death overs
  { externalId: '1338062', innings: 2, over: 17 }, // Women's T20 World Cup 2023 final, death-over chase
  { externalId: '1273756', innings: 1, over: 16 }, // Men's T20 World Cup 2021 final, first innings at the death
  { externalId: '1273756', innings: 2, over: 13 }, // Men's T20 World Cup 2021 final, middle-overs chase
  { externalId: '1312200', innings: 1, over: 13 }, // IPL 2022 final, middle overs of the first innings
  { externalId: '1415755', innings: 1, over: 13 }, // Men's T20 World Cup 2024 final, middle overs of the first innings
];

export function catalogueKey(entry: CatalogueEntry): string {
  return `cricsheet:${entry.externalId}:${entry.innings}:${entry.over}`;
}
