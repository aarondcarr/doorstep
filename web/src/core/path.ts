/** Rebuilding the walked polyline from a route's predecessor arrays. */
import { edgePoints, type Geometry, type Graph } from './assets';
import type { LonLat } from './geo';
import type { Route } from './route';
import type { Snap } from './snap';

export interface Climb {
  ascentMeters: number;
  descentMeters: number;
}

export interface Path extends Climb {
  points: LonLat[];
  /** Edges walked in order; the first is the origin's edge, walked partially. */
  edgeIds: number[];
}

interface Hop {
  node: number;
  edge: number;
}

/** The nodes walked to reach `target`, back to front, and the first (seed) node. */
function trace(route: Route, target: number): { seed: number; hops: Hop[] } {
  if (!Number.isFinite(route.seconds[target])) throw new Error(`node ${target} was not reached`);
  const hops: Hop[] = [];
  let node = target;
  while (route.predNode[node] >= 0) {
    hops.push({ node, edge: route.predEdge[node] });
    node = route.predNode[node];
  }
  return { seed: node, hops: hops.reverse() };
}

/** Whether the walk leaves the origin towards its edge's lower-numbered end. */
function startsBackwards({ origin }: Route, graph: Graph, seed: number): boolean {
  const edge = origin.edgeId;
  if (graph.edgeFrom[edge] !== graph.edgeTo[edge]) return seed === graph.edgeFrom[edge];
  // A loop ends at one node both ways round: the cheaper way was taken.
  return (
    origin.fraction * graph.cost[graph.edgeBackward[edge]] <=
    (1 - origin.fraction) * graph.cost[graph.edgeForward[edge]]
  );
}

/** Adds the climb and descent of `share` of an edge walked one way. */
function addClimb(total: Climb, graph: Graph, edge: number, forward: boolean, share = 1) {
  const [along, against] = forward
    ? [graph.edgeForward[edge], graph.edgeBackward[edge]]
    : [graph.edgeBackward[edge], graph.edgeForward[edge]];
  total.ascentMeters += (share * graph.ascent[along]) / 10;
  total.descentMeters += (share * graph.ascent[against]) / 10;
}

export function pathTo(route: Route, graph: Graph, geometry: Geometry, target: number): Path {
  const { seed, hops } = trace(route, target);

  // From the snap point to the first node, along the origin's own edge.
  const { origin } = route;
  const first = edgePoints(geometry, origin.edgeId);
  const backwards = startsBackwards(route, graph, seed);
  const points: LonLat[] = [
    origin.point,
    ...(backwards
      ? first.slice(0, origin.segment + 1).reverse()
      : first.slice(origin.segment + 1)),
  ];
  const edgeIds = [origin.edgeId];
  const total: Climb = { ascentMeters: 0, descentMeters: 0 };
  const share = backwards ? origin.fraction : 1 - origin.fraction;
  addClimb(total, graph, origin.edgeId, !backwards, share);

  for (const hop of hops) {
    const line = edgePoints(geometry, hop.edge);
    // Polylines run from edgeFrom to edgeTo; flip when arriving at edgeFrom.
    const forward = hop.node !== graph.edgeFrom[hop.edge];
    if (!forward) line.reverse();
    points.push(...line.slice(1));
    edgeIds.push(hop.edge);
    addClimb(total, graph, hop.edge, forward);
  }
  return { points, edgeIds, ...total };
}

export interface Walk extends Climb {
  seconds: number;
}

/** The walk from the route's origin to another snapped point. */
export function walkTo(route: Route, graph: Graph, geometry: Geometry, to: Snap): Walk {
  const { origin, paceMps } = route;
  const edge = to.edgeId;
  // Arrive from either end of the destination's edge...
  const ways = [
    {
      node: graph.edgeFrom[edge],
      forward: true,
      share: to.fraction,
      half: graph.edgeForward[edge],
    },
    {
      node: graph.edgeTo[edge],
      forward: false,
      share: 1 - to.fraction,
      half: graph.edgeBackward[edge],
    },
  ].map((way) => ({
    ...way,
    seconds: route.seconds[way.node] + (way.share * graph.cost[way.half]) / paceMps,
  }));
  let best: Walk = { seconds: Infinity, ascentMeters: 0, descentMeters: 0 };
  const way = ways[0].seconds <= ways[1].seconds ? ways[0] : ways[1];
  if (Number.isFinite(way.seconds)) {
    const { ascentMeters, descentMeters } = pathTo(route, graph, geometry, way.node);
    best = { seconds: way.seconds, ascentMeters, descentMeters };
    addClimb(best, graph, edge, way.forward, way.share);
  }
  // ...or, on the origin's own edge, walk straight along it.
  if (edge === origin.edgeId) {
    const forward = to.fraction >= origin.fraction;
    const share = Math.abs(to.fraction - origin.fraction);
    const half = forward ? graph.edgeForward[edge] : graph.edgeBackward[edge];
    const seconds = (origin.offStreetMeters + share * graph.cost[half]) / paceMps;
    if (seconds < best.seconds) {
      best = { seconds, ascentMeters: 0, descentMeters: 0 };
      addClimb(best, graph, edge, forward, share);
    }
  }
  return { ...best, seconds: best.seconds + to.offStreetMeters / paceMps };
}
