"""San Francisco boundary: mainland only, buffered 300 m. Starts meta.json.

PLAN §6 asks for the "San Francisco" locality, but the bbox extract of
division_area has no locality of that name. SF is a consolidated city-county, so
the county is the same jurisdiction: this uses subtype=county, class=land (the
maritime sibling covers the water) and keeps only the largest polygon, the
mainland. That drops the islands, including Treasure Island.
"""

from __future__ import annotations

from datetime import datetime, timezone

from common import BBOX, OUT_DIR, RAW_DIR, RELEASE, write_json, write_stats
from geo import geojson, name_of, rows, to_degrees, to_meters

BUFFER_M = 300


def main() -> None:
    matches = [
        row
        for row in rows("division_area", ["names", "subtype", "class", "region", "geometry"])
        if row["subtype"] == "county"
        and row["class"] == "land"
        and row["region"] == "US-CA"
        and name_of(row) == "San Francisco"
    ]
    if len(matches) != 1:
        raise SystemExit(f"expected one San Francisco county land area, found {len(matches)}")
    geometry = matches[0]["geometry"]
    parts = list(getattr(geometry, "geoms", [geometry]))
    mainland = max(parts, key=lambda part: part.area)
    buffered = to_degrees(to_meters(mainland).buffer(BUFFER_M).simplify(10))

    release_file = RAW_DIR / "release.txt"
    write_json(
        OUT_DIR / "meta.json",
        {
            "release": RELEASE,
            "releaseUsed": release_file.read_text().strip() if release_file.exists() else "unknown",
            "bbox": list(BBOX),
            "builtAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "counts": {},
            "boundary": geojson(buffered),
        },
    )
    write_stats("boundary", {"parts": len(parts)})


if __name__ == "__main__":
    main()
