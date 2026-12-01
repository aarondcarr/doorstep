"""Write parks.json from land_use polygons; they replace park point places.

For park, dog_park and playground only the polygons are routing targets, and all
point places of those errands are removed from places.json. On the real data,
many such points away from any polygon were out of town ("Point Reyes",
"Yosemite"), misplaced (a "Dolores Park" in the Tenderloin) or indoor
businesses. Showing one as the nearest park is worse than missing a garden.

A polygon's targets are the graph nodes within 25 m of its edge. Where there is
none (a mid-block playground), the nearest node within 100 m is used and the gap
is stored as snapMeters, so the walking time includes it.
"""

from __future__ import annotations

from collections import Counter

import shapely
from shapely.geometry import Point
from shapely.strtree import STRtree

from common import OUT_DIR, read_json, write_json, write_stats
from geo import datasets, load_boundary, name_of, rows, to_meters
from graph_core import decode_graph

# (land_use subtype, class) -> errand
KINDS = {("park", "park"): "park", ("park", "dog_park"): "dog_park", ("recreation", "playground"): "playground"}
EDGE_M = 25
FALLBACK_M = 100
DEFAULT_NAMES = {"park": "Park", "dog_park": "Dog park", "playground": "Playground"}
# Same-named polygons this close are parts of one park, split by a street or path.
SPLIT_M = 100


def group_split_parks(parks: list[dict], shapes: list) -> int:
    """Give the parts of a split park a shared `group`: one of their polygon ids.

    Only named polygons are joined. Unnamed ones all carry the default name,
    which says nothing about their being the same place, so they stay distinct.
    shapes[i] is parks[i] in a projection measured in meters. Returns the number
    of parks that have more than one part.
    """
    parent = list(range(len(parks)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    named: dict[tuple[str, str], list[int]] = {}
    for i, park in enumerate(parks):
        if park["name"] != DEFAULT_NAMES[park["errand"]]:
            named.setdefault((park["errand"], park["name"]), []).append(i)
    for members in named.values():
        for position, i in enumerate(members):
            for j in members[position + 1 :]:
                if shapes[i].distance(shapes[j]) <= SPLIT_M:
                    parent[find(i)] = find(j)

    groups: dict[int, list[int]] = {}
    for i in range(len(parks)):
        groups.setdefault(find(i), []).append(i)
    split = [members for members in groups.values() if len(members) > 1]
    for members in split:
        group = min(parks[i]["id"] for i in members)
        for i in members:
            parks[i]["group"] = group
    return len(split)


def main() -> None:
    graph = decode_graph((OUT_DIR / "graph.bin").read_bytes())
    nodes = [to_meters(Point(lon, lat)) for lon, lat in zip(graph["lon"], graph["lat"])]
    tree = STRtree(nodes)
    boundary = load_boundary()
    places = read_json(OUT_DIR / "places.json")["places"]

    dropped: Counter = Counter()
    parks = []
    shapes = []
    fallbacks = 0
    for row in rows("land_use", ["id", "subtype", "class", "names", "sources", "geometry"]):
        errand = KINDS.get((row["subtype"], row["class"]))
        if not errand:
            continue
        geometry = row["geometry"]
        if geometry.geom_type not in ("Polygon", "MultiPolygon"):
            dropped["notAPolygon"] += 1
            continue
        if not boundary.intersects(geometry):
            dropped["outsideBoundary"] += 1
            continue
        shape_m = to_meters(shapely.make_valid(geometry))
        targets = sorted(int(i) for i in tree.query(shape_m.boundary, predicate="dwithin", distance=EDGE_M))
        gap = 0.0
        if not targets:
            nearest = int(tree.query_nearest(shape_m)[0])
            gap = shape_m.distance(nodes[nearest])
            if gap > FALLBACK_M:
                dropped["noStreetWithin100m"] += 1
                continue
            targets = [nearest]
            fallbacks += 1

        name = name_of(row)
        if not name:
            # Borrow the name of a point place inside the polygon, if there is one.
            inside = [
                p["name"]
                for p in places
                if p["errand"] == errand and shape_m.contains(to_meters(Point(p["lon"], p["lat"])))
            ]
            name = inside[0] if inside else DEFAULT_NAMES[errand]
        label = geometry.representative_point()
        shapes.append(shape_m)
        parks.append(
            {
                "id": row["id"],
                "name": name,
                "errand": errand,
                "lon": round(label.x, 6),
                "lat": round(label.y, 6),
                "nodes": targets,
                "snapMeters": round(gap, 1),
                "sources": datasets(row),
            }
        )

    split = group_split_parks(parks, shapes)
    parks.sort(key=lambda p: (p["errand"], p["lat"], p["lon"], p["id"]))
    write_json(OUT_DIR / "parks.json", {"parks": parks})
    remaining = [p for p in places if p["errand"] not in DEFAULT_NAMES]
    write_json(OUT_DIR / "places.json", {"places": remaining})
    write_stats(
        "parks",
        {
            "kept": dict(Counter(p["errand"] for p in parks)),
            "dropped": dict(dropped),
            "nearestNodeFallback": fallbacks,
            "splitParks": split,
            "pointPlacesReplacedByPolygons": len(places) - len(remaining),
        },
    )


if __name__ == "__main__":
    main()
