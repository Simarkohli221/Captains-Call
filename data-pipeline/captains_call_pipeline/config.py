"""Pipeline configuration.

Precedence for every setting: real environment variable > data-pipeline/.env.
DATABASE_URL and TEST_DATABASE_URL additionally fall back to backend/.env, so
the database password lives in one git-ignored file only.

Production mode (``--production``) is different on purpose: DATABASE_URL comes ONLY
from backend/.env.production (never from the environment, data-pipeline/.env or
backend/.env), so a production run cannot pick up the local database.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

PIPELINE_ROOT = Path(__file__).resolve().parent.parent
BACKEND_ENV_FILE = PIPELINE_ROOT.parent / "backend" / ".env"
PRODUCTION_ENV_FILE = PIPELINE_ROOT.parent / "backend" / ".env.production"

DEFAULT_T20_DATASETS = ("t20s", "ipl")


def read_env_file(path: Path) -> dict[str, str]:
    """Parses a KEY=VALUE .env file. Returns an empty dict when it does not exist."""
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw_line in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip().strip("'\"")
    return values


@dataclass(frozen=True)
class PipelineConfig:
    database_url: str | None
    database_url_source: str | None
    test_database_url: str | None
    raw_data_dir: Path
    processed_data_dir: Path
    t20_datasets: tuple[str, ...]
    import_batch_size: int

    @property
    def cricsheet_dir(self) -> Path:
        return self.raw_data_dir / "cricsheet"


def _resolve(key: str, local: dict[str, str], backend: dict[str, str]) -> tuple[str | None, str | None]:
    if os.environ.get(key):
        return os.environ[key], "environment"
    if local.get(key):
        return local[key], "data-pipeline/.env"
    if backend.get(key):
        return backend[key], "backend/.env"
    return None, None


def load_config(production: bool = False) -> PipelineConfig:
    local = read_env_file(PIPELINE_ROOT / ".env")
    backend = read_env_file(BACKEND_ENV_FILE)

    def setting(key: str, default: str) -> str:
        return os.environ.get(key) or local.get(key) or default

    if production:
        database_url = read_env_file(PRODUCTION_ENV_FILE).get("DATABASE_URL") or None
        source: str | None = "backend/.env.production"
        test_database_url = None
    else:
        database_url, source = _resolve("DATABASE_URL", local, backend)
        test_database_url, _ = _resolve("TEST_DATABASE_URL", local, backend)

    datasets = tuple(
        name.strip() for name in setting("CRICSHEET_T20_DATASETS", ",".join(DEFAULT_T20_DATASETS)).split(",") if name.strip()
    )
    batch_size = int(setting("IMPORT_BATCH_SIZE", "100"))
    if batch_size < 1:
        raise ValueError("IMPORT_BATCH_SIZE must be a positive integer")

    return PipelineConfig(
        database_url=database_url,
        database_url_source=source,
        test_database_url=test_database_url,
        raw_data_dir=PIPELINE_ROOT / setting("RAW_DATA_DIR", "data/raw"),
        processed_data_dir=PIPELINE_ROOT / setting("PROCESSED_DATA_DIR", "data/processed"),
        t20_datasets=datasets,
        import_batch_size=batch_size,
    )
