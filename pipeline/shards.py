"""Grouping rules for the address and place-name indexes. Standard library only."""

from __future__ import annotations

import re
from collections import Counter

from common import address_shard, name_shard, normalize_name, normalize_street

NAME_MIN_CONFIDENCE = 0.7


def shard_addresses(records) -> tuple[dict[str, list], Counter]:
    """records: (number, street, lon, lat). Dedupes on (number, street)."""
    shards: dict[str, list] = {}
    seen: set[tuple[str, str]] = set()
    dropped: Counter = Counter()
    for number, street, lon, lat in records:
        # Overture writes lettered numbers as "123 A"; people type "123A".
        number = re.sub(r"\s+(?=[A-Z]$)", "", (number or "").strip().upper())
        street = normalize_street(street or "")
        if not number or not street:
            dropped["missingNumberOrStreet"] += 1
        elif (number, street) in seen:
            dropped["duplicate"] += 1
        else:
            seen.add((number, street))
            shards.setdefault(address_shard(street), []).append([number, street, round(lon, 5), round(lat, 5)])
    for entries in shards.values():
        entries.sort(key=lambda e: (e[1], len(e[0]), e[0]))
    return shards, dropped


def shard_names(records) -> dict[str, list]:
    """records: (name, category, confidence, lon, lat), already filtered to open places."""
    shards: dict[str, list] = {}
    seen: set[tuple[str, float, float]] = set()
    # Most confident first: search uses file order to break ties.
    for name, category, confidence, lon, lat in sorted(records, key=lambda r: (-r[2], r[0] or "", r[3], r[4])):
        if confidence < NAME_MIN_CONFIDENCE or not name:
            continue
        normalized = normalize_name(name)
        if not normalized:
            continue
        key = (normalized, round(lon, 3), round(lat, 3))
        if key in seen:
            continue
        seen.add(key)
        shards.setdefault(name_shard(normalized), []).append([name, category or "", round(lon, 5), round(lat, 5)])
    return shards


def shard_park_areas(records) -> list[list]:
    """records: (name, errand, area, lon, lat) of named park polygons.

    One row per name, keeping the largest polygon, largest first (search uses
    file order to break ties).
    """
    rows: list[list] = []
    seen: set[str] = set()
    for name, errand, _area, lon, lat in sorted(records, key=lambda r: (-r[2], r[0], r[3], r[4])):
        normalized = normalize_name(name)
        if not normalized or normalized in seen:
            continue
        seen.add(normalized)
        rows.append([name, errand, round(lon, 5), round(lat, 5)])
    return rows
