"""Build graph.bin and edges-geom.bin from Overture transportation segments.

Slopes come from the elevation crop that dem.py writes.
"""

from __future__ import annotations

from common import OUT_DIR, write_stats
from dem import load_sampler
from geo import name_of, rows
from graph_core import (
    FLAG_STEPS,
    Segment,
    assemble,
    encode_geometry,
    encode_graph,
    grade_graph,
    is_walkable,
    largest_component,
    split_segment,
)

COLUMNS = ["id", "subtype", "class", "subclass", "names", "connectors", "access_restrictions", "road_flags", "geometry"]


def to_segment(row: dict) -> Segment:
    return Segment(
        id=row["id"],
        subtype=row["subtype"],
        road_class=row["class"],
        subclass=row["subclass"],
        name=name_of(row),
        points=[(x, y) for x, y, *_ in row["geometry"].coords],
        connectors=[(c["connector_id"], c["at"]) for c in row["connectors"] or []],
        access_restrictions=row["access_restrictions"],
        road_flags=row["road_flags"],
    )


def main() -> None:
    edges = []
    dropped = {"notWalkable": 0, "fullyFootDenied": 0}
    total = 0
    for row in rows("segment", COLUMNS):
        total += 1
        segment = to_segment(row)
        if not is_walkable(segment):
            dropped["notWalkable"] += 1
            continue
        parts = split_segment(segment)
        if not parts:
            dropped["fullyFootDenied"] += 1
        edges.extend(parts)

    kept, stats = largest_component(edges)
    graph = assemble(kept)
    stats["elevation"] = grade_graph(graph, load_sampler())
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "graph.bin").write_bytes(encode_graph(graph))
    (OUT_DIR / "edges-geom.bin").write_bytes(encode_geometry(graph))
    stats.update(
        segments=total,
        dropped=dropped,
        nodes=len(graph.nodes),
        edges=len(graph.edges),
        stepEdges=sum(1 for f in graph.flags if f & FLAG_STEPS),
        names=len(graph.names) - 1,
    )
    write_stats("graph", stats)


if __name__ == "__main__":
    main()
