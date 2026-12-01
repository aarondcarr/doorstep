"""Write places.json: errand places, filtered, deduped and snapped to the graph."""

from __future__ import annotations

from collections import Counter

from shapely.geometry import Point

from common import OUT_DIR, WORK_DIR, write_json, write_stats
from geo import datasets, load_boundary, name_of, rows
from graph_core import decode_graph
from place_rules import MAX_SNAP_M, NodeGrid, dedupe, drop_reason, errand_for

COLUMNS = ["id", "names", "taxonomy", "confidence", "operating_status", "addresses", "sources", "geometry"]


def main() -> None:
    graph = decode_graph((OUT_DIR / "graph.bin").read_bytes())
    grid = NodeGrid(graph["lon"], graph["lat"])
    boundary = load_boundary()

    dropped: Counter = Counter()
    excluded_names: dict[str, list[str]] = {}
    candidates = []
    taxonomy_seen: Counter = Counter()
    for row in rows("place", COLUMNS):
        category = (row["taxonomy"] or {}).get("primary")
        taxonomy_seen[category] += 1
        errand = errand_for(category, name_of(row))
        if not errand:
            continue
        point = row["geometry"]
        place = {
            "id": row["id"],
            "name": name_of(row),
            "errand": errand,
            "category": category,
            "lon": round(point.x, 6),
            "lat": round(point.y, 6),
            "confidence": row["confidence"],
            "operating_status": row["operating_status"],
            "sources": datasets(row),
            "address": ((row["addresses"] or [{}])[0] or {}).get("freeform"),
        }
        reason = drop_reason(place, boundary.contains(Point(point.x, point.y)))
        if reason:
            dropped[reason] += 1
            if reason in ("corporateName", "liquorOrSmokeShop", "florist", "dryCleaner"):
                excluded_names.setdefault(f"{reason}:{errand}", []).append(place["name"])
        else:
            candidates.append(place)

    unique = dedupe(candidates)
    dropped["duplicate"] = len(candidates) - len(unique)

    places = []
    null_status = 0
    for place in unique:
        snapped = grid.nearest(place["lon"], place["lat"])
        if snapped is None or snapped[1] > MAX_SNAP_M:
            dropped["noStreetWithin150m"] += 1
            continue
        null_status += place.pop("operating_status") is None
        place["node"], place["snapMeters"] = snapped[0], round(snapped[1], 1)
        place["confidence"] = round(place["confidence"], 3)
        places.append(place)

    places.sort(key=lambda p: (p["errand"], p["lat"], p["lon"], p["id"]))
    write_json(OUT_DIR / "places.json", {"places": places})
    # The tests check ERRANDS against the categories that really occur.
    write_json(WORK_DIR / "taxonomy.json", {k: v for k, v in taxonomy_seen.items() if k})
    # For review: every place a name rule removed.
    write_json(WORK_DIR / "excluded-names.json", {k: sorted(v) for k, v in sorted(excluded_names.items())})
    write_stats(
        "places",
        {"kept": len(places), "keptWithNullStatus": null_status, "dropped": dict(dropped)},
    )


if __name__ == "__main__":
    main()
