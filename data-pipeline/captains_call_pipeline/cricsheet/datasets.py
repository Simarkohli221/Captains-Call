"""Cricsheet T20 archives.

Keys and descriptions as listed on https://cricsheet.org/downloads/ (checked
2026-12). Each archive is served at https://cricsheet.org/downloads/<key>_json.zip.
The Hundred ('hnd') is deliberately absent: it is not a T20 format.
"""

from __future__ import annotations

BASE_URL = "https://cricsheet.org/downloads"

T20_DATASETS: dict[str, str] = {
    "t20s": "T20 internationals (men's and women's)",
    "it20s": "Non-official T20 internationals",
    "ipl": "Indian Premier League",
    "wpl": "Women's Premier League",
    "bbl": "Big Bash League",
    "wbb": "Women's Big Bash League",
    "bpl": "Bangladesh Premier League",
    "cpl": "Caribbean Premier League",
    "ilt": "International League T20",
    "lpl": "Lanka Premier League",
    "mlc": "Major League Cricket",
    "ntb": "T20 Blast (England)",
    "psl": "Pakistan Super League",
    "sat": "SA20",
    "sma": "Syed Mushtaq Ali Trophy",
}


def archive_url(key: str) -> str:
    validate_dataset(key)
    return f"{BASE_URL}/{key}_json.zip"


def validate_dataset(key: str) -> str:
    if key not in T20_DATASETS:
        known = ", ".join(sorted(T20_DATASETS))
        raise ValueError(f"Unknown Cricsheet T20 dataset '{key}'. Known keys: {known}")
    return key
