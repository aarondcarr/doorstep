"""Write the tiny SYNTHETIC asset set used by the web tests.

It goes through the real encoder and sharding code, so the web tests check the
same binary and JSON contract the pipeline produces. Street, place and address
names are invented.

    python3 pipeline/tests/make_web_fixture.py

Layout (B to C has two parallel edges: short steps and a long road):

                                   D
                                   |  Delta Ave
        A ----- Alpha St ----- B ===== C
                                \\_____/   Stair Way (steps) / Loop Rd
"""

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from common import write_json  # noqa: E402
from graph_core import FLAG_STEPS, Edge, assemble, encode_geometry, encode_graph, line_length  # noqa: E402
from shards import shard_addresses, shard_names, shard_park_areas  # noqa: E402

FIXTURE_DIR = HERE.parent.parent / "web" / "tests" / "fixtures" / "tiny"

A, B, C, D = (-122.400, 37.760), (-122.399, 37.760), (-122.398, 37.760), (-122.398, 37.762)
LOOP_BEND = (-122.3985, 37.761)


def edge(a_key, b_key, points, name, flags=0):
    return Edge(a_key, b_key, points, line_length(points), flags, name)


def build():
    graph = assemble(
        [
            edge("A", "B", [A, B], "Alpha St"),
            edge("B", "C", [B, C], "Stair Way", FLAG_STEPS),
            edge("B", "C", [B, LOOP_BEND, C], "Loop Rd"),
            edge("C", "D", [C, D], "Delta Ave"),
        ]
    )
    node = {point: graph.nodes.index(point) for point in (A, B, C, D)}

    def place(id, name, errand, category, at, snap):
        return {
            "id": id, "name": name, "errand": errand, "category": category,
            "lon": at[0], "lat": at[1], "node": node[at], "snapMeters": snap,
            "confidence": 0.9, "sources": ["synthetic"], "address": None,
        }

    places = [
        place("g1", "Test Grocery", "grocery", "grocery_store", C, 13.0),
        place("c1", "Test Coffee", "coffee", "cafe", B, 0.0),
        place("y1", "Test Gym", "gym", "gym", D, 5.0),
    ]
    parks = [
        {"id": "p1", "name": "Test Park", "errand": "park", "lon": D[0], "lat": D[1],
         "nodes": sorted([node[C], node[D]]), "snapMeters": 0.0, "sources": ["synthetic"]},
        {"id": "p2", "name": "Test Playground", "errand": "playground", "lon": D[0], "lat": D[1],
         "nodes": [node[C]], "snapMeters": 26.0, "sources": ["synthetic"]},
    ]
    addresses, _ = shard_addresses([("10", "Alpha Street", -122.3995, 37.7601), ("12", "ALPHA ST", -122.3993, 37.7601)])
    names = shard_names([("The Test Tower", "landmark", 0.9, -122.3995, 37.7599)])
    meta = {
        "release": "synthetic",
        "releaseUsed": "synthetic",
        "boundary": {
            "type": "Polygon",
            "coordinates": [[[-122.41, 37.75], [-122.39, 37.75], [-122.39, 37.77], [-122.41, 37.77], [-122.41, 37.75]]],
        },
    }
    return graph, places, parks, addresses, names, meta


def write(target: Path) -> None:
    graph, places, parks, addresses, names, meta = build()
    target.mkdir(parents=True, exist_ok=True)
    (target / "graph.bin").write_bytes(encode_graph(graph))
    (target / "edges-geom.bin").write_bytes(encode_geometry(graph))
    write_json(target / "meta.json", meta)
    write_json(target / "places.json", {"places": places})
    write_json(target / "parks.json", {"parks": parks})
    for folder, shards in (("addr", addresses), ("names", names)):
        for key, entries in shards.items():
            write_json(target / folder / f"{key}.json", entries)
        index = {"shards": {k: len(v) for k, v in shards.items()}}
        if folder == "names":
            areas = shard_park_areas([("Old Test Park", "park", 1.0, D[0], D[1])])
            write_json(target / folder / "park-areas.json", areas)
            index["parkAreas"] = len(areas)
        write_json(target / folder / "index.json", index)


if __name__ == "__main__":
    write(FIXTURE_DIR)
    print(f"wrote {FIXTURE_DIR}")
