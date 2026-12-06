"""Turns a parsed Match into the row shapes stored in PostgreSQL.

Player identity is the Cricsheet registry id only: names are not unique
(e.g. four different people recorded as "Rashid Khan") and a person's name can
change between files (e.g. "KH Brunt" -> "KH Sciver-Brunt"). Rows here refer to
players by registry id; the importer maps those ids to players.id UUIDs.
Officials listed in the registry are never turned into players.
"""

from __future__ import annotations

from dataclasses import dataclass

from .parser import EXTRAS_KEYS, Delivery, MalformedMatchError, Match


@dataclass(frozen=True)
class PlayerRow:
    registry_id: str
    name: str


@dataclass(frozen=True)
class MatchPlayerRow:
    registry_id: str
    team: str
    source_name: str


@dataclass(frozen=True)
class DeliveryRow:
    innings: int
    over_number: int
    ball_number: int
    batting_team: str
    bowling_team: str
    batter_id: str
    bowler_id: str
    non_striker_id: str
    batter_runs: int
    extra_runs: int
    extras_type: str | None
    wides: int
    noballs: int
    byes: int
    legbyes: int
    penalty: int
    non_boundary: bool
    is_super_over: bool
    is_wicket: bool
    wicket_kind: str | None
    dismissed_player_id: str | None


@dataclass(frozen=True)
class WicketRow:
    innings: int
    over_number: int
    ball_number: int
    wicket_number: int
    player_out_id: str
    kind: str


@dataclass(frozen=True)
class NormalizedMatch:
    match: Match
    players: tuple[PlayerRow, ...]
    match_players: tuple[MatchPlayerRow, ...]
    deliveries: tuple[DeliveryRow, ...]
    wickets: tuple[WicketRow, ...]


def primary_extras_type(delivery: Delivery) -> str | None:
    """The single extras_type kept for compatibility: wides, then no-balls, then the rest."""
    for key in EXTRAS_KEYS:
        if getattr(delivery, key) > 0:
            return key
    return None


def normalize(match: Match) -> NormalizedMatch:
    registry = match.registry
    players = tuple(sorted(
        (PlayerRow(registry[name], name) for name in match.participants()),
        key=lambda row: row.registry_id,
    ))
    # Two different source names for one registry id inside one file would be a data error.
    ids = [row.registry_id for row in players]
    if len(ids) != len(set(ids)):
        raise MalformedMatchError("two player names in one file map to the same registry id")

    match_players = tuple(
        MatchPlayerRow(registry[name], team, name)
        for team, squad in match.squads.items()
        for name in squad
    )

    deliveries: list[DeliveryRow] = []
    wickets: list[WicketRow] = []
    for innings in match.innings:
        for d in innings.deliveries:
            first = d.wickets[0] if d.wickets else None
            deliveries.append(DeliveryRow(
                innings=d.innings,
                over_number=d.over,
                ball_number=d.ball,
                batting_team=innings.batting_team,
                bowling_team=innings.bowling_team,
                batter_id=registry[d.batter],
                bowler_id=registry[d.bowler],
                non_striker_id=registry[d.non_striker],
                batter_runs=d.batter_runs,
                extra_runs=d.extras,
                extras_type=primary_extras_type(d),
                wides=d.wides,
                noballs=d.noballs,
                byes=d.byes,
                legbyes=d.legbyes,
                penalty=d.penalty,
                non_boundary=d.non_boundary,
                is_super_over=d.is_super_over,
                is_wicket=first is not None,
                wicket_kind=first.kind if first else None,
                dismissed_player_id=registry[first.player_out] if first else None,
            ))
            for number, wicket in enumerate(d.wickets, start=1):
                wickets.append(WicketRow(d.innings, d.over, d.ball, number, registry[wicket.player_out], wicket.kind))

    return NormalizedMatch(match, players, match_players, tuple(deliveries), tuple(wickets))
