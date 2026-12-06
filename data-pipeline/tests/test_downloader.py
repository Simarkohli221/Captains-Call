import io
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from captains_call_pipeline.cricsheet import downloader
from captains_call_pipeline.cricsheet.downloader import UnsafeArchiveError, download_dataset, extract_archive

from .conftest import FINAL_2022, fixture_path


def _zip(members: dict[str, bytes]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        for name, data in members.items():
            zf.writestr(name, data)
    return buffer.getvalue()


def test_extracts_json_and_replaces_previous_files(tmp_path):
    archive = tmp_path / "a.zip"
    archive.write_bytes(_zip({f"{FINAL_2022}.json": fixture_path(FINAL_2022).read_bytes(), "README.txt": b"x"}))
    target = tmp_path / "t20s"
    target.mkdir()
    (target / "stale.json").write_text("{}")
    assert extract_archive(archive, target) == 1
    assert sorted(p.name for p in target.iterdir()) == ["1298179.json", "README.txt"]


@pytest.mark.parametrize("name", ["../evil.json", "/abs.json", "sub/dir.json", "run.exe", "..\\evil.json"])
def test_rejects_unsafe_members_and_keeps_existing_files(tmp_path, name):
    archive = tmp_path / "a.zip"
    archive.write_bytes(_zip({"ok.json": b"{}", name: b"{}"}))
    target = tmp_path / "t20s"
    target.mkdir()
    (target / "existing.json").write_text("{}")
    with pytest.raises(UnsafeArchiveError):
        extract_archive(archive, target)
    assert [p.name for p in target.iterdir()] == ["existing.json"]
    assert not (tmp_path / "evil.json").exists()


class _Handler(BaseHTTPRequestHandler):
    body = b""
    requests: list[dict] = []

    def do_GET(self):  # noqa: N802
        _Handler.requests.append(dict(self.headers))
        if self.headers.get("If-None-Match") == '"v1"':
            self.send_response(304)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("ETag", '"v1"')
        self.send_header("Last-Modified", "Mon, 01 Dec 2026 00:00:00 GMT")
        self.send_header("Content-Length", str(len(self.body)))
        self.end_headers()
        self.wfile.write(self.body)

    def log_message(self, *args):
        pass


def test_conditional_download(tmp_path, monkeypatch):
    _Handler.body = _zip({f"{FINAL_2022}.json": fixture_path(FINAL_2022).read_bytes()})
    _Handler.requests = []
    server = HTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        monkeypatch.setattr(downloader, "archive_url", lambda key: f"http://127.0.0.1:{server.server_port}/{key}.zip")
        first = download_dataset("t20s", tmp_path)
        assert first.changed and first.record.json_files == 1 and len(first.record.archive_sha256) == 64
        assert (tmp_path / "t20s" / f"{FINAL_2022}.json").is_file()
        second = download_dataset("t20s", tmp_path)
        assert not second.changed
        assert second.record.archive_sha256 == first.record.archive_sha256
        assert _Handler.requests[1].get("If-None-Match") == '"v1"'
    finally:
        server.shutdown()


def test_unknown_dataset_is_rejected(tmp_path):
    with pytest.raises(ValueError, match="Unknown Cricsheet T20 dataset"):
        download_dataset("hnd", tmp_path)
