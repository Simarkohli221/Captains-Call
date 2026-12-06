"""SQL for writing imported Cricsheet matches. Every statement is parameterized;
callers own the transaction (nothing here commits)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import psycopg

from ..cricsheet.normalizer import NormalizedMatch

DATA_SOURCE = "cricsheet"
FORMAT = "t20"

DELIVERY_COLUMNS = (
    "match_id", "innings", "over_number", "ball_number", "batting_team", "bowling_team",
    "batter_id", "bowler_id", "non_striker_id", "batter_runs", "extra_runs", "extras_type",
    "wides", "noballs", "byes", "legbyes", "penalty", "non_boundary", "is_super_over",
    "is_wicket", "wicket_kind", "dismissed_player_id",
)
WICKET_COLUMNS = ("match_id", "innings", "over_number", "ball_number", "wicket_number", "player_out_id", "kind")
MATCH_PLAYER_COLUMNS = ("match_id", "player_id", "team", "source_name")

# Numeric Cricsheet ids sort numerically; used to order matches on the same date.
EXTERNAL_ID_ORDER = "(CASE WHEN m.external_id ~ '^[0-9]+$' THEN m.external_id::bigint END) DESC NULLS LAST, m.external_id DESC"


@dataclass(frozen=True)
class StoredMatch:
    match_id: str
    sha256: str | None


@dataclass(frozen=True)
class WriteResult:
    inserted: int
    updated: int
    deliveries: int
    wickets: int
    match_players: int


def load_stored_matches(conn: psycopg.Connection) -> dict[str, StoredMatch]:
    rows = conn.execute(
        "SELECT external_id, id::text, source_file_sha256 FROM matches WHERE data_source = %s", (DATA_SOURCE,)
    ).fetchall()
    return {external_id: StoredMatch(match_id, sha) for external_id, match_id, sha in rows}


def _upsert_players(cur: psycopg.Cursor, items: Sequence[tuple[NormalizedMatch, str]]) -> dict[str, str]:
    names: dict[str, str] = {}
    for normalized, _ in items:
        for player in normalized.players:
            names.setdefault(player.registry_id, player.name)
    cur.executemany(
        "INSERT INTO players (external_id, name) VALUES (%s, %s) ON CONFLICT (external_id) DO NOTHING",
        list(names.items()),
    )
    cur.execute("SELECT external_id, id::text FROM players WHERE external_id = ANY(%s)", (list(names),))
    return dict(cur.fetchall())


_UPSERT_MATCH = """
INSERT INTO matches (
  external_id, data_source, format, competition, season, venue, match_date, team_a, team_b, status,
  gender, team_type, city, source_match_type, source_dataset, source_file_sha256,
  source_data_version, source_revision, source_created, imported_at
) VALUES (
  %(external_id)s, %(data_source)s, %(format)s, %(competition)s, %(season)s, %(venue)s, %(match_date)s,
  %(team_a)s, %(team_b)s, %(status)s, %(gender)s, %(team_type)s, %(city)s, %(source_match_type)s,
  %(source_dataset)s, %(sha256)s, %(data_version)s, %(revision)s, %(created)s, now()
)
ON CONFLICT (data_source, external_id) DO UPDATE SET
  format = EXCLUDED.format, competition = EXCLUDED.competition, season = EXCLUDED.season,
  venue = EXCLUDED.venue, match_date = EXCLUDED.match_date, team_a = EXCLUDED.team_a,
  team_b = EXCLUDED.team_b, status = EXCLUDED.status, gender = EXCLUDED.gender,
  team_type = EXCLUDED.team_type, city = EXCLUDED.city, source_match_type = EXCLUDED.source_match_type,
  source_dataset = EXCLUDED.source_dataset, source_file_sha256 = EXCLUDED.source_file_sha256,
  source_data_version = EXCLUDED.source_data_version, source_revision = EXCLUDED.source_revision,
  source_created = EXCLUDED.source_created, imported_at = EXCLUDED.imported_at
RETURNING id::text, (xmax = 0) AS inserted
"""


def write_matches(conn: psycopg.Connection, items: Sequence[tuple[NormalizedMatch, str]]) -> WriteResult:
    """Inserts or replaces matches (with their deliveries, wickets and squads).

    `items` pairs each normalized match with its source dataset key. A re-import
    keeps the existing match UUID (so references from match_snapshots survive)
    and replaces all of the match's child rows.
    """
    inserted = updated = 0
    with conn.cursor() as cur:
        player_ids = _upsert_players(cur, items)
        match_ids: list[str] = []
        for normalized, dataset in items:
            m = normalized.match
            cur.execute(_UPSERT_MATCH, {
                "external_id": m.external_id, "data_source": DATA_SOURCE, "format": FORMAT,
                "competition": m.competition, "season": m.season, "venue": m.venue,
                "match_date": m.match_date, "team_a": m.teams[0], "team_b": m.teams[1], "status": m.status,
                "gender": m.gender, "team_type": m.team_type, "city": m.city,
                "source_match_type": m.match_type, "source_dataset": dataset, "sha256": m.sha256,
                "data_version": m.data_version, "revision": m.revision, "created": m.created,
            })
            row = cur.fetchone()
            assert row is not None
            match_ids.append(row[0])
            if row[1]:
                inserted += 1
            else:
                updated += 1

        # Replace children of re-imported matches (delivery_wickets cascade from deliveries).
        cur.execute("DELETE FROM deliveries WHERE match_id = ANY(%s::uuid[])", (match_ids,))
        cur.execute("DELETE FROM match_players WHERE match_id = ANY(%s::uuid[])", (match_ids,))

        deliveries = wickets = squad = 0
        with cur.copy(f"COPY deliveries ({', '.join(DELIVERY_COLUMNS)}) FROM STDIN") as copy:
            for (normalized, _), match_id in zip(items, match_ids):
                for d in normalized.deliveries:
                    copy.write_row((
                        match_id, d.innings, d.over_number, d.ball_number, d.batting_team, d.bowling_team,
                        player_ids[d.batter_id], player_ids[d.bowler_id], player_ids[d.non_striker_id],
                        d.batter_runs, d.extra_runs, d.extras_type, d.wides, d.noballs, d.byes, d.legbyes,
                        d.penalty, d.non_boundary, d.is_super_over, d.is_wicket, d.wicket_kind,
                        player_ids[d.dismissed_player_id] if d.dismissed_player_id else None,
                    ))
                    deliveries += 1
        with cur.copy(f"COPY delivery_wickets ({', '.join(WICKET_COLUMNS)}) FROM STDIN") as copy:
            for (normalized, _), match_id in zip(items, match_ids):
                for w in normalized.wickets:
                    copy.write_row((match_id, w.innings, w.over_number, w.ball_number, w.wicket_number,
                                    player_ids[w.player_out_id], w.kind))
                    wickets += 1
        with cur.copy(f"COPY match_players ({', '.join(MATCH_PLAYER_COLUMNS)}) FROM STDIN") as copy:
            for (normalized, _), match_id in zip(items, match_ids):
                for p in normalized.match_players:
                    copy.write_row((match_id, player_ids[p.registry_id], p.team, p.source_name))
                    squad += 1
    return WriteResult(inserted, updated, deliveries, wickets, squad)


def refresh_player_profiles(conn: psycopg.Connection) -> int:
    """Sets each Cricsheet player's name to the name recorded in their most
    recent match, and country to the team of their most recent international
    match (NULL stays NULL for players with no international match)."""
    with conn.cursor() as cur:
        cur.execute(f"""
            WITH latest AS (
              SELECT DISTINCT ON (mp.player_id) mp.player_id, mp.source_name
                FROM match_players mp JOIN matches m ON m.id = mp.match_id
               WHERE m.data_source = %s
               ORDER BY mp.player_id, m.match_date DESC, {EXTERNAL_ID_ORDER}
            )
            UPDATE players p SET name = latest.source_name
              FROM latest
             WHERE p.id = latest.player_id AND p.name IS DISTINCT FROM latest.source_name
        """, (DATA_SOURCE,))
        renamed = cur.rowcount
        cur.execute(f"""
            WITH latest AS (
              SELECT DISTINCT ON (mp.player_id) mp.player_id, mp.team
                FROM match_players mp JOIN matches m ON m.id = mp.match_id
               WHERE m.data_source = %s AND m.team_type = 'international'
               ORDER BY mp.player_id, m.match_date DESC, {EXTERNAL_ID_ORDER}
            )
            UPDATE players p SET country = latest.team
              FROM latest
             WHERE p.id = latest.player_id AND p.country IS DISTINCT FROM latest.team
        """, (DATA_SOURCE,))
        return renamed + cur.rowcount


def summary(conn: psycopg.Connection, fmt: str = FORMAT) -> dict[str, object]:
    """Actual row counts currently in the database for one format."""
    p = {"format": fmt}

    def one(sql: str) -> object:
        row = conn.execute(sql, p).fetchone()
        return row[0] if row else None

    in_format = "FROM deliveries d JOIN matches m ON m.id = d.match_id WHERE m.format = %(format)s"
    result: dict[str, object] = {
        "matches": one("SELECT count(*) FROM matches WHERE format = %(format)s"),
        "first_match_date": one("SELECT min(match_date)::text FROM matches WHERE format = %(format)s"),
        "last_match_date": one("SELECT max(match_date)::text FROM matches WHERE format = %(format)s"),
        "players_in_squads": one("""SELECT count(DISTINCT mp.player_id) FROM match_players mp
                                     JOIN matches m ON m.id = mp.match_id WHERE m.format = %(format)s"""),
        "players_total": one("SELECT count(*) FROM players"),
        "match_player_rows": one("""SELECT count(*) FROM match_players mp
                                     JOIN matches m ON m.id = mp.match_id WHERE m.format = %(format)s"""),
        "deliveries": one(f"SELECT count(*) {in_format}"),
        "super_over_deliveries": one(f"SELECT count(*) {in_format} AND d.is_super_over"),
        "wicket_entries": one("""SELECT count(*) FROM delivery_wickets w JOIN matches m ON m.id = w.match_id
                                  WHERE m.format = %(format)s"""),
        "player_statistics_rows": one("SELECT count(*) FROM player_statistics WHERE format = %(format)s"),
        "players_with_death_bowling": one("""SELECT count(*) FROM player_statistics
                                              WHERE format = %(format)s AND death_balls_bowled > 0"""),
        "player_matchup_rows": one("SELECT count(*) FROM player_matchups WHERE format = %(format)s"),
        "matchups_with_30_plus_balls": one("""SELECT count(*) FROM player_matchups
                                               WHERE format = %(format)s AND balls_faced >= 30"""),
    }
    result["by_dataset"] = [
        {"dataset": r[0], "gender": r[1], "team_type": r[2], "matches": r[3], "from": r[4], "to": r[5]}
        for r in conn.execute("""
            SELECT source_dataset, gender, team_type, count(*), min(match_date)::text, max(match_date)::text
              FROM matches WHERE format = %(format)s
             GROUP BY 1, 2, 3 ORDER BY 1, 2, 3""", p)
    ]
    result["by_status"] = dict(conn.execute(
        "SELECT status, count(*) FROM matches WHERE format = %(format)s GROUP BY 1 ORDER BY 1", p).fetchall())
    conn.rollback()
    return result
