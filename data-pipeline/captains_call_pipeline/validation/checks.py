"""Post-import validation.

Three kinds of check:
1. Structural   - invariants the imported rows must satisfy.
2. Reconciliation - statistics totals must equal totals summed directly from
   the deliveries, and stored ratios must equal ratios recomputed from the
   stored counts.
3. Independent recompute - for a seeded random sample of matches and players,
   re-read the original JSON files, recompute with the in-memory accumulator
   (a separate implementation from the SQL engine) and compare.
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg

from ..cricsheet.parser import MatchFileError, parse_file, sha256_bytes
from ..statistics.accumulator import accumulate
from ..statistics.batting import BattingCounts, batting_metrics
from ..statistics.bowling import BowlingCounts, bowling_metrics
from ..statistics.engine import BOWLER_KINDS, NOT_OUT_KINDS

PASS, WARN, FAIL = "pass", "warn", "fail"


@dataclass(frozen=True)
class CheckResult:
    name: str
    status: str
    detail: str


def _scalar(conn: psycopg.Connection, sql: str, params: Any = None) -> Any:
    row = conn.execute(sql, params).fetchone()
    return row[0] if row else None


def structural_checks(conn: psycopg.Connection, fmt: str) -> list[CheckResult]:
    results: list[CheckResult] = []
    p = {"format": fmt}
    matches = _scalar(conn, "SELECT count(*) FROM matches WHERE format = %(format)s", p)
    deliveries = _scalar(conn, """SELECT count(*) FROM deliveries d JOIN matches m ON m.id = d.match_id
                                   WHERE m.format = %(format)s""", p)
    results.append(CheckResult("data present", PASS if matches and deliveries else FAIL,
                               f"{matches} matches, {deliveries} deliveries"))

    over20 = _scalar(conn, """SELECT count(*) FROM deliveries d JOIN matches m ON m.id = d.match_id
                               WHERE m.format = %(format)s AND NOT d.is_super_over AND d.over_number > 19""", p)
    results.append(CheckResult("no regular-innings over beyond the 20th", PASS if over20 == 0 else FAIL,
                               f"{over20} deliveries with over_number > 19"))

    no_squad = _scalar(conn, """
        SELECT count(*) FROM deliveries d JOIN matches m ON m.id = d.match_id
         WHERE m.format = %(format)s AND EXISTS (
           SELECT 1 FROM (VALUES (d.batter_id), (d.bowler_id), (d.non_striker_id)) v(pid)
            WHERE NOT EXISTS (SELECT 1 FROM match_players mp WHERE mp.match_id = d.match_id AND mp.player_id = v.pid))""", p)
    results.append(CheckResult("every delivery's players are in the match squads",
                               PASS if no_squad == 0 else WARN, f"{no_squad} deliveries reference a non-squad player"))

    first_wicket = _scalar(conn, """
        SELECT count(*) FROM deliveries d JOIN matches m ON m.id = d.match_id
         WHERE m.format = %(format)s AND d.is_wicket <> EXISTS (
           SELECT 1 FROM delivery_wickets w WHERE (w.match_id, w.innings, w.over_number, w.ball_number)
                                               = (d.match_id, d.innings, d.over_number, d.ball_number))""", p)
    results.append(CheckResult("deliveries.is_wicket agrees with delivery_wickets", PASS if first_wicket == 0 else FAIL,
                               f"{first_wicket} disagreements"))

    empty = _scalar(conn, """SELECT count(*) FROM matches m WHERE m.format = %(format)s
                              AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.match_id = m.id)""", p)
    empty_completed = _scalar(conn, """SELECT count(*) FROM matches m WHERE m.format = %(format)s
                              AND m.status = 'completed'
                              AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.match_id = m.id)""", p)
    results.append(CheckResult("completed matches have deliveries", PASS if empty_completed == 0 else WARN,
                               f"{empty} matches without deliveries ({empty_completed} marked completed)"))

    missing_provenance = _scalar(conn, """SELECT count(*) FROM matches WHERE format = %(format)s
                              AND data_source = 'cricsheet' AND (source_file_sha256 IS NULL OR source_dataset IS NULL)""", p)
    results.append(CheckResult("every Cricsheet match has provenance", PASS if missing_provenance == 0 else FAIL,
                               f"{missing_provenance} matches without source file hash/dataset"))
    return results


def reconciliation_checks(conn: psycopg.Connection, fmt: str) -> list[CheckResult]:
    p = {"format": fmt, "bowler_kinds": BOWLER_KINDS, "not_out_kinds": NOT_OUT_KINDS}
    base = """FROM deliveries d JOIN matches m ON m.id = d.match_id
              WHERE m.format = %(format)s AND NOT d.is_super_over"""
    wickets = """FROM delivery_wickets w JOIN deliveries d USING (match_id, innings, over_number, ball_number)
                 JOIN matches m ON m.id = d.match_id WHERE m.format = %(format)s AND NOT d.is_super_over"""
    expected = conn.execute(f"""
        SELECT coalesce(sum(batter_runs), 0), count(*) FILTER (WHERE wides = 0),
               count(*) FILTER (WHERE wides = 0 AND noballs = 0), coalesce(sum(batter_runs + wides + noballs), 0),
               count(*) {base}""", p).fetchone()
    exp_wickets = _scalar(conn, f"SELECT count(*) {wickets} AND w.kind = ANY(%(bowler_kinds)s)", p)
    exp_dismissals = _scalar(conn, f"SELECT count(*) {wickets} AND w.kind <> ALL(%(not_out_kinds)s)", p)
    stats = conn.execute("""
        SELECT coalesce(sum(runs), 0), coalesce(sum(balls_faced), 0), coalesce(sum(balls_bowled), 0),
               coalesce(sum(runs_conceded), 0), coalesce(sum(wickets), 0), coalesce(sum(dismissals), 0), count(*)
          FROM player_statistics WHERE format = %(format)s""", p).fetchone()
    mu = conn.execute("""
        SELECT coalesce(sum(runs), 0), coalesce(sum(balls_faced), 0), coalesce(sum(legal_balls), 0),
               coalesce(sum(runs_conceded), 0), coalesce(sum(dismissals), 0), coalesce(sum(deliveries), 0), count(*)
          FROM player_matchups WHERE format = %(format)s""", p).fetchone()
    assert expected and stats and mu

    pairs = [
        ("batting runs = sum of delivery batter runs", stats[0], expected[0]),
        ("balls faced = deliveries excluding wides", stats[1], expected[1]),
        ("balls bowled = legal deliveries", stats[2], expected[2]),
        ("runs conceded = batter runs + wides + no-balls", stats[3], expected[3]),
        ("bowler wickets = bowler-credited wicket entries", stats[4], exp_wickets),
        ("batting dismissals = wicket entries excluding retired hurt/not out", stats[5], exp_dismissals),
        ("matchup runs = sum of delivery batter runs", mu[0], expected[0]),
        ("matchup balls faced = deliveries excluding wides", mu[1], expected[1]),
        ("matchup legal balls = legal deliveries", mu[2], expected[2]),
        ("matchup runs conceded = runs charged to bowlers", mu[3], expected[3]),
        ("matchup deliveries = non-super-over deliveries", mu[5], expected[4]),
    ]
    results = [CheckResult(name, PASS if got == want else FAIL, f"statistics {got} vs deliveries {want}")
               for name, got, want in pairs]
    results.append(CheckResult("matchup dismissals <= bowler wickets", PASS if mu[4] <= exp_wickets else FAIL,
                               f"{mu[4]} matchup dismissals, {exp_wickets} bowler wickets"))
    results.append(_ratio_check(conn, fmt))
    return results


def _ratio_check(conn: psycopg.Connection, fmt: str) -> CheckResult:
    """Stored ratios must equal ratios recomputed from the stored counts."""
    mismatches = 0
    rows = 0
    for row in conn.execute("""
        SELECT runs, balls_faced, dismissals, fours, sixes, balls_bowled, runs_conceded, wickets, dot_balls,
               death_balls_bowled, death_runs_conceded, death_dot_balls,
               batting_average, strike_rate, boundary_percentage, bowling_average, economy, bowling_strike_rate,
               dot_ball_percentage, death_economy, death_dot_ball_percentage
          FROM player_statistics WHERE format = %s""", (fmt,)):
        rows += 1
        bm = batting_metrics(BattingCounts(runs=row[0], balls_faced=row[1], dismissals=row[2], fours=row[3], sixes=row[4]))
        wm = bowling_metrics(BowlingCounts(balls=row[5], runs_conceded=row[6], wickets=row[7], dot_balls=row[8],
                                           death_balls=row[9], death_runs_conceded=row[10], death_dot_balls=row[11]))
        expected = (bm.average, bm.strike_rate, bm.boundary_percentage, wm.average, wm.economy, wm.strike_rate,
                    wm.dot_ball_percentage, wm.death_economy, wm.death_dot_ball_percentage)
        stored = tuple(row[12:])  # psycopg returns NUMERIC as Decimal
        if stored != expected:
            mismatches += 1
    return CheckResult("stored ratios match ratios recomputed from counts (NULL when undefined)",
                       PASS if mismatches == 0 else FAIL, f"{mismatches} of {rows} player rows differ")


def _raw_path(cricsheet_dir: Path, dataset: str, external_id: str) -> Path:
    return cricsheet_dir / dataset / f"{external_id}.json"


def sample_match_checks(conn: psycopg.Connection, fmt: str, cricsheet_dir: Path,
                        sample: int, seed: int) -> list[CheckResult]:
    """Re-reads sampled raw files and compares per-innings totals with the database."""
    rows = conn.execute("""SELECT id::text, external_id, source_dataset, source_file_sha256 FROM matches
                            WHERE format = %s AND data_source = 'cricsheet' ORDER BY external_id""", (fmt,)).fetchall()
    chosen = random.Random(seed).sample(rows, min(sample, len(rows)))
    compared = skipped = 0
    problems: list[str] = []
    for match_id, external_id, dataset, sha in chosen:
        path = _raw_path(cricsheet_dir, dataset, external_id)
        if not path.is_file() or sha256_bytes(path.read_bytes()) != sha:
            skipped += 1
            continue
        match = parse_file(path)
        db = {row[0]: row[1:] for row in conn.execute("""
            SELECT d.innings, count(*), sum(d.total_runs), sum(d.extra_runs),
                   (SELECT count(*) FROM delivery_wickets w WHERE w.match_id = d.match_id AND w.innings = d.innings)
              FROM deliveries d WHERE d.match_id = %s GROUP BY d.match_id, d.innings""", (match_id,))}
        raw = {i.number: (len(i.deliveries), sum(d.total_runs for d in i.deliveries),
                          sum(d.extras for d in i.deliveries), sum(len(d.wickets) for d in i.deliveries))
               for i in match.innings if i.deliveries}
        if {k: tuple(v) for k, v in db.items()} != raw:
            problems.append(f"{dataset}/{external_id}.json")
        compared += 1
    status = FAIL if problems else (PASS if compared else WARN)
    detail = f"{compared} files compared, {skipped} skipped (raw file missing or changed since import)"
    if problems:
        detail += f"; mismatches: {', '.join(problems[:10])}"
    return [CheckResult("sampled raw files match imported deliveries per innings", status, detail)]


def sample_player_checks(conn: psycopg.Connection, fmt: str, cricsheet_dir: Path,
                         sample: int, seed: int) -> list[CheckResult]:
    """For sampled players, recompute career counts from their raw match files
    with the in-memory accumulator and compare with player_statistics."""
    candidates = conn.execute("""
        SELECT p.id::text, p.external_id, p.name FROM player_statistics s JOIN players p ON p.id = s.player_id
         WHERE s.format = %s AND p.external_id IS NOT NULL ORDER BY p.external_id""", (fmt,)).fetchall()
    chosen = random.Random(seed).sample(candidates, min(sample, len(candidates)))
    problems: list[str] = []
    compared = skipped = 0
    for player_id, registry_id, name in chosen:
        files = conn.execute("""
            SELECT DISTINCT m.external_id, m.source_dataset, m.source_file_sha256 FROM matches m
             WHERE m.format = %(format)s AND (
               EXISTS (SELECT 1 FROM match_players mp WHERE mp.match_id = m.id AND mp.player_id = %(pid)s)
               OR EXISTS (SELECT 1 FROM deliveries d WHERE d.match_id = m.id
                            AND %(pid)s IN (d.batter_id, d.bowler_id, d.non_striker_id)))""",
            {"format": fmt, "pid": player_id}).fetchall()
        matches = []
        for external_id, dataset, sha in files:
            path = _raw_path(cricsheet_dir, dataset, external_id)
            if not path.is_file() or sha256_bytes(path.read_bytes()) != sha:
                break
            try:
                matches.append(parse_file(path))
            except MatchFileError:
                break
        else:
            totals = accumulate(matches).players.get(registry_id)
            stored = conn.execute("""
                SELECT matches, innings, runs, balls_faced, dismissals, fours, sixes, bowling_innings,
                       balls_bowled, runs_conceded, wickets, dot_balls, death_balls_bowled, death_runs_conceded,
                       death_wickets, death_dot_balls
                  FROM player_statistics WHERE player_id = %s AND format = %s""", (player_id, fmt)).fetchone()
            if totals is None or stored is None:
                problems.append(name)
            else:
                b, w = totals.batting, totals.bowling
                expected = (len(totals.matches), b.innings, b.runs, b.balls_faced, b.dismissals, b.fours, b.sixes,
                            w.innings, w.balls, w.runs_conceded, w.wickets, w.dot_balls, w.death_balls,
                            w.death_runs_conceded, w.death_wickets, w.death_dot_balls)
                if tuple(stored) != expected:
                    problems.append(name)
            compared += 1
            continue
        skipped += 1
    status = FAIL if problems else (PASS if compared else WARN)
    detail = f"{compared} players recomputed from raw files, {skipped} skipped (raw files missing or changed)"
    if problems:
        detail += f"; mismatches: {', '.join(problems[:10])}"
    return [CheckResult("sampled players: SQL engine equals independent recompute from raw JSON", status, detail)]


def run_all(conn: psycopg.Connection, fmt: str, cricsheet_dir: Path,
            match_sample: int = 50, player_sample: int = 25, seed: int = 20221113) -> list[CheckResult]:
    results = structural_checks(conn, fmt)
    results += reconciliation_checks(conn, fmt)
    results += sample_match_checks(conn, fmt, cricsheet_dir, match_sample, seed)
    results += sample_player_checks(conn, fmt, cricsheet_dir, player_sample, seed)
    conn.rollback()
    return results
