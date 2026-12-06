"""Command line: ``python -m captains_call_pipeline <command> [options]``.

  check                        verify Python, directories and the database
  datasets                     list the Cricsheet T20 archives that can be downloaded
  download --format t20        download and extract the configured archives
  import   --format t20        import downloaded JSON into PostgreSQL (idempotent)
  stats    --format t20        recompute player statistics and matchups
  validate --format t20        run validation checks (exit code 1 on failure)
  summary  --format t20        print actual row counts from the database

Add --production before the command (e.g. ``--production import --format t20``) to
target the hosted database in backend/.env.production. That mode refuses local and
test databases and connections without TLS.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence

from . import __version__
from .config import PipelineConfig, load_config
from .cricsheet.datasets import T20_DATASETS, archive_url, validate_dataset
from .database.connection import DatabaseNotReadyError, connect, describe_target, ensure_schema_ready
from .database.production_target import ProductionTargetError, assert_production_target

MIN_PYTHON = (3, 11)
SUPPORTED_FORMATS = ("t20",)


def _datasets(config: PipelineConfig, override: str | None) -> list[str]:
    names = [n.strip() for n in override.split(",")] if override else list(config.t20_datasets)
    return [validate_dataset(n) for n in names if n]


def _require_database(config: PipelineConfig) -> str:
    if not config.database_url:
        if config.database_url_source == "backend/.env.production":
            raise SystemExit("DATABASE_URL is not set in backend/.env.production")
        raise SystemExit("DATABASE_URL is not set (environment, data-pipeline/.env or backend/.env)")
    return config.database_url


def _open(config: PipelineConfig, autocommit: bool = True):
    url = _require_database(config)
    print(f"database: {describe_target(url)} (from {config.database_url_source})")
    conn = connect(url)
    ensure_schema_ready(conn)
    conn.autocommit = autocommit
    return conn


def cmd_check(config: PipelineConfig, _: argparse.Namespace) -> int:
    ok = sys.version_info >= MIN_PYTHON
    print(f"[{'ok' if ok else 'FAIL'}] Python {sys.version.split()[0]} (requires >= 3.11)")
    for label, directory in (("raw data dir", config.raw_data_dir), ("processed data dir", config.processed_data_dir)):
        directory.mkdir(parents=True, exist_ok=True)
        print(f"[ok] {label}: {directory}")
    for dataset in config.t20_datasets:
        folder = config.cricsheet_dir / dataset
        count = len(list(folder.glob("*.json"))) if folder.is_dir() else 0
        print(f"[{'ok' if count else 'info'}] dataset {dataset}: {count} JSON files downloaded")
    if not config.database_url:
        print("[FAIL] DATABASE_URL is not set")
        return 1
    try:
        conn = connect(config.database_url)
        with conn:
            ensure_schema_ready(conn)
        print(f"[ok] database {describe_target(config.database_url)} reachable, migrations applied")
    except DatabaseNotReadyError as error:
        print(f"[FAIL] {error}")
        ok = False
    except Exception as error:  # connection errors: report the type, never the URL
        print(f"[FAIL] cannot connect to {describe_target(config.database_url)}: {type(error).__name__}")
        ok = False
    print("environment ready" if ok else "environment NOT ready")
    return 0 if ok else 1


def cmd_datasets(config: PipelineConfig, _: argparse.Namespace) -> int:
    for key, description in T20_DATASETS.items():
        marker = "*" if key in config.t20_datasets else " "
        print(f"{marker} {key:6} {description:40} {archive_url(key)}")
    print("* = imported by default (CRICSHEET_T20_DATASETS)")
    return 0


def cmd_download(config: PipelineConfig, args: argparse.Namespace) -> int:
    from .cricsheet.downloader import download_dataset

    for dataset in _datasets(config, args.datasets):
        print(f"downloading {archive_url(dataset)} ...", flush=True)
        result = download_dataset(dataset, config.cricsheet_dir, force=args.force)
        r = result.record
        state = "downloaded" if result.changed else "unchanged (HTTP 304), kept existing files"
        print(f"  {state}: {r.archive_bytes:,} bytes, sha256 {r.archive_sha256}, {r.json_files:,} JSON files,"
              f" Last-Modified {r.last_modified}")
    return 0


def cmd_import(config: PipelineConfig, args: argparse.Namespace) -> int:
    from .ingestion.importer import ImportReport, discover_files, import_files

    files = discover_files(config.cricsheet_dir, _datasets(config, args.datasets))
    if args.limit:
        files = files[: args.limit]
    print(f"{len(files):,} files to examine")

    def progress(report: ImportReport, total: int) -> None:
        print(f"  {report.files_seen:,}/{total:,} files: {report.inserted:,} new, {report.updated:,} updated,"
              f" {report.unchanged:,} unchanged, {len(report.malformed) + len(report.unsupported):,} rejected,"
              f" {len(report.failed):,} failed", flush=True)

    with _open(config) as conn:
        report = import_files(conn, files, batch_size=args.batch_size or config.import_batch_size,
                              progress=progress)
    print(f"done in {report.seconds:.1f}s")
    print(f"  matches inserted {report.inserted:,}, updated {report.updated:,}, unchanged {report.unchanged:,}")
    print(f"  rows written: {report.deliveries:,} deliveries, {report.wickets:,} wicket entries,"
          f" {report.match_players:,} squad entries; {report.profiles_refreshed:,} player profiles refreshed")
    for title, entries in (("duplicates", [(d, "") for d in report.duplicates]), ("malformed", report.malformed),
                           ("unsupported", report.unsupported), ("failed", report.failed)):
        print(f"  {title}: {len(entries)}")
        for name, reason in entries[:20]:
            print(f"    {name} {reason}".rstrip())
    return 1 if report.failed else 0


def cmd_stats(config: PipelineConfig, args: argparse.Namespace) -> int:
    from .statistics.engine import recompute

    with _open(config) as conn:
        result = recompute(conn, args.format)
    print(f"player_statistics rows: {result.player_rows:,}")
    print(f"player_matchups rows:   {result.matchup_rows:,}")
    print(f"players with death-over bowling: {result.players_with_death_bowling:,}")
    return 0


def cmd_validate(config: PipelineConfig, args: argparse.Namespace) -> int:
    from .validation.checks import FAIL, run_all

    with _open(config, autocommit=False) as conn:
        results = run_all(conn, args.format, config.cricsheet_dir, args.match_sample, args.player_sample, args.seed)
    for r in results:
        print(f"[{r.status.upper():4}] {r.name}: {r.detail}")
    failed = sum(1 for r in results if r.status == FAIL)
    print(f"{len(results) - failed} of {len(results)} checks without failure")
    return 1 if failed else 0


def cmd_summary(config: PipelineConfig, args: argparse.Namespace) -> int:
    from .database.repository import summary

    with _open(config, autocommit=False) as conn:
        counts = summary(conn, args.format)
    if args.json:
        print(json.dumps(counts, indent=2))
        return 0
    for key, value in counts.items():
        if key == "by_dataset":
            print("matches by dataset:")
            for row in value:  # type: ignore[union-attr]
                print(f"  {row['dataset']:6} {row['gender']:6} {row['team_type']:13} {row['matches']:6,}"
                      f"  {row['from']} .. {row['to']}")
        elif isinstance(value, int):
            print(f"{key}: {value:,}")
        else:
            print(f"{key}: {value}")
    return 0


COMMANDS = {
    "check": cmd_check, "datasets": cmd_datasets, "download": cmd_download, "import": cmd_import,
    "stats": cmd_stats, "validate": cmd_validate, "summary": cmd_summary,
}


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="captains-call-pipeline", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    parser.add_argument("--production", action="store_true",
                        help="use the hosted database in backend/.env.production (refuses local/test databases)")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("check", help="verify the pipeline environment")
    sub.add_parser("datasets", help="list Cricsheet T20 archives")

    def with_format(name: str, help_text: str) -> argparse.ArgumentParser:
        p = sub.add_parser(name, help=help_text)
        p.add_argument("--format", required=True, choices=SUPPORTED_FORMATS)
        return p

    download = with_format("download", "download Cricsheet archives")
    download.add_argument("--datasets", help="comma-separated dataset keys (default: CRICSHEET_T20_DATASETS)")
    download.add_argument("--force", action="store_true", help="download even if unchanged")

    imp = with_format("import", "import downloaded matches into PostgreSQL")
    imp.add_argument("--datasets", help="comma-separated dataset keys (default: CRICSHEET_T20_DATASETS)")
    imp.add_argument("--batch-size", type=int, help="files per transaction (default: IMPORT_BATCH_SIZE)")
    imp.add_argument("--limit", type=int, help="only the first N files (for trial runs)")

    with_format("stats", "recompute statistics")

    validate = with_format("validate", "run validation checks")
    validate.add_argument("--match-sample", type=int, default=50)
    validate.add_argument("--player-sample", type=int, default=25)
    validate.add_argument("--seed", type=int, default=20221113)

    summary = with_format("summary", "print database counts")
    summary.add_argument("--json", action="store_true")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    config = load_config(production=args.production)
    if args.production and args.command not in ("datasets", "download"):  # these never touch the database
        try:
            assert_production_target(config.database_url)
        except ProductionTargetError as error:
            print(f"error: {error}", file=sys.stderr)
            return 1
        print(f"PRODUCTION target: {describe_target(config.database_url or '')}")
    try:
        return COMMANDS[args.command](config, args)
    except DatabaseNotReadyError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
