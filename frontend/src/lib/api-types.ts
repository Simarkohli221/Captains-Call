/**
 * Response shapes of the read-only data APIs. They mirror
 * backend/src/db/repositories/*.ts and docs/conventions.md:
 *   one resource -> { data }, lists -> { data, pagination }.
 * Ratios are null when undefined (e.g. the average of a batter never dismissed).
 */

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface DataResponse<T> {
  data: T;
}

export interface PageResponse<T> {
  data: T[];
  pagination: Pagination;
}

export interface PlayerRef {
  id: string;
  name: string;
}

// ── Overview ────────────────────────────────────────────────────────────────

export interface Overview {
  matches: number;
  players: number;
  deliveries: number;
  matchups: number;
  playersWithStatistics: number;
  firstMatchDate: string | null;
  lastMatchDate: string | null;
  datasets: Array<{ dataset: string | null; gender: string | null; teamType: string | null; matches: number }>;
  statisticsUpdatedAt: string | null;
}

// ── Matches ─────────────────────────────────────────────────────────────────

export interface MatchSummary {
  id: string;
  date: string;
  format: string;
  competition: string | null;
  season: string | null;
  venue: string | null;
  city: string | null;
  teamA: string;
  teamB: string;
  status: string;
  gender: string | null;
  teamType: string | null;
  source: { provider: string; dataset: string | null; matchId: string };
}

export interface FilterOption {
  value: string;
  matches: number;
}

export interface MatchFilterOptions {
  formats: FilterOption[];
  competitions: FilterOption[];
  teams: FilterOption[];
  dateRange: { from: string | null; to: string | null };
}

export interface PhaseSummary {
  phase: 'powerplay' | 'middle' | 'death';
  overs: string;
  runs: number;
  wickets: number;
  legalBalls: number;
}

export interface InningsSummary {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  isSuperOver: boolean;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: { total: number; wides: number; noballs: number; byes: number; legbyes: number; penalty: number };
  fours: number;
  sixes: number;
  dotBalls: number;
  phases: PhaseSummary[];
}

export interface BattingEntry {
  player: PlayerRef;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number | null;
  dismissal: { kind: string; bowler: PlayerRef | null } | null;
  notOutNote: string | null;
}

export interface BowlingEntry {
  player: PlayerRef;
  legalBalls: number;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number | null;
  dotBalls: number;
  wides: number;
  noballs: number;
}

export interface InningsScorecard {
  innings: number;
  batting: BattingEntry[];
  didNotBat: PlayerRef[];
  bowling: BowlingEntry[];
}

export interface MatchDetail {
  match: MatchSummary;
  squads: Array<{ team: string; players: Array<PlayerRef & { nameInMatch: string }> }>;
  innings: InningsSummary[];
  scorecards: InningsScorecard[];
}

// ── Players ─────────────────────────────────────────────────────────────────

export interface PlayerSummary {
  id: string;
  name: string;
  country: string | null;
  cricsheetId: string | null;
  matches: number | null;
  runs: number | null;
  wickets: number | null;
  firstMatchDate: string | null;
  lastMatchDate: string | null;
}

export interface PlayerDetail extends PlayerSummary {
  playingRole: string | null;
  battingStyle: string | null;
  bowlingStyle: string | null;
}

export interface FormSummary {
  matches: number;
  batting_innings: number;
  runs: number | null;
  balls_faced: number | null;
  dismissals: number | null;
  batting_average: number | null;
  strike_rate: number | null;
  bowling_innings: number;
  balls_bowled: number | null;
  runs_conceded: number | null;
  wickets: number | null;
  economy: number | null;
}

export interface FormMatch {
  match_id: string;
  date: string;
  team: string;
  opponent: string;
  competition: string | null;
  batting: { runs: number; balls_faced: number; dismissed: boolean; fours: number; sixes: number } | null;
  bowling: { balls: number; runs_conceded: number; wickets: number } | null;
}

export interface RecentForm {
  last_5: FormSummary;
  last_10: FormSummary;
  matches: FormMatch[];
}

export interface PlayerStatistics {
  player: { id: string; name: string; country: string | null };
  format: string;
  matches: number;
  firstMatchDate: string | null;
  lastMatchDate: string | null;
  batting: {
    innings: number;
    runs: number;
    ballsFaced: number;
    dismissals: number;
    average: number | null;
    strikeRate: number | null;
    fours: number;
    sixes: number;
    boundaryPercentage: number | null;
  };
  bowling: {
    innings: number;
    balls: number;
    wickets: number;
    runsConceded: number;
    average: number | null;
    economy: number | null;
    strikeRate: number | null;
    dotBalls: number;
    dotBallPercentage: number | null;
  };
  deathOvers: {
    balls: number;
    runsConceded: number;
    wickets: number;
    dotBalls: number;
    economy: number | null;
    dotBallPercentage: number | null;
  };
  recentForm: RecentForm | null;
  updatedAt: string;
}

export interface Matchup {
  batter: PlayerRef;
  bowler: PlayerRef;
  deliveries: number;
  ballsFaced: number;
  legalBalls: number;
  runs: number;
  runsConceded: number;
  dismissals: number;
  dotBalls: number;
  fours: number;
  sixes: number;
  strikeRate: number | null;
  economy: number | null;
}
