"""Guard for ``--production`` runs (kept in step with backend/src/db/production-target.ts).

In production mode the pipeline takes DATABASE_URL only from backend/.env.production
and refuses any URL that could be the local development or test database, so a
production import can never land on the local database by accident.
"""

from __future__ import annotations

from urllib.parse import parse_qs, unquote, urlsplit

LOCAL_HOSTNAMES = frozenset({"localhost", "0.0.0.0", "::", "::1", "host.docker.internal"})
TLS_SSLMODES = frozenset({"require", "verify-ca", "verify-full"})


class ProductionTargetError(RuntimeError):
    pass


def is_local_hostname(hostname: str) -> bool:
    host = hostname.lower().strip("[]")
    return (
        host == ""
        or host in LOCAL_HOSTNAMES
        or host.startswith("127.")
        or host.endswith(".localhost")
        or host.endswith(".local")
    )


def production_target_problems(url: str | None) -> list[str]:
    """Reasons ``url`` is not acceptable as a production target (empty when it is)."""
    if not url:
        return ["DATABASE_URL is not set in backend/.env.production"]
    try:
        parts = urlsplit(url)
        hostname = parts.hostname or ""
    except ValueError:
        return ["DATABASE_URL is not a valid URL"]
    if parts.scheme not in ("postgres", "postgresql"):
        return ["DATABASE_URL must be a postgres:// URL"]
    query = parse_qs(parts.query)
    problems: list[str] = []
    if "host" in query or is_local_hostname(hostname):
        problems.append(f'host "{hostname or "(socket)"}" is a local address; production must be a hosted database')
    database = unquote(parts.path.lstrip("/"))
    if database.endswith("_test"):
        problems.append(f'database "{database}" is a test database')
    if not (set(query.get("sslmode", [])) & TLS_SSLMODES):
        problems.append("TLS is not enabled: add ?sslmode=require to DATABASE_URL")
    return problems


def assert_production_target(url: str | None) -> None:
    problems = production_target_problems(url)
    if problems:
        raise ProductionTargetError(
            "refusing to run with --production:\n" + "\n".join(f"  - {p}" for p in problems)
        )
