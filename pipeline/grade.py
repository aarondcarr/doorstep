"""Slope: elevation profiles, walking-cost factors and climb. Standard library only.

Each edge gets, for each direction,

- a factor: the length-weighted mean of Tobler's hiking function over ~10 m
  pieces, relative to flat ground, so effective metres = metres * factor;
- an ascent: the sum of the rises, after light smoothing.

Elevations come from a ground model. On bridges and in tunnels the ground is the
wrong surface, so those stretches are interpolated between their ends.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

from common import haversine_m

Point = tuple[float, float]  # (lon, lat)
#: Elevations in metres for many points at once; NaN where unknown.
Sampler = Callable[[list[Point]], list[float]]

SAMPLE_M = 10.0
#: Slopes are clamped to this (rise / run) either way.
MAX_SLOPE = 0.5
#: A rise or fall smaller than this, undone again within one edge, is noise.
NOISE_M = 0.5
#: Shorter runs than this are treated as this long, so a slope cannot blow up.
MIN_RUN_M = 1.0
FACTOR_SCALE = 1000


def tobler_factor(slope: float) -> float:
    """Walking time on a slope relative to flat ground (Tobler 1993).

    Tobler: v = 6 * exp(-3.5 * |S + 0.05|) km/h. The factor is v(0) / v(S), so
    it is exactly 1 on the flat, least near S = -0.05 and larger uphill.
    """
    s = max(-MAX_SLOPE, min(MAX_SLOPE, slope))
    return math.exp(3.5 * (abs(s + 0.05) - 0.05))


def smooth(distances: list[float], heights: list[float]) -> list[float]:
    """Move each inner point halfway to the line between its neighbours.

    With even spacing this is the (1, 2, 1) / 4 filter. End points stay, so edges
    still agree at shared nodes, and a steady slope is left exactly as it is.
    """
    result = list(heights)
    for i in range(1, len(heights) - 1):
        span = distances[i + 1] - distances[i - 1]
        if span <= 0:
            continue
        t = (distances[i] - distances[i - 1]) / span
        line = heights[i - 1] + (heights[i + 1] - heights[i - 1]) * t
        result[i] = (heights[i] + line) / 2
    return result


def significant(heights: list[float], threshold: float = NOISE_M) -> list[float]:
    """The turning points of a profile, without reversals under `threshold`.

    Both ends are always kept, so rises minus falls stays the net change.
    """
    turns = heights[:1]
    for height in heights[1:]:
        if len(turns) > 1 and (turns[-1] - turns[-2]) * (height - turns[-1]) >= 0:
            turns[-1] = height  # still going the same way
        else:
            turns.append(height)
    while len(turns) > 2:
        swings = [abs(b - a) for a, b in zip(turns, turns[1:])]
        i = min(range(len(swings)), key=swings.__getitem__)
        if swings[i] >= threshold:
            break
        if i == 0:
            del turns[1]
        elif i == len(swings) - 1:
            del turns[-2]
        else:
            del turns[i : i + 2]
    return turns


def climb(heights: list[float]) -> tuple[float, float]:
    """(ascent, descent) of a profile in metres, ignoring small wiggles."""
    turns = significant(heights)
    steps = [b - a for a, b in zip(turns, turns[1:])]
    return sum(s for s in steps if s > 0), -sum(s for s in steps if s < 0)


def profile_cost(distances: list[float], heights: list[float]) -> tuple[float, float]:
    """(forward, backward) factors of one profile."""
    forward = backward = total = 0.0
    for i in range(len(distances) - 1):
        run = distances[i + 1] - distances[i]
        if run <= 0:
            continue
        slope = (heights[i + 1] - heights[i]) / max(run, MIN_RUN_M)
        forward += run * tobler_factor(slope)
        backward += run * tobler_factor(-slope)
        total += run
    return (forward / total, backward / total) if total else (1.0, 1.0)


def profile_points(points: list[Point], structures: list[tuple[float, float]], spacing: float = SAMPLE_M):
    """Sample positions along a line.

    Returns (distances, points, on_structure): on_structure[i] says whether the
    piece from sample i to sample i + 1 is on a bridge or in a tunnel.
    `structures` are length fractions of the line.
    """
    along = [0.0]
    for a, b in zip(points, points[1:]):
        along.append(along[-1] + haversine_m(*a, *b))
    total = along[-1]
    if total <= 0:
        return [0.0, 0.0], [points[0], points[-1]], [bool(structures)]

    breaks = [0.0, total]
    for bound in sorted(f * total for pair in structures for f in pair):
        if all(abs(bound - known) > MIN_RUN_M for known in breaks):
            breaks.append(bound)
    breaks.sort()
    distances = [0.0]
    for start, end in zip(breaks, breaks[1:]):
        count = max(1, math.ceil((end - start) / spacing - 1e-9))
        distances += [start + (end - start) * k / count for k in range(1, count + 1)]

    sampled = []
    i = 0
    for distance in distances:
        while i + 2 < len(along) and along[i + 1] < distance:
            i += 1
        step = along[i + 1] - along[i]
        t = 0.0 if step <= 0 else max(0.0, min(1.0, (distance - along[i]) / step))
        (x1, y1), (x2, y2) = points[i], points[i + 1]
        sampled.append((x1 + (x2 - x1) * t, y1 + (y2 - y1) * t))
    flagged = [
        any(lo * total - MIN_RUN_M <= (a + b) / 2 <= hi * total + MIN_RUN_M for lo, hi in structures)
        for a, b in zip(distances, distances[1:])
    ]
    return distances, sampled, flagged


def interpolate(heights: list[float], links: list[tuple[int, int, float, bool]]) -> list[float]:
    """Replace heights the ground model cannot give.

    A vertex is free if every link at it is on a structure, or its height is
    unknown. Free heights solve "the average of the neighbours, weighted by
    1 / length", which along a single deck is straight-line interpolation
    between its two ends, however many edges the deck is cut into.
    links are (u, v, length, on_structure).
    """
    neighbours: list[list[tuple[int, float]]] = [[] for _ in heights]
    all_structure = [True] * len(heights)
    for u, v, length, structure in links:
        weight = 1.0 / max(length, 0.1)
        if u != v:
            neighbours[u].append((v, weight))
            neighbours[v].append((u, weight))
        if not structure:
            all_structure[u] = all_structure[v] = False
    free = [math.isnan(h) or (all_structure[i] and bool(neighbours[i])) for i, h in enumerate(heights)]

    result = list(heights)
    seen = [False] * len(heights)
    for start in range(len(heights)):
        if not free[start] or seen[start]:
            continue
        seen[start] = True
        component, stack = [], [start]
        anchored = False
        while stack:
            node = stack.pop()
            component.append(node)
            for other, _ in neighbours[node]:
                if not free[other]:
                    anchored = True
                elif not seen[other]:
                    seen[other] = True
                    stack.append(other)
        if anchored:
            _solve(component, neighbours, free, result)
        else:
            # Nothing to interpolate from: keep what was sampled.
            for node in component:
                if math.isnan(result[node]):
                    result[node] = 0.0
    return result


def _solve(component: list[int], neighbours, free: list[bool], heights: list[float]) -> None:
    """Preconditioned conjugate gradients on the component's weighted Laplacian."""
    index = {node: i for i, node in enumerate(component)}
    diagonal = [sum(w for _, w in neighbours[node]) for node in component]
    inner = [[(index[o], w) for o, w in neighbours[node] if free[o]] for node in component]
    right = [sum(w * heights[o] for o, w in neighbours[node] if not free[o]) for node in component]
    anchors = [heights[o] for node in component for o, _ in neighbours[node] if not free[o]]

    def apply(x):
        return [diagonal[i] * x[i] - sum(w * x[j] for j, w in inner[i]) for i in range(len(x))]

    x = [sum(anchors) / len(anchors)] * len(component)
    residual = [b - a for b, a in zip(right, apply(x))]
    z = [r / d for r, d in zip(residual, diagonal)]
    direction = list(z)
    rz = sum(r * v for r, v in zip(residual, z))
    for _ in range(10 * len(component) + 50):
        # The residual over the diagonal is a height error in metres.
        if max(abs(v) for v in z) < 1e-7:
            break
        applied = apply(direction)
        step = rz / sum(d * a for d, a in zip(direction, applied))
        x = [v + step * d for v, d in zip(x, direction)]
        residual = [r - step * a for r, a in zip(residual, applied)]
        z = [r / d for r, d in zip(residual, diagonal)]
        previous, rz = rz, sum(r * v for r, v in zip(residual, z))
        direction = [v + (rz / previous) * d for v, d in zip(z, direction)]
    for node, value in zip(component, x):
        heights[node] = value


@dataclass
class Grades:
    """Per undirected edge, (from-to, to-from). Node elevations alongside."""

    factors: list[tuple[int, int]]  # factor * 1000
    ascents: list[tuple[int, int]]  # decimetres
    node_heights: list[float]
    stats: dict


def grade_edges(
    node_count: int,
    edges: list[tuple[int, int]],
    lines: list[list[Point]],
    structures: list[list[tuple[float, float]]],
    meters: list[float],
    sample: Sampler,
) -> Grades:
    """Profile every edge. lines[e] runs from edges[e][0] to edges[e][1]."""
    # Vertices 0..node_count-1 are the graph's nodes; inner samples follow.
    vertices: list[Point | None] = [None] * node_count
    chains: list[tuple[list[float], list[int]]] = []
    links = []
    structure_edges = 0
    for (a, b), line, flagged_ranges in zip(edges, lines, structures):
        distances, points, flagged = profile_points(line, flagged_ranges)
        vertices[a], vertices[b] = points[0], points[-1]
        inner = range(len(vertices), len(vertices) + len(points) - 2)
        vertices += points[1:-1]
        chain = [a, *inner, b]
        chains.append((distances, chain))
        links += [
            (chain[i], chain[i + 1], distances[i + 1] - distances[i], flagged[i]) for i in range(len(chain) - 1)
        ]
        structure_edges += any(flagged)
    if any(v is None for v in vertices):
        raise ValueError("every node needs an edge")

    sampled = sample(vertices)
    heights = interpolate(sampled, links)

    factors, ascents = [], []
    steep = 0
    total_climb = 0.0
    for (distances, chain), length in zip(chains, meters):
        profile = smooth(distances, [heights[v] for v in chain])
        forward, backward = profile_cost(distances, profile)
        up, down = climb(profile)
        factors.append((round(forward * FACTOR_SCALE), round(backward * FACTOR_SCALE)))
        ascents.append((min(0xFFFF, round(up * 10)), min(0xFFFF, round(down * 10))))
        steep += abs(profile[-1] - profile[0]) > 0.10 * max(length, MIN_RUN_M)
        total_climb += up + down

    nodes = heights[:node_count]
    stats = {
        "elevationMinM": round(min(nodes), 1),
        "elevationMaxM": round(max(nodes), 1),
        "nodesWithoutDem": sum(math.isnan(h) for h in sampled[:node_count]),
        "samples": len(vertices),
        "bridgeOrTunnelEdges": structure_edges,
        "edgesOver10PercentShare": round(steep / len(edges), 4),
        "totalClimbM": round(total_climb),
    }
    return Grades(factors, ascents, nodes, stats)
