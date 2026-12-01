"""Pure pipeline logic on small hand-made inputs. Needs no downloaded data."""

import json
import struct
from pathlib import Path

import pytest

from common import address_shard, name_shard, normalize_name, normalize_street
from graph_core import (
    FLAG_STEPS,
    Edge,
    Segment,
    assemble,
    decode_graph,
    encode_geometry,
    encode_graph,
    foot_denied_ranges,
    is_walkable,
    largest_component,
    simplify,
    split_segment,
)
from place_rules import NodeGrid, dedupe, drop_reason, errand_for, name_exclusion
from shards import shard_addresses, shard_names, shard_park_areas

CASES = json.loads((Path(__file__).parent / "normalize_cases.json").read_text(encoding="utf-8"))


def segment(**overrides):
    values = dict(
        id="s", subtype="road", road_class="residential", subclass=None, name="A St",
        points=[(-122.4, 37.75), (-122.398, 37.75)], connectors=[("c0", 0.0), ("c1", 1.0)],
    )
    values.update(overrides)
    return Segment(**values)


def test_normalization_matches_shared_cases():
    for raw, expected in CASES["street"]:
        assert normalize_street(raw) == expected, raw
    for raw, expected in CASES["name"]:
        assert normalize_name(raw) == expected, raw


def test_shard_keys():
    assert address_shard("43RD AVE") == "43"
    assert address_shard("A ST") == "A_"
    assert address_shard("B") == "B_"
    assert name_shard("FERRY BUILDING") == "F"
    assert name_shard("") == "_"


def test_walkable_classes():
    assert is_walkable(segment(road_class="trunk"))
    assert is_walkable(segment(road_class="steps"))
    assert not is_walkable(segment(road_class="motorway"))
    assert not is_walkable(segment(road_class="motorway", subclass="link"))
    assert not is_walkable(segment(road_class="trunk", subclass="link"))
    assert not is_walkable(segment(subtype="rail"))


def test_foot_denied_rules():
    assert foot_denied_ranges([{"access_type": "denied"}]) == [(0.0, 1.0)]
    assert foot_denied_ranges([{"access_type": "denied", "when": {"mode": ["foot"]}, "between": [0.2, 0.6]}]) == [
        (0.2, 0.6)
    ]
    # One-way streets and vehicle bans say nothing about walking.
    assert foot_denied_ranges([{"access_type": "denied", "when": {"heading": "backward"}}]) == []
    assert foot_denied_ranges([{"access_type": "denied", "when": {"mode": ["motor_vehicle"]}}]) == []
    # An explicit foot allowance overrides a blanket denial.
    assert foot_denied_ranges([{"access_type": "denied"}, {"access_type": "allowed", "when": {"mode": ["foot"]}}]) == []


def test_split_at_connectors_keeps_real_length_and_flags_steps():
    bent = [(-122.4, 37.75), (-122.4, 37.751), (-122.399, 37.751)]
    edges = split_segment(segment(road_class="steps", points=bent, connectors=[("a", 0), ("m", 0.5), ("b", 1)]))
    assert [(e.a, e.b) for e in edges] == [("a", "m"), ("m", "b")]
    total = sum(e.meters for e in edges)
    assert 195 < total < 205  # about 111 m north then 88 m east, not the 142 m chord
    assert all(e.flags == FLAG_STEPS for e in edges)


def test_split_drops_only_the_denied_range():
    rules = [{"access_type": "denied", "when": {"mode": ["foot"]}, "between": [0.25, 0.75]}]
    edges = split_segment(segment(access_restrictions=rules))
    assert len(edges) == 2
    assert edges[0].a == "c0" and edges[1].b == "c1"
    assert edges[0].b != edges[1].a


def test_largest_component():
    def edge(a, b):
        return Edge(a, b, [(0, 0), (0, 0)], 1.0, 0, "")

    kept, stats = largest_component([edge(1, 2), edge(2, 3), edge(8, 9)])
    assert [(e.a, e.b) for e in kept] == [(1, 2), (2, 3)]
    assert stats["components"] == 2 and stats["largestComponentShare"] == 0.6


def test_simplify_removes_only_near_collinear_points():
    line = [(-122.4, 37.75), (-122.399, 37.750001), (-122.398, 37.75)]
    assert len(simplify(line)) == 2
    corner = [(-122.4, 37.75), (-122.399, 37.751), (-122.398, 37.75)]
    assert len(simplify(corner)) == 3


def test_binary_encoding_with_parallel_edges():
    a, b = (-122.4, 37.75), (-122.399, 37.75)
    graph = assemble(
        [
            Edge("a", "b", [a, b], 88.0, 0, "Elm St"),
            Edge("b", "a", [b, (-122.3995, 37.751), a], 250.0, FLAG_STEPS, ""),
        ]
    )
    decoded = decode_graph(encode_graph(graph))
    assert list(decoded["offsets"]) == [0, 2, 4]
    assert sorted(decoded["edgeId"]) == [0, 0, 1, 1]
    assert sorted(decoded["meters"]) == [88.0, 88.0, 250.0, 250.0]
    assert decoded["names"] == ["", "Elm St"]
    for edge_id, (start, end) in enumerate(graph.edges):
        assert start <= end
        assert graph.geometry[edge_id][0] == graph.nodes[start]
        assert graph.geometry[edge_id][-1] == graph.nodes[end]
    geometry = encode_geometry(graph)
    assert struct.unpack_from("<4s3I", geometry) == (b"DSE1", 1, 2, 5)


def test_place_filters():
    place = {"operating_status": None, "confidence": 0.9, "name": "X"}
    assert drop_reason(place, True) is None
    assert drop_reason({**place, "operating_status": "permanently_closed"}, True) == "permanently_closed"
    assert drop_reason({**place, "operating_status": "temporarily_closed"}, True) == "temporarily_closed"
    assert drop_reason({**place, "confidence": 0.4}, True) == "lowConfidence"
    assert drop_reason(place, False) == "outsideBoundary"


def test_dedupe_same_name_within_30m():
    def place(id, name, lon, confidence):
        return {"id": id, "name": name, "errand": "coffee", "lon": lon, "lat": 37.75, "confidence": confidence}

    kept = dedupe(
        [place("a", "Joe's", -122.4, 0.6), place("b", "JOES", -122.4001, 0.9), place("c", "Joe's", -122.41, 0.8)]
    )
    assert sorted(p["id"] for p in kept) == ["b", "c"]


def test_node_grid_finds_the_nearest_node_across_cells():
    grid = NodeGrid([-122.4, -122.41], [37.75, 37.75])
    index, meters = grid.nearest(-122.4062, 37.75)
    assert index == 1 and 300 < meters < 360


def test_address_shards_dedupe_and_normalize():
    shards, dropped = shard_addresses(
        [("402", "43RD AVE", -122.5, 37.78), ("402", "43rd Avenue", -122.5, 37.78), ("", "X ST", 0, 0)]
    )
    assert shards == {"43": [["402", "43RD AVE", -122.5, 37.78]]}
    assert dropped == {"duplicate": 1, "missingNumberOrStreet": 1}
    lettered, _ = shard_addresses([("123 A", "X ST", 0, 0)])
    assert lettered["X_"][0][0] == "123A"


def test_name_shards_filter_by_confidence():
    shards = shard_names(
        [("The Ferry Building", "landmark", 0.9, -122.39, 37.79), ("Low", "cafe", 0.5, -122.4, 37.7)]
    )
    assert list(shards) == ["F"]


@pytest.mark.parametrize(
    "errand,name,reason",
    [
        ("grocery", "Bi-rite Management Services, Llc.", "corporateName"),
        ("grocery", "Acme Trading Inc.", "corporateName"),
        ("coffee", "Bean Holdings L.L.C.", "corporateName"),
        ("pharmacy", "Rx Management Group", "corporateName"),
        ("laundromat", "Sparkle Services", "corporateName"),
        # Trailing suffixes drop a name with no storefront word for its errand.
        ("grocery", "Nan Hai Corporation", "corporateName"),
        ("grocery", "Wing Lung Co", "corporateName"),
        ("grocery", "Haight & Ashbury Llc", "corporateName"),
        ("grocery", "Elim Corp", "corporateName"),
        ("grocery", "Varda Holding Company Llc", "corporateName"),
        ("grocery", "R J Pesusic LLP", "corporateName"),
        ("grocery", "Sega Group Ltd", "corporateName"),
        ("coffee", "Kafae Coffee Llc", "corporateName"),
        ("pharmacy", "Health Mart Systems Inc", "corporateName"),
        ("hardware", "Gooder Goods, Inc.", "corporateName"),
        # Back-office words drop a name even with a storefront word.
        ("grocery", "Acme Market Management", "corporateName"),
        ("grocery", "Market Holdings", "corporateName"),
        ("grocery", "Safeway Headquarters", "corporateName"),
        ("grocery", "Safeway HQ", "corporateName"),
        ("grocery", "Corporate Deli", "corporateName"),
        ("pharmacy", "Pharmacy Office", "corporateName"),
        ("pharmacy", "Drug Offices of SF", "corporateName"),
        ("grocery", "Produce Logistics", "corporateName"),
        ("grocery", "Sunset Wholesale Produce", "corporateName"),
        ("grocery", "Bay Food Distributors", "corporateName"),
        ("hardware", "Hardware Distribution Center", "corporateName"),
        ("grocery", "Market Consulting", "corporateName"),
        ("laundromat", "Laundry Solutions", "corporateName"),
        # Kept: a legal name that says what the shop is.
        ("grocery", "PW Supermarkets, Inc.", None),
        ("grocery", "Haight Street Market Inc", None),
        ("grocery", "Charming Sun Market, Inc.", None),
        ("hardware", "Center Hardware & Supply Co., Inc.", None),
        ("grocery", "Huaxing Produce Inc.", None),
        ("grocery", "Foods Co.", None),
        ("pharmacy", "Cvs Pharmacy Specialty Services", None),
        ("pharmacy", "Corner Drugstore LLC", None),
        ("pharmacy", "Noe Apothecary Inc", None),
        ("hardware", "Bayview Lumber Co", None),
        ("laundromat", "Sparkle Laundry Services", None),
        ("laundromat", "WashGoods", None),
        ("laundromat", "WashGoods LLC", None),
        ("laundromat", "Coin-Op Wash & Dry", None),
        # Liquor and smoke, unless the name says supermarket or grocer.
        ("grocery", "Neill's Grocery & Liquor", None),
        ("grocery", "Mission Supermarket Liquor & Vape", None),
        ("grocery", "Torino Market Liquor and pizza", "liquorOrSmokeShop"),
        # Florists are not grocers.
        ("grocery", "Franny's Flower Stand", "florist"),
        ("grocery", "Bloom Florist", "florist"),
        ("grocery", "Sunset Flowers", "florist"),
        ("grocery", "Sunny Country（花店）", "florist"),
        ("grocery", "Sunflower Market", None),
        ("grocery", "Friends Liquor", "liquorOrSmokeShop"),
        ("grocery", "Haight Smoke & Vape", "liquorOrSmokeShop"),
        ("grocery", "Tobacco Outlet", "liquorOrSmokeShop"),
        ("laundromat", "Davis Cleaners", "dryCleaner"),
        ("laundromat", "Lee's French Dry Cleaning", "dryCleaner"),
        ("laundromat", "Star Laundry & Cleaners", "dryCleaner"),
        # Kept: real shops that only look similar.
        ("grocery", "Bi-Rite Market", None),
        ("grocery", "Smokehouse Market", None),
        ("grocery", "Incanto Market", None),
        ("laundromat", "Fiesta Laundromat", None),
        ("laundromat", "Sunset Coin Laundry & Cleaners", None),
        ("laundromat", "Wash & Dry Cleaners", "dryCleaner"),
        ("laundromat", "Wash & Fold Cleaners", None),
        # Not retail, so a corporate-looking name is fine.
        ("preschool", "Little Stars Preschool Inc", None),
        ("vet", "Pet Medical Services", None),
    ],
)
def test_name_exclusions(errand, name, reason):
    assert name_exclusion(errand, name) == reason
    place = {"operating_status": "open", "confidence": 0.9, "name": name, "errand": errand}
    assert drop_reason(place, True) == reason


def test_farmers_markets_serve_only_the_farmers_market_errand():
    for name in ("Farmers Market At Civic Center", "Alemany Farmers' Market", "Noe Valley Farmer's Market"):
        assert errand_for("grocery_store", name) == "farmers_market", name
    assert errand_for("grocery_store", "Farmer Joe's Marketplace") == "grocery"
    assert errand_for("farmers_market", "Heart of the City") == "farmers_market"
    assert errand_for("not_a_category", "Farmers Market") is None


def test_park_areas_keep_the_largest_polygon_per_name():
    rows = shard_park_areas(
        [
            ("Mission Dolores Park", "park", 1.0, -122.41, 37.70),
            ("Mission Dolores Park", "park", 9.0, -122.427, 37.7596),
            ("Golden Gate Park", "park", 100.0, -122.48, 37.769),
        ]
    )
    assert rows == [
        ["Golden Gate Park", "park", -122.48, 37.769],
        ["Mission Dolores Park", "park", -122.427, 37.7596],
    ]
