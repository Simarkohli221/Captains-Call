"""Strict parser for Cricsheet JSON match files (data_version 1.x).

The structure handled here was taken from real files, not from assumptions;
see docs/data-pipeline.md. Anything the importer relies on is validated, and a
file that does not satisfy it raises MalformedMatchError (broken data) or
UnsupportedMatchError (valid data outside the supported scope) so the import
can report it and continue with the next file.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any

SUPPORTED_MATCH_TYPES = frozenset({"T20", "IT20"})
EXTRAS_KEYS = ("wides", "noballs", "byes", "legbyes", "penalty")
GENDERS = frozenset({"male", "female"})
TEAM_TYPES = frozenset({"international", "club"})


class MatchFileError(Exception):
    """Base class for a match file that cannot be imported."""


class MalformedMatchError(MatchFileError):
    """The file is not valid Cricsheet JSON or is internally inconsistent."""


class UnsupportedMatchError(MatchFileError):
    """The file is valid but outside the supported scope (e.g. not a T20)."""


@dataclass(frozen=True)
class Wicket:
    player_out: str
    kind: str


@dataclass(frozen=True)
class Delivery:
    innings: int          # 1-based innings index within the match (super overs included)
    over: int             # 0-based, as in Cricsheet
    ball: int             # 1-based position in the over, wides/no-balls included
    batter: str
    bowler: str
    non_striker: str
    batter_runs: int
    extras: int
    wides: int
    noballs: int
    byes: int
    legbyes: int
    penalty: int
    non_boundary: bool
    is_super_over: bool
    wickets: tuple[Wicket, ...] = ()

    @property
    def total_runs(self) -> int:
        return self.batter_runs + self.extras


@dataclass(frozen=True)
class Innings:
    number: int
    batting_team: str
    bowling_team: str
    is_super_over: bool
    deliveries: tuple[Delivery, ...]


@dataclass(frozen=True)
class Match:
    external_id: str
    sha256: str
    data_version: str
    created: date | None
    revision: int | None
    match_type: str
    gender: str
    team_type: str
    teams: tuple[str, str]
    dates: tuple[date, ...]
    season: str
    competition: str | None
    venue: str | None
    city: str | None
    status: str                     # 'completed' or 'no_result'
    squads: dict[str, tuple[str, ...]]
    registry: dict[str, str]        # name as recorded in this file -> registry id
    innings: tuple[Innings, ...] = field(default_factory=tuple)

    @property
    def match_date(self) -> date:
        return self.dates[0]

    def participants(self) -> set[str]:
        """Names of everyone who played: squads plus anyone in the deliveries."""
        names = {name for squad in self.squads.values() for name in squad}
        for innings in self.innings:
            for d in innings.deliveries:
                names.update((d.batter, d.bowler, d.non_striker))
                names.update(w.player_out for w in d.wickets)
        return names


def sha256_bytes(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def parse_file(path: Path) -> Match:
    return parse_bytes(path.read_bytes(), external_id=path.stem)


def parse_bytes(raw: bytes, external_id: str) -> Match:
    try:
        document = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise MalformedMatchError(f"not valid UTF-8 JSON: {error}") from error
    return parse_document(document, external_id=external_id, sha256=sha256_bytes(raw))


# ── Validation helpers ───────────────────────────────────────────────────────

def _require(condition: bool, message: str) -> None:
    if not condition:
        raise MalformedMatchError(message)


def _obj(value: Any, where: str) -> dict[str, Any]:
    _require(isinstance(value, dict), f"{where} must be an object")
    return value


def _list(value: Any, where: str) -> list[Any]:
    _require(isinstance(value, list), f"{where} must be an array")
    return value


def _text(value: Any, where: str) -> str:
    _require(isinstance(value, str) and value.strip() != "", f"{where} must be a non-empty string")
    return value


def _count(value: Any, where: str) -> int:
    # bool is a subclass of int; reject it explicitly.
    _require(isinstance(value, int) and not isinstance(value, bool) and value >= 0,
             f"{where} must be a non-negative integer")
    return value


def _iso_date(value: Any, where: str) -> date:
    text = _text(value, where)
    try:
        return date.fromisoformat(text)
    except ValueError as error:
        raise MalformedMatchError(f"{where} is not an ISO date: {text!r}") from error


# ── Document parsing ─────────────────────────────────────────────────────────

def parse_document(document: Any, external_id: str, sha256: str) -> Match:
    root = _obj(document, "document")
    meta = _obj(root.get("meta"), "meta")
    info = _obj(root.get("info"), "info")
    raw_innings = _list(root.get("innings"), "innings")

    match_type = _text(info.get("match_type"), "info.match_type")
    if match_type not in SUPPORTED_MATCH_TYPES:
        raise UnsupportedMatchError(f"match_type {match_type!r} is not a T20 match")
    balls_per_over = info.get("balls_per_over", 6)
    if balls_per_over != 6:
        raise UnsupportedMatchError(f"balls_per_over {balls_per_over!r} is not supported")

    gender = _text(info.get("gender"), "info.gender")
    _require(gender in GENDERS, f"info.gender {gender!r} is not recognised")
    team_type = _text(info.get("team_type"), "info.team_type")
    _require(team_type in TEAM_TYPES, f"info.team_type {team_type!r} is not recognised")

    teams_raw = _list(info.get("teams"), "info.teams")
    _require(len(teams_raw) == 2, "info.teams must list exactly two teams")
    teams = (_text(teams_raw[0], "info.teams[0]"), _text(teams_raw[1], "info.teams[1]"))
    _require(teams[0] != teams[1], "info.teams must be two different teams")

    dates_raw = _list(info.get("dates"), "info.dates")
    _require(len(dates_raw) > 0, "info.dates is empty")
    dates = tuple(_iso_date(value, "info.dates[]") for value in dates_raw)

    season = info.get("season")
    _require(isinstance(season, (str, int)) and not isinstance(season, bool) and str(season).strip() != "",
             "info.season must be a string or integer")

    event = info.get("event")
    competition = None
    if event is not None:
        competition = _text(_obj(event, "info.event").get("name"), "info.event.name")

    registry = _registry(info)
    squads = _squads(info, teams, registry)
    status = _status(info)

    innings: list[Innings] = []
    for index, raw in enumerate(raw_innings, start=1):
        innings.append(_innings(raw, index, teams, registry))

    revision = meta.get("revision")
    created = meta.get("created")
    return Match(
        external_id=external_id,
        sha256=sha256,
        data_version=_text(meta.get("data_version"), "meta.data_version"),
        created=_iso_date(created, "meta.created") if created is not None else None,
        revision=_count(revision, "meta.revision") if revision is not None else None,
        match_type=match_type,
        gender=gender,
        team_type=team_type,
        teams=teams,
        dates=dates,
        season=str(season),
        competition=competition,
        venue=_optional_text(info.get("venue"), "info.venue"),
        city=_optional_text(info.get("city"), "info.city"),
        status=status,
        squads=squads,
        registry=registry,
        innings=tuple(innings),
    )


def _optional_text(value: Any, where: str) -> str | None:
    return None if value is None else _text(value, where)


def _registry(info: dict[str, Any]) -> dict[str, str]:
    people = _obj(_obj(info.get("registry"), "info.registry").get("people"), "info.registry.people")
    registry: dict[str, str] = {}
    for name, identifier in people.items():
        _text(name, "info.registry.people key")
        registry[name] = _text(identifier, f"info.registry.people[{name!r}]")
    return registry


def _squads(info: dict[str, Any], teams: tuple[str, str], registry: dict[str, str]) -> dict[str, tuple[str, ...]]:
    players = _obj(info.get("players"), "info.players")
    squads: dict[str, tuple[str, ...]] = {}
    for team, names in players.items():
        _require(team in teams, f"info.players has unknown team {team!r}")
        squad = tuple(_text(name, f"info.players[{team!r}][]") for name in _list(names, f"info.players[{team!r}]"))
        _require(len(set(squad)) == len(squad), f"info.players[{team!r}] lists a player twice")
        for name in squad:
            _require(name in registry, f"player {name!r} is missing from info.registry.people")
        squads[team] = squad
    # One name in both squads maps to a single registry id, so deliveries recorded
    # under that name cannot be attributed to the right person (seen in real data).
    shared = set.intersection(*(set(s) for s in squads.values())) if len(squads) == 2 else set()
    _require(not shared, f"player name(s) {sorted(shared)} appear in both squads; deliveries are ambiguous")
    return squads


def _status(info: dict[str, Any]) -> str:
    outcome = _obj(info.get("outcome"), "info.outcome")
    if "winner" in outcome:
        return "completed"
    result = outcome.get("result")
    if result == "no result":
        return "no_result"
    if result == "tie":
        return "completed"
    raise MalformedMatchError(f"info.outcome is not recognised: {outcome!r}")


def _innings(raw: Any, number: int, teams: tuple[str, str], registry: dict[str, str]) -> Innings:
    where = f"innings[{number - 1}]"
    obj = _obj(raw, where)
    batting_team = _text(obj.get("team"), f"{where}.team")
    _require(batting_team in teams, f"{where}.team {batting_team!r} is not one of the match teams")
    bowling_team = teams[1] if batting_team == teams[0] else teams[0]
    super_over = obj.get("super_over", False)
    _require(isinstance(super_over, bool), f"{where}.super_over must be a boolean")

    deliveries: list[Delivery] = []
    seen_overs: set[int] = set()
    for over_index, raw_over in enumerate(_list(obj.get("overs", []), f"{where}.overs")):
        over_where = f"{where}.overs[{over_index}]"
        over_obj = _obj(raw_over, over_where)
        over = _count(over_obj.get("over"), f"{over_where}.over")
        _require(over not in seen_overs, f"{over_where}: over {over} appears twice")
        seen_overs.add(over)
        for ball, raw_delivery in enumerate(_list(over_obj.get("deliveries"), f"{over_where}.deliveries"), start=1):
            deliveries.append(_delivery(raw_delivery, f"{over_where}.deliveries[{ball - 1}]",
                                        number, over, ball, super_over, registry))
    return Innings(number, batting_team, bowling_team, super_over, tuple(deliveries))


def _player(value: Any, where: str, registry: dict[str, str]) -> str:
    name = _text(value, where)
    _require(name in registry, f"{where}: {name!r} is missing from info.registry.people")
    return name


def _delivery(raw: Any, where: str, innings: int, over: int, ball: int,
              super_over: bool, registry: dict[str, str]) -> Delivery:
    obj = _obj(raw, where)
    runs = _obj(obj.get("runs"), f"{where}.runs")
    batter_runs = _count(runs.get("batter"), f"{where}.runs.batter")
    extras_total = _count(runs.get("extras"), f"{where}.runs.extras")
    total = _count(runs.get("total"), f"{where}.runs.total")
    _require(total == batter_runs + extras_total, f"{where}: runs.total != runs.batter + runs.extras")
    non_boundary = runs.get("non_boundary", False)
    _require(isinstance(non_boundary, bool), f"{where}.runs.non_boundary must be a boolean")

    extras_obj = _obj(obj.get("extras", {}), f"{where}.extras")
    unknown = set(extras_obj) - set(EXTRAS_KEYS)
    _require(not unknown, f"{where}.extras has unknown keys {sorted(unknown)}")
    extras = {key: _count(extras_obj.get(key, 0), f"{where}.extras.{key}") for key in EXTRAS_KEYS}
    _require(sum(extras.values()) == extras_total, f"{where}: extras breakdown does not sum to runs.extras")

    wickets = []
    for index, raw_wicket in enumerate(_list(obj.get("wickets", []), f"{where}.wickets")):
        wicket = _obj(raw_wicket, f"{where}.wickets[{index}]")
        wickets.append(Wicket(
            player_out=_player(wicket.get("player_out"), f"{where}.wickets[{index}].player_out", registry),
            kind=_text(wicket.get("kind"), f"{where}.wickets[{index}].kind"),
        ))

    return Delivery(
        innings=innings,
        over=over,
        ball=ball,
        batter=_player(obj.get("batter"), f"{where}.batter", registry),
        bowler=_player(obj.get("bowler"), f"{where}.bowler", registry),
        non_striker=_player(obj.get("non_striker"), f"{where}.non_striker", registry),
        batter_runs=batter_runs,
        extras=extras_total,
        non_boundary=non_boundary,
        is_super_over=super_over,
        wickets=tuple(wickets),
        **extras,
    )
