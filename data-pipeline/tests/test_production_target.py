"""--production mode: hosted targets only, and the URL comes only from backend/.env.production."""

from __future__ import annotations

import pytest

from captains_call_pipeline import cli, config as config_module
from captains_call_pipeline.database.production_target import (
    ProductionTargetError,
    assert_production_target,
    is_local_hostname,
    production_target_problems,
)

HOSTED = "postgresql://app:secret@ep-example-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require"


def test_hosted_tls_target_is_accepted():
    assert production_target_problems(HOSTED) == []
    assert production_target_problems(HOSTED + "&channel_binding=require") == []


@pytest.mark.parametrize("host", ["localhost", "127.0.0.1", "[::1]", "0.0.0.0", "db.localhost", "pc.local"])
def test_local_hosts_are_refused(host):
    problems = production_target_problems(f"postgresql://app:secret@{host}:5432/captains_call?sslmode=require")
    assert any("local address" in p for p in problems)


def test_socket_test_database_and_plaintext_are_refused():
    assert any("local address" in p for p in production_target_problems("postgresql://app@/db?host=/tmp&sslmode=require"))
    assert any("test database" in p for p in production_target_problems(HOSTED.replace("/neondb", "/captains_call_test")))
    assert any("TLS" in p for p in production_target_problems(HOSTED.replace("?sslmode=require", "")))
    assert any("TLS" in p for p in production_target_problems(HOSTED.replace("sslmode=require", "sslmode=prefer")))
    assert production_target_problems(None) and production_target_problems("mysql://x@host/db")
    assert is_local_hostname("LOCALHOST") and not is_local_hostname("ep-example.neon.tech")


def test_error_never_contains_the_password():
    with pytest.raises(ProductionTargetError) as raised:
        assert_production_target("postgresql://app:topsecret@localhost/captains_call")
    assert "topsecret" not in str(raised.value)


def test_production_config_ignores_environment_and_local_env_files(tmp_path, monkeypatch):
    production_file = tmp_path / ".env.production"
    monkeypatch.setattr(config_module, "PRODUCTION_ENV_FILE", production_file)
    monkeypatch.setenv("DATABASE_URL", "postgresql://app:pw@localhost/captains_call")

    missing = config_module.load_config(production=True)
    assert missing.database_url is None and missing.test_database_url is None

    production_file.write_text(f"DATABASE_URL={HOSTED}\n", encoding="utf-8")
    loaded = config_module.load_config(production=True)
    assert loaded.database_url == HOSTED
    assert loaded.database_url_source == "backend/.env.production"
    # Without --production the environment variable still wins, as before.
    assert config_module.load_config().database_url == "postgresql://app:pw@localhost/captains_call"


def test_cli_refuses_local_target_before_connecting(tmp_path, monkeypatch, capsys):
    production_file = tmp_path / ".env.production"
    production_file.write_text("DATABASE_URL=postgresql://app:pw@localhost/captains_call?sslmode=require\n", encoding="utf-8")
    monkeypatch.setattr(config_module, "PRODUCTION_ENV_FILE", production_file)
    monkeypatch.setattr(cli, "connect", lambda url: pytest.fail("must not connect"))

    assert cli.main(["--production", "summary", "--format", "t20"]) == 1
    assert "local address" in capsys.readouterr().err
