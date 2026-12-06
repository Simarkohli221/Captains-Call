"""Downloads Cricsheet archives and extracts their JSON match files.

* Conditional GET (If-None-Match / If-Modified-Since) using a manifest, so an
  unchanged archive is not downloaded again.
* The archive's SHA-256 is recorded in the manifest for provenance.
* Extraction is safe: only flat *.json / *.txt member names are accepted (no
  directories, absolute paths or '..'), and files are extracted into a fresh
  directory that replaces the previous one only after extraction succeeds.
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import urllib.error
import urllib.request
import zipfile
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path

from .datasets import archive_url, validate_dataset

USER_AGENT = "captains-call-pipeline/0.1"
SAFE_MEMBER = re.compile(r"^[A-Za-z0-9_.-]+\.(json|txt)$")
MANIFEST = "manifest.json"
CHUNK = 1 << 16


class UnsafeArchiveError(Exception):
    pass


@dataclass
class DownloadRecord:
    dataset: str
    url: str
    archive_sha256: str
    archive_bytes: int
    etag: str | None
    last_modified: str | None
    downloaded_at: str
    json_files: int


@dataclass(frozen=True)
class DownloadResult:
    record: DownloadRecord
    changed: bool  # False when the server reported the archive unchanged (304)


def load_manifest(directory: Path) -> dict[str, dict]:
    path = directory / MANIFEST
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def _save_manifest(directory: Path, manifest: dict[str, dict]) -> None:
    (directory / MANIFEST).write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def download_dataset(key: str, directory: Path, force: bool = False, timeout: float = 60.0) -> DownloadResult:
    validate_dataset(key)
    directory.mkdir(parents=True, exist_ok=True)
    manifest = load_manifest(directory)
    previous = manifest.get(key)
    archive = directory / f"{key}_json.zip"
    url = archive_url(key)

    headers = {"User-Agent": USER_AGENT}
    if previous and archive.is_file() and (directory / key).is_dir() and not force:
        if previous.get("etag"):
            headers["If-None-Match"] = previous["etag"]
        if previous.get("last_modified"):
            headers["If-Modified-Since"] = previous["last_modified"]

    request = urllib.request.Request(url, headers=headers)
    partial = archive.with_suffix(".zip.part")
    digest = hashlib.sha256()
    size = 0
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response, partial.open("wb") as out:
            while chunk := response.read(CHUNK):
                digest.update(chunk)
                out.write(chunk)
                size += len(chunk)
            etag = response.headers.get("ETag")
            last_modified = response.headers.get("Last-Modified")
    except urllib.error.HTTPError as error:
        partial.unlink(missing_ok=True)
        if error.code == 304 and previous:
            return DownloadResult(DownloadRecord(**previous), changed=False)
        raise

    partial.replace(archive)
    json_files = extract_archive(archive, directory / key)
    record = DownloadRecord(
        dataset=key, url=url, archive_sha256=digest.hexdigest(), archive_bytes=size, etag=etag,
        last_modified=last_modified, downloaded_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        json_files=json_files,
    )
    manifest[key] = asdict(record)
    _save_manifest(directory, manifest)
    return DownloadResult(record, changed=True)


def extract_archive(archive: Path, target: Path) -> int:
    """Extracts *.json and *.txt files into `target` (replacing it). Returns the JSON file count."""
    staging = target.with_name(target.name + ".extracting")
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True)
    count = 0
    try:
        with zipfile.ZipFile(archive) as zf:
            for member in zf.infolist():
                if member.is_dir():
                    continue
                name = member.filename
                if not SAFE_MEMBER.match(name):
                    raise UnsafeArchiveError(f"unexpected archive member {name!r}")
                destination = (staging / name).resolve()
                if destination.parent != staging.resolve():
                    raise UnsafeArchiveError(f"archive member {name!r} escapes the target directory")
                with zf.open(member) as source, destination.open("wb") as out:
                    shutil.copyfileobj(source, out, CHUNK)
                count += name.endswith(".json")
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    if target.exists():
        shutil.rmtree(target)
    staging.rename(target)
    return count
