"""Recomputes player_statistics and player_matchups from the imported deliveries.

Raw counts are aggregated in SQL; every ratio is derived in Python from those
counts using statistics/rules.py, so the formulas live in one place. Both
tables are replaced for the format inside ONE transaction: readers see either
the old or the new statistics, never a mix.

Excluded everywhere: super-over deliveries. Statistics cover only the matches
present in the database (see docs/data-pipeline.md for dataset coverage).
"""

from __future__ import annotations

import json
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import psycopg

from ..database.repository import EXTERNAL_ID_ORDER
from . import rules
from .batting import BattingCounts, batting_metrics
from .bowling import BowlingCounts, bowling_metrics
from .matchups import MatchupCounts, matchup_metrics
from .recent_form import WINDOWS, MatchLine, build_recent_form

BOWLER_KINDS = sorted(rules.BOWLER_WICKET_KINDS)
NOT_OUT_KINDS = sorted(rules.NOT_OUT_KINDS)
DEATH_FIRST, DEATH_LAST = rules.DEATH_OVERS.start, rules.DEATH_OVERS.stop - 1

# Non-super-over deliveries of the requested format.
_DELIVERIES = """
  SELECT d.* FROM deliveries d JOIN matches m ON m.id = d.match_id
   WHERE m.format = %(format)s AND NOT d.is_super_over
"""
# Their wickets, with the delivery's bowler, batter and over.
_WICKETS = f"""
  SELECT w.match_id, w.innings, w.player_out_id, w.kind, d.bowler_id, d.batter_id, d.over_number
    FROM delivery_wickets w
    JOIN ({_DELIVERIES}) d USING (match_id, innings, over_number, ball_number)
"""


@dataclass
class PlayerCounts:
    matches: int = 0
    first_match_date: date | None = None
    last_match_date: date | None = None
    batting: BattingCounts = field(default_factory=BattingCounts)
    bowling: BowlingCounts = field(default_factory=BowlingCounts)
    recent: list[MatchLine] = field(default_factory=list)


@dataclass(frozen=True)
class EngineResult:
    format: str
    player_rows: int
    matchup_rows: int
    players_with_death_bowling: int


def _params(fmt: str) -> dict[str, Any]:
    return {"format": fmt, "bowler_kinds": BOWLER_KINDS, "not_out_kinds": NOT_OUT_KINDS,
            "death_first": DEATH_FIRST, "death_last": DEATH_LAST, "recent": max(WINDOWS)}


def collect_player_counts(conn: psycopg.Connection, fmt: str) -> dict[str, PlayerCounts]:
    p = _params(fmt)
    players: dict[str, PlayerCounts] = defaultdict(PlayerCounts)

    for pid, matches, first, last in conn.execute("""
        SELECT mp.player_id::text, count(*), min(m.match_date), max(m.match_date)
          FROM match_players mp JOIN matches m ON m.id = mp.match_id
         WHERE m.format = %(format)s GROUP BY mp.player_id""", p):
        c = players[pid]
        c.matches, c.first_match_date, c.last_match_date = matches, first, last

    for pid, runs, balls, fours, sixes in conn.execute(f"""
        SELECT batter_id::text, sum(batter_runs), count(*) FILTER (WHERE wides = 0),
               count(*) FILTER (WHERE batter_runs = 4 AND NOT non_boundary),
               count(*) FILTER (WHERE batter_runs = 6 AND NOT non_boundary)
          FROM ({_DELIVERIES}) d GROUP BY batter_id""", p):
        b = players[pid].batting
        b.runs, b.balls_faced, b.fours, b.sixes = runs, balls, fours, sixes

    for pid, innings in conn.execute(f"""
        SELECT player_id::text, count(*) FROM (
          SELECT match_id, innings, batter_id AS player_id FROM ({_DELIVERIES}) d
          UNION SELECT match_id, innings, non_striker_id FROM ({_DELIVERIES}) d
          UNION SELECT match_id, innings, player_out_id FROM ({_WICKETS}) w
        ) appearances GROUP BY player_id""", p):
        players[pid].batting.innings = innings

    for pid, dismissals in conn.execute(f"""
        SELECT player_out_id::text, count(*) FROM ({_WICKETS}) w
         WHERE kind <> ALL(%(not_out_kinds)s) GROUP BY player_out_id""", p):
        players[pid].batting.dismissals = dismissals

    for row in conn.execute(f"""
        SELECT bowler_id::text,
               count(DISTINCT (match_id, innings)),
               count(*) FILTER (WHERE wides = 0 AND noballs = 0),
               sum(batter_runs + wides + noballs),
               count(*) FILTER (WHERE wides = 0 AND noballs = 0 AND batter_runs = 0),
               count(*) FILTER (WHERE wides = 0 AND noballs = 0 AND death),
               coalesce(sum(batter_runs + wides + noballs) FILTER (WHERE death), 0),
               count(*) FILTER (WHERE wides = 0 AND noballs = 0 AND batter_runs = 0 AND death)
          FROM (SELECT d.*, over_number BETWEEN %(death_first)s AND %(death_last)s AS death
                  FROM ({_DELIVERIES}) d) d
         GROUP BY bowler_id""", p):
        b = players[row[0]].bowling
        (b.innings, b.balls, b.runs_conceded, b.dot_balls,
         b.death_balls, b.death_runs_conceded, b.death_dot_balls) = row[1:]

    for pid, wickets, death_wickets in conn.execute(f"""
        SELECT bowler_id::text, count(*),
               count(*) FILTER (WHERE over_number BETWEEN %(death_first)s AND %(death_last)s)
          FROM ({_WICKETS}) w WHERE kind = ANY(%(bowler_kinds)s) GROUP BY bowler_id""", p):
        b = players[pid].bowling
        b.wickets, b.death_wickets = wickets, death_wickets

    for line_row in conn.execute(_RECENT_SQL, p):
        pid, *values = line_row
        players[pid].recent.append(_match_line(values))

    return dict(players)


# Each player's last N matches (by match date, then Cricsheet id) with their
# per-match batting and bowling figures. NULL batting/bowling = did not bat/bowl.
_RECENT_SQL = f"""
WITH recent AS (
  SELECT * FROM (
    SELECT mp.player_id, mp.match_id, mp.team, m.external_id, m.match_date, m.competition,
           CASE WHEN mp.team = m.team_a THEN m.team_b ELSE m.team_a END AS opponent,
           row_number() OVER (PARTITION BY mp.player_id ORDER BY m.match_date DESC, {EXTERNAL_ID_ORDER}) AS rn
      FROM match_players mp JOIN matches m ON m.id = mp.match_id
     WHERE m.format = %(format)s
  ) ranked WHERE rn <= %(recent)s
),
d AS (SELECT d.* FROM ({_DELIVERIES}) d WHERE d.match_id IN (SELECT match_id FROM recent)),
w AS (SELECT w.* FROM ({_WICKETS}) w WHERE w.match_id IN (SELECT match_id FROM recent)),
appeared AS (
  SELECT match_id, batter_id AS player_id FROM d
  UNION SELECT match_id, non_striker_id FROM d
  UNION SELECT match_id, player_out_id FROM w
),
bat AS (
  SELECT match_id, batter_id AS player_id, sum(batter_runs) AS runs,
         count(*) FILTER (WHERE wides = 0) AS balls,
         count(*) FILTER (WHERE batter_runs = 4 AND NOT non_boundary) AS fours,
         count(*) FILTER (WHERE batter_runs = 6 AND NOT non_boundary) AS sixes
    FROM d GROUP BY match_id, batter_id
),
outs AS (
  SELECT match_id, player_out_id AS player_id, count(*) AS n
    FROM w WHERE kind <> ALL(%(not_out_kinds)s) GROUP BY match_id, player_out_id
),
bowl AS (
  SELECT match_id, bowler_id AS player_id,
         count(*) FILTER (WHERE wides = 0 AND noballs = 0) AS balls,
         sum(batter_runs + wides + noballs) AS runs
    FROM d GROUP BY match_id, bowler_id
),
bwk AS (
  SELECT match_id, bowler_id AS player_id, count(*) AS n
    FROM w WHERE kind = ANY(%(bowler_kinds)s) GROUP BY match_id, bowler_id
)
SELECT r.player_id::text, r.match_id::text, r.external_id, r.match_date, r.team, r.opponent, r.competition,
       (a.player_id IS NOT NULL), coalesce(bat.runs, 0), coalesce(bat.balls, 0), (coalesce(outs.n, 0) > 0),
       coalesce(bat.fours, 0), coalesce(bat.sixes, 0),
       (bowl.player_id IS NOT NULL), coalesce(bowl.balls, 0), coalesce(bowl.runs, 0), coalesce(bwk.n, 0)
  FROM recent r
  LEFT JOIN appeared a ON a.match_id = r.match_id AND a.player_id = r.player_id
  LEFT JOIN bat  ON bat.match_id  = r.match_id AND bat.player_id  = r.player_id
  LEFT JOIN outs ON outs.match_id = r.match_id AND outs.player_id = r.player_id
  LEFT JOIN bowl ON bowl.match_id = r.match_id AND bowl.player_id = r.player_id
  LEFT JOIN bwk  ON bwk.match_id  = r.match_id AND bwk.player_id  = r.player_id
"""


def _match_line(v: list[Any]) -> MatchLine:
    return MatchLine(
        match_id=v[0], external_id=v[1], match_date=v[2], team=v[3], opponent=v[4], competition=v[5],
        batted=v[6], runs=v[7], balls_faced=v[8], dismissed=v[9], fours=v[10], sixes=v[11],
        bowled=v[12], balls_bowled=v[13], runs_conceded=v[14], wickets=v[15],
    )


def collect_matchups(conn: psycopg.Connection, fmt: str) -> dict[tuple[str, str], MatchupCounts]:
    p = _params(fmt)
    matchups: dict[tuple[str, str], MatchupCounts] = {}
    for row in conn.execute(f"""
        SELECT batter_id::text, bowler_id::text, count(*),
               count(*) FILTER (WHERE wides = 0),
               count(*) FILTER (WHERE wides = 0 AND noballs = 0),
               sum(batter_runs), sum(batter_runs + wides + noballs),
               count(*) FILTER (WHERE wides = 0 AND noballs = 0 AND batter_runs = 0),
               count(*) FILTER (WHERE batter_runs = 4 AND NOT non_boundary),
               count(*) FILTER (WHERE batter_runs = 6 AND NOT non_boundary)
          FROM ({_DELIVERIES}) d GROUP BY batter_id, bowler_id""", p):
        matchups[(row[0], row[1])] = MatchupCounts(
            deliveries=row[2], balls_faced=row[3], legal_balls=row[4], runs=row[5],
            runs_conceded=row[6], dot_balls=row[7], fours=row[8], sixes=row[9],
        )
    for batter, bowler, n in conn.execute(f"""
        SELECT batter_id::text, bowler_id::text, count(*) FROM ({_WICKETS}) w
         WHERE kind = ANY(%(bowler_kinds)s) AND player_out_id = batter_id
         GROUP BY batter_id, bowler_id""", p):
        matchups[(batter, bowler)].dismissals = n
    return matchups


STAT_COLUMNS = (
    "player_id", "format", "matches", "innings", "runs", "balls_faced", "dismissals", "fours", "sixes",
    "wickets", "balls_bowled", "runs_conceded", "batting_average", "strike_rate", "bowling_average",
    "economy", "dot_ball_percentage", "bowling_innings", "dot_balls", "bowling_strike_rate",
    "boundary_percentage", "death_balls_bowled", "death_runs_conceded", "death_wickets", "death_dot_balls",
    "death_economy", "death_dot_ball_percentage", "recent_form", "first_match_date", "last_match_date",
)
MATCHUP_COLUMNS = (
    "batter_id", "bowler_id", "format", "deliveries", "balls_faced", "legal_balls", "runs", "runs_conceded",
    "dismissals", "dot_balls", "fours", "sixes", "strike_rate", "economy",
)


def statistics_row(player_id: str, fmt: str, c: PlayerCounts) -> tuple[Any, ...]:
    bat, bowl = c.batting, c.bowling
    bm, wm = batting_metrics(bat), bowling_metrics(bowl)
    form = json.dumps(build_recent_form(c.recent)) if c.recent else None
    return (
        player_id, fmt, c.matches, bat.innings, bat.runs, bat.balls_faced, bat.dismissals, bat.fours, bat.sixes,
        bowl.wickets, bowl.balls, bowl.runs_conceded, bm.average, bm.strike_rate, wm.average,
        wm.economy, wm.dot_ball_percentage, bowl.innings, bowl.dot_balls, wm.strike_rate,
        bm.boundary_percentage, bowl.death_balls, bowl.death_runs_conceded, bowl.death_wickets,
        bowl.death_dot_balls, wm.death_economy, wm.death_dot_ball_percentage, form,
        c.first_match_date, c.last_match_date,
    )


def recompute(conn: psycopg.Connection, fmt: str = "t20") -> EngineResult:
    """Replaces all player_statistics and player_matchups rows for `fmt`."""
    with conn.transaction():
        players = collect_player_counts(conn, fmt)
        matchups = collect_matchups(conn, fmt)
        conn.execute("DELETE FROM player_statistics WHERE format = %s", (fmt,))
        conn.execute("DELETE FROM player_matchups WHERE format = %s", (fmt,))
        with conn.cursor() as cur:
            with cur.copy(f"COPY player_statistics ({', '.join(STAT_COLUMNS)}) FROM STDIN") as copy:
                for player_id, counts in players.items():
                    copy.write_row(statistics_row(player_id, fmt, counts))
            with cur.copy(f"COPY player_matchups ({', '.join(MATCHUP_COLUMNS)}) FROM STDIN") as copy:
                for (batter, bowler), m in matchups.items():
                    mm = matchup_metrics(m)
                    copy.write_row((batter, bowler, fmt, m.deliveries, m.balls_faced, m.legal_balls, m.runs,
                                    m.runs_conceded, m.dismissals, m.dot_balls, m.fours, m.sixes,
                                    mm.strike_rate, mm.economy))
    return EngineResult(
        format=fmt,
        player_rows=len(players),
        matchup_rows=len(matchups),
        players_with_death_bowling=sum(1 for c in players.values() if c.bowling.death_balls > 0),
    )
