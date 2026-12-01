"""Slope model, climb, bridges, the DEM sampler and the DSG2 format. Synthetic inputs only."""

import math
import struct

import numpy as np
import pytest

from dem import bilinear, crop
from grade import (
    FACTOR_SCALE,
    MAX_SLOPE,
    climb,
    interpolate,
    profile_cost,
    profile_points,
    smooth,
    tobler_factor,
)
from graph_core import (
    Edge,
    Segment,
    assemble,
    decode_graph,
    encode_graph,
    grade_graph,
    line_length,
    split_segment,
    structure_ranges,
)

LON, LAT = -122.4, 37.76
M_PER_DEG_LON = 111_320 * math.cos(math.radians(LAT))


def tobler_speed(slope):
    return 6 * math.exp(-3.5 * abs(slope + 0.05))


def test_flat_ground_is_exactly_one():
    assert tobler_factor(0.0) == 1.0


def test_factor_is_the_ratio_of_tobler_speeds():
    for slope in (-0.3, -0.1, -0.05, 0.02, 0.1, 0.25):
        assert tobler_factor(slope) == pytest.approx(tobler_speed(0) / tobler_speed(slope))


def test_known_values():
    assert tobler_factor(0.1) == pytest.approx(math.exp(3.5 * 0.10), rel=1e-12)  # 1.419
    assert tobler_factor(-0.1) == pytest.approx(math.exp(0), rel=1e-12)  # 1.0, as slow as flat
    assert tobler_factor(0.1) == pytest.approx(1.4191, abs=1e-4)


def test_fastest_at_a_gentle_downhill():
    assert tobler_factor(-0.05) == pytest.approx(math.exp(-3.5 * 0.05))
    assert tobler_factor(-0.05) < 1
    assert all(tobler_factor(-0.05) < tobler_factor(s) for s in (-0.2, -0.1, -0.02, 0.0, 0.05))


def test_monotonic_above_the_minimum():
    slopes = [-0.05 + i / 100 for i in range(54)]  # up to the 0.5 clamp
    factors = [tobler_factor(s) for s in slopes]
    assert factors == sorted(factors)
    assert len(set(factors)) == len(factors)


def test_steep_downhill_is_slower_than_flat():
    assert tobler_factor(-0.3) > 1


def test_slopes_are_clamped():
    assert tobler_factor(5.0) == tobler_factor(MAX_SLOPE)
    assert tobler_factor(-5.0) == tobler_factor(-MAX_SLOPE)
    assert math.isfinite(tobler_factor(math.inf))


def test_ascent_of_a_steady_climb():
    assert climb([0, 1, 2, 3, 4]) == (4, 0)
    assert climb([4, 3, 2, 1, 0]) == (0, 4)


def test_noise_does_not_invent_climb():
    noisy = [0.0, 0.2, -0.2, 0.2, -0.2, 0.2, 0.0]
    assert climb(noisy) == (0, 0)
    # Real rises survive the noise on top of them.
    up, down = climb([h + n for h, n in zip([0, 2, 4, 6, 8, 10, 12], [0.2, -0.2, 0.2, -0.2, 0.2, -0.2, 0.2])])
    assert up == pytest.approx(12.2 - 0.2 + 0.0, abs=0.5) and down < 0.5


def test_a_real_hump_counts_both_ways():
    assert climb([0, 3, 6, 3, 0]) == (6, 6)


def test_smoothing_leaves_a_steady_slope_alone_and_ends_fixed():
    distances = [0, 10, 20, 30, 40]
    assert smooth(distances, [0, 1, 2, 3, 4]) == [0, 1, 2, 3, 4]
    spike = smooth(distances, [0, 0, 4, 0, 0])
    assert spike[0] == spike[-1] == 0 and spike[2] == pytest.approx(2.0)


def test_profile_cost_is_asymmetric_and_flat_is_one():
    distances = [0, 10, 20, 30]
    assert profile_cost(distances, [5, 5, 5, 5]) == (1.0, 1.0)
    up, down = profile_cost(distances, [0, 3, 6, 9])  # 30 % grade
    assert up == pytest.approx(tobler_factor(0.3)) and down == pytest.approx(tobler_factor(-0.3))
    assert up > down


def test_sample_spacing_and_total_length():
    points = [(LON, LAT), (LON + 100 / M_PER_DEG_LON, LAT)]
    distances, sampled, flagged = profile_points(points, [])
    assert distances[0] == 0 and distances[-1] == pytest.approx(100, rel=0.01)
    assert len(sampled) == 11 and not any(flagged)
    assert max(b - a for a, b in zip(distances, distances[1:])) <= 10.0001


# --- bridges and tunnels ---------------------------------------------------


def test_road_flags_between_become_fractions():
    flags = [{"values": ["is_bridge"], "between": [0.25, 0.75]}, {"values": ["is_tunnel"]}, {"values": ["is_link"]}]
    assert structure_ranges(flags) == [(0.25, 0.75), (0.0, 1.0)]
    assert structure_ranges(None) == []


def test_split_keeps_structure_ranges_per_part():
    segment = Segment(
        id="s", subtype="road", road_class="residential", subclass=None, name="A St",
        points=[(LON, LAT), (LON + 200 / M_PER_DEG_LON, LAT)], connectors=[("a", 0.0), ("m", 0.5), ("b", 1.0)],
        road_flags=[{"values": ["is_bridge"], "between": [0.25, 0.75]}],
    )
    first, second = split_segment(segment)
    assert first.structures == [(0.5, 1.0)]
    assert second.structures == [(0.0, 0.5)]


def test_bridge_is_interpolated_between_its_ends_not_the_ground():
    # Vertices 0 and 5 are ground at the abutments (10 m and 30 m); 1-4 are the
    # deck, cut into edges, over a gully whose ground samples are far below.
    sampled = [10.0, -20.0, -25.0, -20.0, -20.0, 30.0]
    links = [(0, 1, 25.0, True), (1, 2, 25.0, True), (2, 3, 25.0, True), (3, 4, 25.0, True), (4, 5, 25.0, True)]
    solved = interpolate(sampled + [10.0, 30.0], [(0, 6, 5.0, False), (5, 7, 5.0, False)] + links)
    # The abutments keep their ground height; the deck is the straight line.
    assert solved[0] == 10.0 and solved[5] == 30.0
    assert solved[1:5] == pytest.approx([14.0, 18.0, 22.0, 26.0], abs=1e-4)


def test_a_deck_over_a_gully_has_no_dip_in_its_profile():
    distances = [0.0, 10.0, 20.0, 30.0, 40.0]
    over = interpolate([10.0, -20.0, -20.0, -20.0, 10.0, 10.0, 10.0],
                       [(0, 5, 5.0, False), (4, 6, 5.0, False)]
                       + [(i, i + 1, 10.0, True) for i in range(4)])
    assert climb(over[:5]) == (0, 0) and profile_cost(distances, over[:5]) == (1.0, 1.0)


def test_unknown_heights_are_filled_from_their_neighbours():
    solved = interpolate([0.0, math.nan, 20.0], [(0, 1, 10.0, False), (1, 2, 10.0, False)])
    assert solved[1] == pytest.approx(10.0)
    # Nothing to interpolate from at all: finite, not NaN.
    assert interpolate([math.nan, math.nan], [(0, 1, 5.0, False)]) == [0.0, 0.0]


# --- the DEM sampler ------------------------------------------------------


def test_bilinear_samples_between_pixel_centres():
    grid = np.array([[0.0, 10.0], [20.0, 30.0]])
    west, north, pixel = 100.0, 50.0, 1.0
    # Pixel centres are at +0.5; the middle of the four is their mean.
    assert bilinear(grid, west, north, pixel, [101.0], [49.0])[0] == pytest.approx(15.0)
    assert bilinear(grid, west, north, pixel, [100.5], [49.5])[0] == pytest.approx(0.0)
    assert bilinear(grid, west, north, pixel, [101.5], [48.5])[0] == pytest.approx(30.0)
    assert np.isnan(bilinear(grid, west, north, pixel, [99.0], [49.0])[0])


def test_bilinear_gives_nan_beside_nodata():
    grid = np.array([[0.0, np.nan], [20.0, 30.0]])
    assert np.isnan(bilinear(grid, 0.0, 2.0, 1.0, [1.0], [1.0])[0])


def test_crop_covers_the_box_plus_margin_and_marks_nodata():
    tile = np.arange(100, dtype=np.float32).reshape(10, 10)
    tile[0, 0] = -999999
    part, west, north = crop(tile, 0.0, 10.0, 1.0, (3.2, 4.2, 5.7, 6.7), margin=0.5)
    assert west == 2.0 and north == 8.0 and part.shape == (5, 5)
    top, _, _ = crop(tile, 0.0, 10.0, 1.0, (0.2, 9.2, 0.6, 9.6), margin=0.2)
    assert np.isnan(top[0, 0])
    with pytest.raises(SystemExit):
        crop(tile, 0.0, 10.0, 1.0, (-5.0, 4.0, 1.0, 5.0), margin=0.5)


# --- the graph ------------------------------------------------------------


def ramp_graph():
    """A -- B, 100 m along a hill: B is 10 m higher than A."""
    a = (LON, LAT)
    b = (LON + 100 / M_PER_DEG_LON, LAT)
    graph = assemble([Edge("a", "b", [a, b], line_length([a, b]), 0, "Ramp St")])

    def ground(points):
        return [10.0 * (lon - a[0]) / (b[0] - a[0]) for lon, _ in points]

    stats = grade_graph(graph, ground)
    return graph, stats


def test_ramp_is_slower_up_than_down_and_climbs_one_way():
    graph, stats = ramp_graph()
    forward, backward = graph.factors[0]
    assert forward / FACTOR_SCALE == pytest.approx(tobler_factor(0.1), rel=0.01)
    assert backward / FACTOR_SCALE == pytest.approx(tobler_factor(-0.1), rel=0.01)
    assert forward > backward
    up, down = graph.ascents[0]
    assert up == pytest.approx(100, abs=3) and down == 0  # decimetres: 10 m
    assert stats["nodesWithoutDem"] == 0 and stats["elevationMaxM"] == pytest.approx(10.0, abs=0.01)


def test_dsg2_round_trip_keeps_each_direction_on_its_half_edge():
    graph, _ = ramp_graph()
    decoded = decode_graph(encode_graph(graph))
    assert struct.unpack_from("<4sI", encode_graph(graph)) == (b"DSG2", 2)
    # Half-edges: node 0's goes to node 1 (forward), node 1's comes back.
    assert list(decoded["offsets"]) == [0, 1, 2]
    assert list(decoded["targets"]) == [1, 0]
    assert list(decoded["factor"]) == [graph.factors[0][0], graph.factors[0][1]]
    assert list(decoded["ascent"]) == [graph.ascents[0][0], graph.ascents[0][1]]
    assert decoded["factor"][0] > decoded["factor"][1]
    assert decoded["ascent"][0] > 0 == decoded["ascent"][1]


def test_flat_graph_costs_exactly_the_length():
    a, b = (LON, LAT), (LON + 100 / M_PER_DEG_LON, LAT)
    graph = assemble([Edge("a", "b", [a, b], line_length([a, b]), 0, "Flat St")])
    grade_graph(graph, lambda points: [7.0] * len(points))
    assert graph.factors == [(FACTOR_SCALE, FACTOR_SCALE)]
    assert graph.ascents == [(0, 0)]


def test_a_noisy_flat_street_gains_no_climb():
    a, b = (LON, LAT), (LON + 200 / M_PER_DEG_LON, LAT)
    graph = assemble([Edge("a", "b", [a, b], line_length([a, b]), 0, "Noisy St")])
    rng = np.random.default_rng(1)
    grade_graph(graph, lambda points: [5.0 + float(rng.uniform(-0.25, 0.25)) for _ in points])
    assert graph.ascents[0][0] <= 5 and graph.ascents[0][1] <= 5  # at most 0.5 m


def test_edges_agree_at_shared_nodes():
    a, b, c = (LON, LAT), (LON + 100 / M_PER_DEG_LON, LAT), (LON + 200 / M_PER_DEG_LON, LAT)
    graph = assemble(
        [Edge("a", "b", [a, b], line_length([a, b]), 0, "One"), Edge("b", "c", [b, c], line_length([b, c]), 0, "Two")]
    )
    grade_graph(graph, lambda points: [0.1 * ((lon - LON) * M_PER_DEG_LON) for lon, _ in points])
    # Uphill all the way: forward costs are the same on both edges, ascents add to 20 m.
    assert graph.factors[0][0] == graph.factors[1][0]
    assert sum(ascent[0] for ascent in graph.ascents) == pytest.approx(200, abs=4)
