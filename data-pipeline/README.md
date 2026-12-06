# Captain's Call: data pipeline

Python tooling that downloads [Cricsheet](https://cricsheet.org/) T20 ball-by-ball JSON,
imports it into PostgreSQL and computes player statistics: batting, bowling, death overs,
batter-versus-bowler matchups and recent form. All statistics are computed deterministically
here, never by the LLM.

Full documentation covers the real JSON structure, the schema mapping, scoring rules,
formulas, validation and **coverage limitations**: [docs/data-pipeline.md](../docs/data-pipeline.md).

## Setup (Python 3.11+)

```powershell
cd data-pipeline
py -3.11 -m venv .venv                      # macOS/Linux: python3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
```

The database connection is read from `DATABASE_URL`. The pipeline reads it from the
environment first, then `data-pipeline/.env`, then **`backend/.env`**, so the password lives in
one file. Run the backend migrations first (`npm run db:migrate -w backend`). The pipeline
refuses to run until migration `0004_cricsheet_ingestion` is applied. Optional settings are
listed in `.env.example`.

## Usage

```powershell
.\.venv\Scripts\python.exe -m captains_call_pipeline check                    # Python, dirs, DB, migrations
.\.venv\Scripts\python.exe -m captains_call_pipeline datasets                 # available T20 archives
.\.venv\Scripts\python.exe -m captains_call_pipeline download --format t20    # t20s + ipl by default
.\.venv\Scripts\python.exe -m captains_call_pipeline import   --format t20    # idempotent
.\.venv\Scripts\python.exe -m captains_call_pipeline stats    --format t20    # recompute statistics
.\.venv\Scripts\python.exe -m captains_call_pipeline validate --format t20    # exit 1 on any failure
.\.venv\Scripts\python.exe -m captains_call_pipeline summary  --format t20    # actual DB counts
```

Useful options: `--datasets t20s,ipl,bbl` (download/import), `--limit 50` (trial import),
`--batch-size 200`, `--force` (download even if unchanged), `summary --json`.

## Tests

```powershell
.\.venv\Scripts\python.exe -m pytest
```

Unit tests use real Cricsheet files in `tests/fixtures/cricsheet/` (ODC-BY, see `LICENSE.txt`
there). The database tests in `tests/test_database.py` run against `TEST_DATABASE_URL`, whose
name must end in `_test`. They rebuild the schema with the backend's own migrator, so
`node` must be on `PATH`. They are skipped when either is unavailable. They never touch
`DATABASE_URL`.

## Layout

```
captains_call_pipeline/
  cli.py, config.py          command line and configuration
  cricsheet/                 datasets, downloader, parser (strict), normalizer
  ingestion/importer.py      batched, idempotent import with per-file error isolation
  database/                  connection handling and parameterized SQL
  statistics/                rules, batting, bowling, matchups, recent form,
                             SQL engine and an independent in-memory accumulator
  validation/checks.py       structural, reconciliation and raw-file recompute checks
data/raw/cricsheet/          downloaded archives, extracted JSON, manifest (git-ignored)
tests/                       pytest suite and real fixtures
```
