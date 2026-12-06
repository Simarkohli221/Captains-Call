"""Idempotent import of Cricsheet JSON files into PostgreSQL.

* A file whose SHA-256 matches the stored source_file_sha256 is skipped, so a
  repeated import writes nothing.
* A changed file (Cricsheet revises matches) replaces that match's rows in
  place, keeping its UUID.
* The same match id seen twice in one run is reported as a duplicate.
* Malformed or unsupported files are reported and skipped; they never abort
  the run.
* Files are written in batches, one transaction per batch. If a batch fails,
  its files are retried one per transaction so a single bad file cannot block
  the rest.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from pathlib import Path

import psycopg

from ..cricsheet.normalizer import NormalizedMatch, normalize
from ..cricsheet.parser import MalformedMatchError, UnsupportedMatchError, parse_bytes, sha256_bytes
from ..database import repository


@dataclass
class ImportReport:
    files_seen: int = 0
    inserted: int = 0
    updated: int = 0
    unchanged: int = 0
    duplicates: list[str] = field(default_factory=list)
    malformed: list[tuple[str, str]] = field(default_factory=list)
    unsupported: list[tuple[str, str]] = field(default_factory=list)
    failed: list[tuple[str, str]] = field(default_factory=list)
    deliveries: int = 0
    wickets: int = 0
    match_players: int = 0
    profiles_refreshed: int = 0
    seconds: float = 0.0

    @property
    def problems(self) -> int:
        return len(self.malformed) + len(self.failed)


@dataclass(frozen=True)
class SourceFile:
    path: Path
    dataset: str


def discover_files(cricsheet_dir: Path, datasets: Iterable[str]) -> list[SourceFile]:
    files: list[SourceFile] = []
    for dataset in datasets:
        directory = cricsheet_dir / dataset
        if not directory.is_dir():
            raise FileNotFoundError(f"{directory} does not exist: run `download` first")
        files.extend(SourceFile(path, dataset) for path in sorted(directory.glob("*.json")))
    return files


Progress = Callable[[ImportReport, int], None]


def import_files(
    conn: psycopg.Connection,
    files: list[SourceFile],
    batch_size: int = 100,
    progress: Progress | None = None,
    progress_every: int = 500,
) -> ImportReport:
    started = time.perf_counter()
    report = ImportReport()
    stored = repository.load_stored_matches(conn)
    conn.rollback()
    seen: dict[str, str] = {}  # external id -> sha256 seen this run
    batch: list[tuple[NormalizedMatch, str]] = []

    for source in files:
        report.files_seen += 1
        label = f"{source.dataset}/{source.path.name}"
        external_id = source.path.stem
        raw = source.path.read_bytes()
        sha = sha256_bytes(raw)

        if external_id in seen:
            if seen[external_id] == sha:
                report.duplicates.append(label)
            else:
                report.failed.append((label, "same match id already imported this run from a different file"))
        elif stored.get(external_id) and stored[external_id].sha256 == sha:
            seen[external_id] = sha
            report.unchanged += 1
        else:
            seen[external_id] = sha
            try:
                batch.append((normalize(parse_bytes(raw, external_id)), source.dataset))
            except MalformedMatchError as error:
                report.malformed.append((label, str(error)))
            except UnsupportedMatchError as error:
                report.unsupported.append((label, str(error)))

        if len(batch) >= batch_size:
            _flush(conn, batch, report)
            batch = []
        if progress and report.files_seen % progress_every == 0:
            progress(report, len(files))

    if batch:
        _flush(conn, batch, report)

    with conn.transaction():
        report.profiles_refreshed = repository.refresh_player_profiles(conn)
    report.seconds = time.perf_counter() - started
    if progress:
        progress(report, len(files))
    return report


def _apply(report: ImportReport, result: repository.WriteResult) -> None:
    report.inserted += result.inserted
    report.updated += result.updated
    report.deliveries += result.deliveries
    report.wickets += result.wickets
    report.match_players += result.match_players


def _flush(conn: psycopg.Connection, batch: list[tuple[NormalizedMatch, str]], report: ImportReport) -> None:
    try:
        with conn.transaction():
            result = repository.write_matches(conn, batch)
        _apply(report, result)
        return
    except psycopg.Error:
        pass  # retry file by file below to isolate the failing match(es)
    for item in batch:
        try:
            with conn.transaction():
                result = repository.write_matches(conn, [item])
            _apply(report, result)
        except psycopg.Error as error:
            normalized, dataset = item
            message = (error.diag.message_primary or str(error)).strip()
            report.failed.append((f"{dataset}/{normalized.match.external_id}.json", message))
