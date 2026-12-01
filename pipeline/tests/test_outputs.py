"""PLAN §8 pipeline invariants, checked on the generated assets.

These fail (they do not skip) when ./pipeline/run.sh has not been run.
"""

import heapq
import math
import random

import pytest

from common import OUT_DIR, WORK_DIR, haversine_m, read_json
from graph_core import FLAG_STEPS, decode_graph
from place_rules import CATEGORY_TO_ERRAND, ERRANDS, MAX_SNAP_M, errand_for, name_exclusion
from report import check_budgets


@pytest.fixture(scope="module")
def graph():
    return decode_graph((OUT_DIR / "graph.bin").read_bytes())


@pytest.fixture(scope="module")
def places():
    return read_json(OUT_DIR / "places.json")["places"]


def test_errands_use_only_existing_taxonomy_values():
    seen = read_json(WORK_DIR / "taxonomy.json")
    assert sorted(set(CATEGORY_TO_ERRAND) - set(seen)) == []


@pytest.mark.parametrize("errand", list(ERRANDS))
def test_each_errand_has_places(errand, places):
    parks = read_json(OUT_DIR / "parks.json")["parks"]
    assert any(p["errand"] == errand for p in [*places, *parks])


def test_graph_is_symmetric(graph):
    forward, backward = [], []
    offsets, targets = graph["offsets"], graph["targets"]
    for node in range(len(offsets) - 1):
        for i in range(offsets[node], offsets[node + 1]):
            forward.append((node, targets[i], graph["edgeId"][i], graph["meters"][i], graph["flags"][i]))
            backward.append((targets[i], node, graph["edgeId"][i], graph["meters"][i], graph["flags"][i]))
    assert sorted(forward) == sorted(backward)


def test_lengths_are_finite_and_non_negative(graph):
    assert all(math.isfinite(m) and m >= 0 for m in graph["meters"])


def test_graph_has_step_edges(graph):
    assert any(f & FLAG_STEPS for f in graph["flags"])


def test_largest_component_share():
    assert read_json(WORK_DIR / "graph.json")["largestComponentShare"] >= 0.97


def distances_from(graph, source):
    best = {source: 0.0}
    queue = [(0.0, source)]
    offsets, targets, meters = graph["offsets"], graph["targets"], graph["meters"]
    while queue:
        distance, node = heapq.heappop(queue)
        if distance > best[node]:
            continue
        for i in range(offsets[node], offsets[node + 1]):
            candidate = distance + meters[i]
            if candidate < best.get(targets[i], math.inf):
                best[targets[i]] = candidate
                heapq.heappush(queue, (candidate, targets[i]))
    return best


def test_network_distance_against_straight_line(graph):
    """1,000 random pairs: never shorter than straight line, mostly within 2.5x."""
    rng = random.Random(1)
    count = len(graph["lon"])
    ratios = []
    for _ in range(50):
        source = rng.randrange(count)
        best = distances_from(graph, source)
        for target in rng.sample(range(count), 20):
            assert target in best, "graph must be one connected component"
            straight = haversine_m(
                graph["lon"][source], graph["lat"][source], graph["lon"][target], graph["lat"][target]
            )
            # 1 m of slack for micro-degree and Float32 rounding.
            assert best[target] >= straight - 1.0
            ratios.append(best[target] / max(straight, 1.0))
    assert len(ratios) == 1000
    assert sum(r <= 2.5 for r in ratios) >= 950


def test_no_closed_places_in_output(places):
    closed = set()
    from geo import rows

    for row in rows("place", ["id", "operating_status"]):
        if row["operating_status"] in ("permanently_closed", "temporarily_closed"):
            closed.add(row["id"])
    assert not closed & {p["id"] for p in places}


def test_every_place_snaps_within_150m(graph, places):
    for place in places:
        node = place["node"]
        assert 0 <= node < len(graph["lon"])
        assert place["snapMeters"] <= MAX_SNAP_M
        straight = haversine_m(place["lon"], place["lat"], graph["lon"][node], graph["lat"][node])
        assert straight <= MAX_SNAP_M + 1


def test_park_targets_are_real_nodes(graph):
    for park in read_json(OUT_DIR / "parks.json")["parks"]:
        assert park["nodes"]
        assert all(0 <= n < len(graph["lon"]) for n in park["nodes"])


def test_park_errands_come_only_from_polygons(places):
    assert not [p for p in places if p["errand"] in ("park", "dog_park", "playground")]
    parks = read_json(OUT_DIR / "parks.json")["parks"]
    assert all(0 <= park["snapMeters"] <= 100 for park in parks)


def test_asset_budgets():
    assert [b for b in check_budgets(OUT_DIR) if not b["ok"]] == []


def test_no_name_excluded_places_in_output(places):
    assert [p["name"] for p in places if name_exclusion(p["errand"], p["name"])] == []
    assert all(errand_for(p["category"], p["name"]) == p["errand"] for p in places)


@pytest.mark.parametrize(
    "name,lat,lon",
    [("Mission Dolores Park", 37.7596, -122.4269), ("Golden Gate Park", 37.7694, -122.4862)],
)
def test_famous_parks_are_searchable_where_they_are(name, lat, lon):
    rows = read_json(OUT_DIR / "names" / "park-areas.json")
    hit = next(row for row in rows if row[0] == name)
    assert haversine_m(lon, lat, hit[2], hit[3]) < 2500
