"""Walking-graph construction and binary encoding. Standard library only.

Binary layout: docs/data-format.md.
"""

from __future__ import annotations

import math
import struct
import sys
from array import array
from dataclasses import dataclass, field
from typing import Iterable

from common import EARTH_RADIUS_M, haversine_m
from grade import FACTOR_SCALE, Sampler, grade_edges

Point = tuple[float, float]  # (lon, lat)

FLAG_STEPS = 1
#: Road flags whose stretches are not on the ground.
STRUCTURE_FLAGS = ("is_bridge", "is_tunnel")
EPSILON = 1e-9
SCOPES_THAT_LIMIT_A_RULE = ("heading", "during", "using", "recognized", "vehicle")


@dataclass
class Segment:
    id: str
    subtype: str
    road_class: str | None
    subclass: str | None
    name: str | None
    points: list[Point]
    connectors: list[tuple[str, float]]  # (connector id, fraction along segment)
    access_restrictions: list[dict] | None = None
    road_flags: list[dict] | None = None


@dataclass
class Edge:
    a: object  # node key
    b: object
    points: list[Point]  # from a to b
    meters: float
    flags: int
    name: str
    #: Bridge or tunnel stretches, as length fractions of this edge from a.
    structures: list[tuple[float, float]] = field(default_factory=list)


@dataclass
class Graph:
    nodes: list[Point]
    edges: list[tuple[int, int]]  # (from, to) with from <= to; index is edgeId
    meters: list[float]
    flags: list[int]
    name_ids: list[int]
    names: list[str]
    geometry: list[list[Point]]  # runs from edges[e][0] to edges[e][1]
    lines: list[list[Point]]  # the same before simplification, for slope sampling
    structures: list[list[tuple[float, float]]]
    #: Per edge (from-to, to-from); flat until grade_graph() runs.
    factors: list[tuple[int, int]]  # walking-cost factor * 1000
    ascents: list[tuple[int, int]]  # decimetres


def is_walkable(segment: Segment) -> bool:
    if segment.subtype != "road" or segment.road_class == "motorway":
        return False
    return not (segment.road_class == "trunk" and segment.subclass == "link")


def _subtract(ranges: list[tuple[float, float]], cut: tuple[float, float]):
    result = []
    for lo, hi in ranges:
        if cut[1] <= lo or cut[0] >= hi:
            result.append((lo, hi))
            continue
        if lo < cut[0]:
            result.append((lo, cut[0]))
        if cut[1] < hi:
            result.append((cut[1], hi))
    return result


def foot_denied_ranges(rules: list[dict] | None) -> list[tuple[float, float]]:
    """Fractions of a segment that pedestrians may not use.

    Rules scoped by heading, time, purpose and so on are ignored. In particular
    Overture encodes one-way streets as "denied, heading backward" with no mode,
    which says nothing about walking. Foot "allowed" rules override denials.
    """
    denied: list[tuple[float, float]] = []
    allowed: list[tuple[float, float]] = []
    for rule in rules or []:
        when = rule.get("when") or {}
        if any(when.get(scope) for scope in SCOPES_THAT_LIMIT_A_RULE):
            continue
        modes = when.get("mode")
        between = rule.get("between") or [0.0, 1.0]
        lo = 0.0 if between[0] is None else float(between[0])
        hi = 1.0 if between[1] is None else float(between[1])
        if rule.get("access_type") == "denied":
            if not modes or "foot" in modes:
                denied.append((lo, hi))
        elif modes and "foot" in modes:
            allowed.append((lo, hi))
    for cut in allowed:
        denied = _subtract(denied, cut)
    return denied


def structure_ranges(road_flags: list[dict] | None) -> list[tuple[float, float]]:
    """Fractions of a segment that are on a bridge or in a tunnel."""
    ranges = []
    for flag in road_flags or []:
        if not set(flag.get("values") or []) & set(STRUCTURE_FLAGS):
            continue
        between = flag.get("between") or [0.0, 1.0]
        lo = 0.0 if between[0] is None else float(between[0])
        hi = 1.0 if between[1] is None else float(between[1])
        ranges.append((lo, hi))
    return ranges


def line_length(points: list[Point]) -> float:
    return sum(haversine_m(*points[i], *points[i + 1]) for i in range(len(points) - 1))


def sub_line(points: list[Point], start: float, end: float) -> list[Point]:
    """The part of a polyline between two length fractions."""
    steps = [haversine_m(*points[i], *points[i + 1]) for i in range(len(points) - 1)]
    total = sum(steps)
    if total == 0:
        return [points[0], points[-1]]
    cumulative = [0.0]
    for step in steps:
        cumulative.append(cumulative[-1] + step)

    def at(distance: float) -> Point:
        for i, step in enumerate(steps):
            if distance <= cumulative[i + 1] and step > 0:
                t = max(0.0, (distance - cumulative[i]) / step)
                (x1, y1), (x2, y2) = points[i], points[i + 1]
                return (x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)
        return points[-1]

    lo, hi = start * total, end * total
    inner = [p for p, d in zip(points, cumulative) if lo + 1e-6 < d < hi - 1e-6]
    return [at(lo), *inner, at(hi)]


def split_segment(segment: Segment) -> list[Edge]:
    """Split at connectors and at the bounds of foot-denied ranges."""
    if not is_walkable(segment) or len(segment.points) < 2:
        return []
    denied = foot_denied_ranges(segment.access_restrictions)
    breaks: dict[float, object] = {}
    for connector_id, at in segment.connectors:
        breaks[min(1.0, max(0.0, float(at)))] = connector_id
    extra = [0.0, 1.0] + [bound for pair in denied for bound in pair]
    for at in extra:
        if all(abs(at - known) > EPSILON for known in breaks):
            breaks[at] = (segment.id, at)
    ordered = sorted(breaks)
    edges = []
    flags = FLAG_STEPS if segment.road_class == "steps" else 0
    structures = structure_ranges(segment.road_flags)
    for start, end in zip(ordered, ordered[1:]):
        middle = (start + end) / 2
        if any(lo - EPSILON <= middle <= hi + EPSILON for lo, hi in denied):
            continue
        points = sub_line(segment.points, start, end)
        edges.append(
            Edge(
                a=breaks[start],
                b=breaks[end],
                points=points,
                meters=line_length(points),
                flags=flags,
                name=segment.name or "",
                structures=[
                    ((max(lo, start) - start) / (end - start), (min(hi, end) - start) / (end - start))
                    for lo, hi in structures
                    if min(hi, end) - max(lo, start) > EPSILON
                ],
            )
        )
    return edges


def largest_component(edges: list[Edge]) -> tuple[list[Edge], dict]:
    parent: dict[object, object] = {}

    def find(key):
        parent.setdefault(key, key)
        while parent[key] != key:
            parent[key] = parent[parent[key]]
            key = parent[key]
        return key

    for edge in edges:
        ra, rb = find(edge.a), find(edge.b)
        if ra != rb:
            parent[ra] = rb
    sizes: dict[object, int] = {}
    for key in list(parent):
        root = find(key)
        sizes[root] = sizes.get(root, 0) + 1
    if not sizes:
        raise ValueError("no walkable edges")
    best = max(sizes, key=sizes.get)
    kept = [edge for edge in edges if find(edge.a) == best]
    stats = {
        "nodesBefore": len(parent),
        "edgesBefore": len(edges),
        "components": len(sizes),
        "largestComponentNodes": sizes[best],
        "largestComponentShare": sizes[best] / len(parent),
    }
    return kept, stats


def simplify(points: list[Point], tolerance_m: float = 2.0) -> list[Point]:
    """Douglas-Peucker on a local flat projection."""
    if len(points) <= 2:
        return list(points)
    ky = math.radians(1) * EARTH_RADIUS_M
    kx = ky * math.cos(math.radians(points[0][1]))
    xy = [(lon * kx, lat * ky) for lon, lat in points]
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        (ax, ay), (bx, by) = xy[first], xy[last]
        dx, dy = bx - ax, by - ay
        length2 = dx * dx + dy * dy
        worst, index = 0.0, None
        for i in range(first + 1, last):
            px, py = xy[i]
            t = 0.0 if length2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / length2))
            distance = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if distance > worst:
                worst, index = distance, i
        if index is not None and worst > tolerance_m:
            keep.add(index)
            stack += [(first, index), (index, last)]
    return [points[i] for i in sorted(keep)]


def assemble(edges: Iterable[Edge]) -> Graph:
    """Number nodes and edges. Nodes are sorted spatially so files compress well."""
    edges = list(edges)
    coords: dict[object, Point] = {}
    for edge in edges:
        coords.setdefault(edge.a, edge.points[0])
        coords.setdefault(edge.b, edge.points[-1])
    keys = sorted(coords, key=lambda k: (int(coords[k][1] * 500), coords[k][0], coords[k][1]))
    index = {key: i for i, key in enumerate(keys)}
    names = [""] + sorted({edge.name for edge in edges if edge.name})
    if len(names) > 0xFFFF:
        raise ValueError("too many street names for Uint16 ids")
    name_index = {name: i for i, name in enumerate(names)}

    rows = []
    for edge in edges:
        a, b = index[edge.a], index[edge.b]
        points = simplify(edge.points)
        # End points are the node coordinates, so paths join up exactly.
        points = [coords[edge.a], *points[1:-1], coords[edge.b]]
        line = [coords[edge.a], *edge.points[1:-1], coords[edge.b]]
        structures = list(edge.structures)
        if a > b:
            a, b, points, line = b, a, points[::-1], line[::-1]
            structures = [(1 - hi, 1 - lo) for lo, hi in structures]
        rows.append((a, b, edge.meters, edge.flags, name_index[edge.name], points, line, structures))
    rows.sort(key=lambda row: (row[0], row[1], row[2]))
    return Graph(
        nodes=[coords[key] for key in keys],
        edges=[(row[0], row[1]) for row in rows],
        meters=[row[2] for row in rows],
        flags=[row[3] for row in rows],
        name_ids=[row[4] for row in rows],
        names=names,
        geometry=[row[5] for row in rows],
        lines=[row[6] for row in rows],
        structures=[row[7] for row in rows],
        factors=[(FACTOR_SCALE, FACTOR_SCALE)] * len(rows),
        ascents=[(0, 0)] * len(rows),
    )


def grade_graph(graph: Graph, sample: Sampler) -> dict:
    """Fill in the per-direction factors and ascents; returns statistics."""
    grades = grade_edges(len(graph.nodes), graph.edges, graph.lines, graph.structures, graph.meters, sample)
    graph.factors, graph.ascents = grades.factors, grades.ascents
    return grades.stats


def adjacency(graph: Graph) -> tuple[list[int], list[int], list[int]]:
    """CSR (offsets, targets, edge ids)."""
    lists: list[list[tuple[int, int]]] = [[] for _ in graph.nodes]
    for edge_id, (a, b) in enumerate(graph.edges):
        lists[a].append((b, edge_id))
        lists[b].append((a, edge_id))
    offsets, targets, edge_ids = [0], [], []
    for entries in lists:
        for target, edge_id in entries:
            targets.append(target)
            edge_ids.append(edge_id)
        offsets.append(len(targets))
    return offsets, targets, edge_ids


def micro(value: float) -> int:
    return round(value * 1_000_000)


def _section(typecode: str, values) -> bytes:
    data = array(typecode, values)
    if sys.byteorder == "big":
        data.byteswap()
    raw = data.tobytes()
    return raw + b"\0" * (-len(raw) % 4)


def _u32(values) -> bytes:
    assert array("I").itemsize == 4
    return _section("I", values)


def encode_graph(graph: Graph) -> bytes:
    offsets, targets, edge_ids = adjacency(graph)
    # 0 for a half-edge running from edges[e][0] to edges[e][1], 1 for the other.
    # A self-loop's two halves sit together: the first is taken as forward.
    halves = []
    looped = set()
    for node in range(len(graph.nodes)):
        for edge_id in edge_ids[offsets[node] : offsets[node + 1]]:
            start, end = graph.edges[edge_id]
            if start == end:
                halves.append((edge_id, int(edge_id in looped)))
                looped.add(edge_id)
            else:
                halves.append((edge_id, int(node != start)))
    blob = "\n".join(name.replace("\n", " ") for name in graph.names).encode("utf-8")
    header = struct.pack(
        "<4s7I", b"DSG2", 2, len(graph.nodes), len(targets), len(graph.edges), len(graph.names), len(blob), 0
    )
    return b"".join(
        [
            header,
            _section("i", (micro(lon) for lon, _ in graph.nodes)),
            _section("i", (micro(lat) for _, lat in graph.nodes)),
            _u32(offsets),
            _u32(targets),
            _section("f", (graph.meters[e] for e in edge_ids)),
            _u32(edge_ids),
            _section("B", (graph.flags[e] for e in edge_ids)),
            _section("H", (graph.factors[e][d] for e, d in halves)),
            _section("H", (graph.ascents[e][d] for e, d in halves)),
            _section("H", graph.name_ids),
            blob,
        ]
    )


def encode_geometry(graph: Graph) -> bytes:
    offsets, lons, lats = [0], [], []
    for points in graph.geometry:
        previous = (0, 0)
        for lon, lat in points:
            current = (micro(lon), micro(lat))
            lons.append(current[0] - previous[0])
            lats.append(current[1] - previous[1])
            previous = current
        offsets.append(len(lons))
    header = struct.pack("<4s3I", b"DSE1", 1, len(graph.geometry), len(lons))
    return b"".join([header, _u32(offsets), _section("i", lons), _section("i", lats)])


def decode_graph(data: bytes) -> dict:
    """Reader used by later pipeline stages and by the tests."""
    magic, version, n, h, e, k, b, _ = struct.unpack_from("<4s7I", data, 0)
    if magic != b"DSG2" or version != 2:
        raise ValueError("not a graph.bin")
    position = 32

    def read(typecode: str, count: int) -> array:
        nonlocal position
        values = array(typecode)
        size = values.itemsize * count
        values.frombytes(data[position : position + size])
        if sys.byteorder == "big":
            values.byteswap()
        position += size + (-size % 4)
        return values

    result = {
        "lon": [v / 1e6 for v in read("i", n)],
        "lat": [v / 1e6 for v in read("i", n)],
        "offsets": read("I", n + 1),
        "targets": read("I", h),
        "meters": read("f", h),
        "edgeId": read("I", h),
        "flags": read("B", h),
        "factor": read("H", h),
        "ascent": read("H", h),
        "edgeName": read("H", e),
    }
    result["names"] = data[position : position + b].decode("utf-8").split("\n")
    assert len(result["names"]) == k
    return result
