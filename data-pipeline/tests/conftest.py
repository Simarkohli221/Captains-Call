"""Shared fixtures. Real Cricsheet files live in tests/fixtures/cricsheet (ODC-BY)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from captains_call_pipeline.cricsheet.parser import Match, parse_file

FIXTURES = Path(__file__).parent / "fixtures" / "cricsheet"

FINAL_2022 = "1298179"        # Men's T20 World Cup final, Pakistan v England, MCG
SUPER_OVER = "1082625"        # IPL 2017, Gujarat Lions v Mumbai Indians, super over
MULTI_WICKET = "1536623"      # one delivery: 'bowled' + 'timed out'
PENALTY = "682911"            # penalty runs, 5 wides, retired hurt
NOBALL_BYES = "1549201"       # no-ball plus byes, retired hurt
NO_RESULT = "1359519"         # IPL 2023 no result after one innings
WIDE_WITH_RUN = "423788"      # super over with a wide carrying a batter run (source anomaly)
NON_BOUNDARY = "1119542"      # a six recorded with non_boundary: true


def fixture_path(match_id: str) -> Path:
    return FIXTURES / f"{match_id}.json"


def load_match(match_id: str) -> Match:
    return parse_file(fixture_path(match_id))


def fixture_document(match_id: str) -> dict:
    return json.loads(fixture_path(match_id).read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def all_fixture_ids() -> list[str]:
    return sorted(p.stem for p in FIXTURES.glob("*.json"))
