"""PostgreSQL connections (psycopg 3). Connection URLs are never printed with
their password: use describe_target() for anything shown to a person."""

from __future__ import annotations

from urllib.parse import unquote, urlsplit

import psycopg

# Every relation this project's migrations create (kept in step with
# backend/test/support/test-database.ts).
KNOWN_RELATIONS = frozenset({
    "schema_migrations", "players", "matches", "deliveries", "player_statistics", "match_snapshots",
    "captain_decisions", "decision_reasons", "ai_evaluations", "actual_decisions", "evaluation_inputs",
    "delivery_wickets", "match_players", "player_matchups",
})

REQUIRED_MIGRATION_VERSION = 4  # 0004_cricsheet_ingestion


class DatabaseNotReadyError(RuntimeError):
    pass


def database_name(url: str) -> str:
    return unquote(urlsplit(url).path.lstrip("/"))


def describe_target(url: str) -> str:
    """'user@host:port/database' without the password."""
    parts = urlsplit(url)
    user = unquote(parts.username or "")
    host = parts.hostname or "localhost"
    port = parts.port or 5432
    return f"{user + '@' if user else ''}{host}:{port}/{database_name(url)}"


def connect(url: str) -> psycopg.Connection:
    return psycopg.connect(url, application_name="captains-call-pipeline", connect_timeout=10)


def ensure_schema_ready(conn: psycopg.Connection) -> None:
    """Refuses to run unless the backend migrations up to 0004 have been applied."""
    row = conn.execute("SELECT to_regclass('public.schema_migrations') IS NOT NULL").fetchone()
    if not row or not row[0]:
        raise DatabaseNotReadyError("schema_migrations is missing: run `npm run db:migrate` in backend/ first")
    applied = conn.execute("SELECT 1 FROM schema_migrations WHERE version = %s", (REQUIRED_MIGRATION_VERSION,)).fetchone()
    conn.rollback()
    if not applied:
        raise DatabaseNotReadyError(
            "migration 0004_cricsheet_ingestion is not applied: run `npm run db:migrate` in backend/ first"
        )
