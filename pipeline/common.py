"""Shared constants and pure helpers. Standard library only."""

from __future__ import annotations

import gzip
import json
import math
import re
import unicodedata
from pathlib import Path

RELEASE = "2026-11-18.0"
BBOX = (-122.52, 37.703, -122.35, 37.817)

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
WORK_DIR = RAW_DIR / "work"
OUT_DIR = ROOT / "web" / "public" / "data" / RELEASE

EARTH_RADIUS_M = 6_371_008.8

SUFFIXES = {
    "STREET": "ST",
    "AVENUE": "AVE",
    "AV": "AVE",
    "BOULEVARD": "BLVD",
    "DRIVE": "DR",
    "ROAD": "RD",
    "COURT": "CT",
    "PLACE": "PL",
    "LANE": "LN",
    "TERRACE": "TER",
    "CIRCLE": "CIR",
    "HIGHWAY": "HWY",
    "ALLEY": "ALY",
    "PLAZA": "PLZ",
}
SHORT_SUFFIXES = set(SUFFIXES.values()) | {"WAY"}


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(a)))


def _words(text: str) -> list[str]:
    decomposed = unicodedata.normalize("NFKD", text)
    plain = "".join(c for c in decomposed if not unicodedata.combining(c)).upper()
    plain = re.sub(r"['’.]", "", plain).replace("&", " AND ")
    return re.sub(r"[^A-Z0-9]+", " ", plain).split()


def _ordinal(number: int) -> str:
    if 10 <= number % 100 <= 20:
        return f"{number}TH"
    return f"{number}{ {1: 'ST', 2: 'ND', 3: 'RD'}.get(number % 10, 'TH') }"


def normalize_street(street: str) -> str:
    words = _words(street)
    if not words:
        return ""
    if words[0] == "DOCTOR":
        words[0] = "DR"
    if len(words) > 1:
        words[-1] = SUFFIXES.get(words[-1], words[-1])
    for i, word in enumerate(words):
        if re.fullmatch(r"0\d*(ST|ND|RD|TH)", word):
            words[i] = word.lstrip("0")
        elif word.isdigit() and i + 1 < len(words) and words[i + 1] in SHORT_SUFFIXES:
            words[i] = _ordinal(int(word))
    return " ".join(words)


def normalize_name(name: str) -> str:
    words = _words(name)
    if len(words) > 1 and words[0] == "THE":
        words = words[1:]
    return " ".join(words)


def address_shard(street: str) -> str:
    """Shard key for an already-normalized street name."""
    return (street[:2].replace(" ", "_") + "__")[:2]


def name_shard(normalized_name: str) -> str:
    first = normalized_name[:1]
    return first if re.fullmatch(r"[A-Z0-9]", first) else "_"


def write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    path.write_text(text, encoding="utf-8")


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def gzip_size(path: Path) -> int:
    return len(gzip.compress(path.read_bytes(), compresslevel=9, mtime=0))


def write_stats(stage: str, stats: dict) -> None:
    write_json(WORK_DIR / f"{stage}.json", stats)
    print(f"[{stage}] {json.dumps(stats)}")
