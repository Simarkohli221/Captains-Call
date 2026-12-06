"""PostgreSQL integration tests: import, idempotency, duplicates, malformed
files, the SQL statistics engine and validation.

They run against TEST_DATABASE_URL (environment, data-pipeline/.env or
backend/.env), whose database name must end in "_test" because the schema is
dropped and rebuilt with the backend's real migrator (node + tsx). They are
skipped when the URL or node is unavailable. They never touch DATABASE_URL.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from decimal import Decimal
from pathlib import Path

import pytest

from captains_call_pipeline.config import PIPELINE_ROOT, load_config
from captains_call_pipeline.database.connection import KNOWN_RELATIONS, connect, database_name
from captains_call_pipeline.ingestion.importer import SourceFile, discover_files, import_files
from captains_call_pipeline.statistics.accumulator import accumulate
from captains_call_pipeline.statistics.engine import recompute
from captains_call_pipeline.validation.checks import FAIL, run_all

from .conftest import FINAL_2022, FIXTURES, load_match

TEST_URL = load_config().test_database_url
NODE = shutil.which("node")
BACKEND = PIPELINE_ROOT.parent / "backend"

pytestmark = pytest.mark.skipif(not TEST_URL or not NODE, reason="TEST_DATABASE_URL or node is not available")

TABLES = "player_matchups, player_statistics, delivery_wickets, match_players, deliveries, matches, players"


@pytest.fixture(scope="module")
def database():
    assert TEST_URL
    name = database_name(TEST_URL)
    if not name.endswith("_test"):
        pytest.fail(f'refusing to run destructive tests against "{name}": the name must end with "_test"')
    with connect(TEST_URL) as conn:
        conn.autocommit = True
        existing = {r[0] for r in conn.execute(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")}
        foreign = existing - KNOWN_RELATIONS
        if foreign:
            pytest.fail(f"refusing to reset the test database: unknown tables {sorted(foreign)}")
        conn.execute("DROP SCHEMA IF EXISTS public CASCADE")
        conn.execute("CREATE SCHEMA public")
    env = {**os.environ, "DATABASE_URL": TEST_URL, "NODE_ENV": "test"}
    subprocess.run([NODE, "--import", "tsx", "src/db/cli.ts", "up"], cwd=BACKEND, env=env, check=True,
                   capture_output=True, timeout=120)
    yield TEST_URL


@pytest.fixture
def conn(database):
    with connect(database) as connection:
        connection.autocommit = True
        connection.execute(f"TRUNCATE {TABLES} CASCADE")
        yield connection


def _fixture_files(tmp_path: Path, ids: list[str] | None = None, dataset: str = "t20s") -> list[SourceFile]:
    target = tmp_path / dataset
    target.mkdir(parents=True, exist_ok=True)
    for path in FIXTURES.glob("*.json"):
        if ids is None or path.stem in ids:
            shutil.copy(path, target / path.name)
    return discover_files(tmp_path, [dataset])


def _count(conn, table: str) -> int:
    return conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0]


def test_import_writes_every_match_delivery_and_wicket(conn, tmp_path):
    files = _fixture_files(tmp_path)
    report = import_files(conn, files, batch_size=3)
    matches = [load_match(f.path.stem) for f in files]

    assert report.inserted == 8 and report.failed == [] and report.malformed == []
    assert _count(conn, "matches") == 8
    assert _count(conn, "deliveries") == sum(len(i.deliveries) for m in matches for i in m.innings)
    assert _count(conn, "delivery_wickets") == sum(len(d.wickets) for m in matches for i in m.innings
                                                     for d in i.deliveries)
    assert _count(conn, "match_players") == sum(len(s) for m in matches for s in m.squads.values())
    final = load_match(FINAL_2022)
    row = conn.execute("""SELECT source_dataset, source_data_version, source_file_sha256, status, gender,
                                 team_type, competition, match_date
                            FROM matches WHERE external_id = %s""", (FINAL_2022,)).fetchone()
    assert row == ("t20s", final.data_version, final.sha256, "completed", "male", "international",
                   "ICC Men's T20 World Cup", final.match_date)
    assert conn.execute("SELECT status FROM matches WHERE external_id = '1359519'").fetchone()[0] == "no_result"
    # Officials (umpires, referees) are not players.
    assert conn.execute("SELECT count(*) FROM players WHERE name IN ('HDPK Dharmasena', 'M Erasmus', 'RS Madugalle')").fetchone()[0] == 0


def test_reimport_is_idempotent(conn, tmp_path):
    files = _fixture_files(tmp_path)
    import_files(conn, files)
    before = {t: _count(conn, t) for t in ("matches", "deliveries", "delivery_wickets", "match_players", "players")}
    ids_before = dict(conn.execute("SELECT external_id, id FROM matches").fetchall())

    again = import_files(conn, files)
    assert (again.inserted, again.updated, again.unchanged) == (0, 0, 8)
    assert {t: _count(conn, t) for t in before} == before
    assert dict(conn.execute("SELECT external_id, id FROM matches").fetchall()) == ids_before


def test_changed_file_replaces_match_in_place(conn, tmp_path):
    files = _fixture_files(tmp_path, [FINAL_2022])
    import_files(conn, files)
    match_id = conn.execute("SELECT id FROM matches").fetchone()[0]
    deliveries = _count(conn, "deliveries")

    # A Cricsheet revision: same match id, different bytes (here: one delivery removed).
    path = files[0].path
    doc = json.loads(path.read_text(encoding="utf-8"))
    doc["innings"][1]["overs"][-1]["deliveries"].pop()
    doc["info"]["outcome"] = {"winner": "England", "by": {"wickets": 5}}
    path.write_text(json.dumps(doc), encoding="utf-8")

    report = import_files(conn, files)
    assert (report.inserted, report.updated) == (0, 1)
    assert conn.execute("SELECT id FROM matches").fetchone()[0] == match_id
    assert _count(conn, "deliveries") == deliveries - 1


def test_duplicate_match_in_two_datasets_is_reported_once(conn, tmp_path):
    files = _fixture_files(tmp_path, [FINAL_2022], "t20s") + _fixture_files(tmp_path, [FINAL_2022], "it20s")
    report = import_files(conn, files)
    assert report.inserted == 1
    assert report.duplicates == [f"it20s/{FINAL_2022}.json"]
    assert _count(conn, "matches") == 1


def test_malformed_file_is_reported_and_does_not_block_others(conn, tmp_path):
    files = _fixture_files(tmp_path, [FINAL_2022, "1082625"])
    bad = tmp_path / "t20s" / "9999999.json"
    bad.write_text('{"meta": {}, "info": ', encoding="utf-8")
    report = import_files(conn, discover_files(tmp_path, ["t20s"]))
    assert report.inserted == 2
    assert [name for name, _ in report.malformed] == ["t20s/9999999.json"]
    assert _count(conn, "matches") == 2
    assert files


def test_player_identity_is_registry_id_and_name_is_latest(conn, tmp_path):
    files = _fixture_files(tmp_path)
    import_files(conn, files)
    duplicates = conn.execute("SELECT external_id FROM players GROUP BY external_id HAVING count(*) > 1").fetchall()
    assert duplicates == []
    stokes = conn.execute("SELECT name, country FROM players WHERE name = 'BA Stokes'").fetchone()
    assert stokes == ("BA Stokes", "England")
    # A player seen only in the IPL gets no country rather than a guessed one.
    row = conn.execute("""SELECT p.country FROM players p JOIN match_players mp ON mp.player_id = p.id
                           JOIN matches m ON m.id = mp.match_id
                          GROUP BY p.id HAVING bool_and(m.team_type = 'club') LIMIT 1""").fetchone()
    assert row == (None,)


def test_engine_matches_independent_accumulator_for_every_player(conn, tmp_path):
    files = _fixture_files(tmp_path)
    import_files(conn, files)
    result = recompute(conn, "t20")
    matches = [load_match(f.path.stem) for f in files]
    acc = accumulate(matches)

    rows = conn.execute("""
        SELECT p.external_id, s.matches, s.innings, s.runs, s.balls_faced, s.dismissals, s.fours, s.sixes,
               s.bowling_innings, s.balls_bowled, s.runs_conceded, s.wickets, s.dot_balls,
               s.death_balls_bowled, s.death_runs_conceded, s.death_wickets, s.death_dot_balls
          FROM player_statistics s JOIN players p ON p.id = s.player_id WHERE s.format = 't20'""").fetchall()
    assert len(rows) == result.player_rows == len(acc.players)
    for registry_id, *stored in rows:
        t = acc.players[registry_id]
        b, w = t.batting, t.bowling
        assert tuple(stored) == (len(t.matches), b.innings, b.runs, b.balls_faced, b.dismissals, b.fours, b.sixes,
                                 w.innings, w.balls, w.runs_conceded, w.wickets, w.dot_balls, w.death_balls,
                                 w.death_runs_conceded, w.death_wickets, w.death_dot_balls), registry_id

    mrows = conn.execute("""
        SELECT bt.external_id, bw.external_id, m.deliveries, m.balls_faced, m.legal_balls, m.runs,
               m.runs_conceded, m.dismissals, m.dot_balls, m.fours, m.sixes
          FROM player_matchups m JOIN players bt ON bt.id = m.batter_id JOIN players bw ON bw.id = m.bowler_id""").fetchall()
    assert len(mrows) == result.matchup_rows == len(acc.matchups)
    for batter, bowler, *stored in mrows:
        c = acc.matchups[(batter, bowler)]
        assert tuple(stored) == (c.deliveries, c.balls_faced, c.legal_balls, c.runs, c.runs_conceded,
                                 c.dismissals, c.dot_balls, c.fours, c.sixes)


def test_final_figures_in_database(conn, tmp_path):
    import_files(conn, _fixture_files(tmp_path, [FINAL_2022]))
    recompute(conn, "t20")
    curran = conn.execute("""
        SELECT s.balls_bowled, s.runs_conceded, s.wickets, s.economy, s.bowling_average, s.bowling_strike_rate,
               s.innings, s.strike_rate, s.batting_average
          FROM player_statistics s JOIN players p ON p.id = s.player_id WHERE p.name = 'SM Curran'""").fetchone()
    assert curran == (24, 12, 3, Decimal("3.00"), Decimal("4.00"), Decimal("8.00"), 0, None, None)
    stokes = conn.execute("""
        SELECT s.runs, s.balls_faced, s.fours, s.sixes, s.dismissals, s.strike_rate, s.batting_average,
               s.boundary_percentage, s.recent_form -> 'last_5' ->> 'runs'
          FROM player_statistics s JOIN players p ON p.id = s.player_id WHERE p.name = 'BA Stokes'""").fetchone()
    assert stokes == (52, 49, 5, 1, 0, Decimal("106.12"), None, Decimal("12.24"), "52")
    naseem_form = conn.execute("""
        SELECT s.recent_form FROM player_statistics s JOIN players p ON p.id = s.player_id
         WHERE p.name = 'Naseem Shah'""").fetchone()[0]
    assert naseem_form["matches"][0]["batting"] is None   # did not bat: null, not 0
    assert naseem_form["last_5"]["runs"] is None
    assert naseem_form["matches"][0]["bowling"] == {"balls": 24, "runs_conceded": 30, "wickets": 0}


def test_stats_recompute_is_repeatable(conn, tmp_path):
    import_files(conn, _fixture_files(tmp_path))
    first = recompute(conn, "t20")
    query = "SELECT to_jsonb(s) - 'updated_at' FROM player_statistics s ORDER BY player_id"
    snapshot = conn.execute(query).fetchall()
    second = recompute(conn, "t20")
    assert first == second
    assert conn.execute(query).fetchall() == snapshot


def test_validation_passes_on_imported_fixtures(conn, tmp_path):
    import_files(conn, _fixture_files(tmp_path))
    recompute(conn, "t20")
    conn.autocommit = False
    results = run_all(conn, "t20", tmp_path, match_sample=8, player_sample=20)
    failures = [r for r in results if r.status == FAIL]
    assert failures == []
    by_name = {r.name: r for r in results}
    assert "8 files compared" in by_name["sampled raw files match imported deliveries per innings"].detail
