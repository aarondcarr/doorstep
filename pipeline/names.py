"""Write the place-name search index: names/<shard>.json and names/park-areas.json."""

from __future__ import annotations

import shutil

from common import OUT_DIR, write_json, write_stats
from geo import load_boundary, name_of, rows
from parks import KINDS
from place_rules import CLOSED
from shards import shard_names, shard_park_areas


def main() -> None:
    boundary = load_boundary()
    records = []
    for row in rows("place", ["names", "taxonomy", "confidence", "operating_status", "geometry"]):
        point = row["geometry"]
        if row["operating_status"] in CLOSED or not boundary.contains(point):
            continue
        category = (row["taxonomy"] or {}).get("primary")
        records.append((name_of(row), category, row["confidence"] or 0, point.x, point.y))

    # Park point places are often misplaced, so search also gets the polygons.
    areas = []
    for row in rows("land_use", ["subtype", "class", "names", "geometry"]):
        errand = KINDS.get((row["subtype"], row["class"]))
        name = name_of(row)
        geometry = row["geometry"]
        if not errand or not name or geometry.geom_type not in ("Polygon", "MultiPolygon"):
            continue
        point = geometry.representative_point()
        if boundary.contains(point):
            areas.append((name, errand, geometry.area, point.x, point.y))
    park_areas = shard_park_areas(areas)

    shards = shard_names(records)
    target = OUT_DIR / "names"
    shutil.rmtree(target, ignore_errors=True)
    for key, entries in shards.items():
        write_json(target / f"{key}.json", entries)
    write_json(target / "park-areas.json", park_areas)
    write_json(
        target / "index.json",
        {"shards": {k: len(v) for k, v in sorted(shards.items())}, "parkAreas": len(park_areas)},
    )
    write_stats(
        "names",
        {"candidates": len(records), "kept": sum(map(len, shards.values())), "parkAreas": len(park_areas)},
    )


if __name__ == "__main__":
    main()
