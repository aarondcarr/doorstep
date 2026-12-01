/** Rebuilding the walked polyline from a route's predecessor arrays. */
import { edgePoints, type Geometry, type Graph } from './assets';
import type { LonLat } from './geo';
import type { Route } from './route';

export interface Path {
  points: LonLat[];
  /** Edges walked in order; the first is the origin's edge, walked partially. */
  edgeIds: number[];
}

export function pathTo(route: Route, graph: Graph, geometry: Geometry, target: number): Path {
  if (!Number.isFinite(route.seconds[target])) throw new Error(`node ${target} was not reached`);
  const hops: { node: number; edge: number }[] = [];
  let node = target;
  while (route.predNode[node] >= 0) {
    hops.push({ node, edge: route.predEdge[node] });
    node = route.predNode[node];
  }

  // From the snap point to the first node, along the origin's own edge.
  const { origin } = route;
  const first = edgePoints(geometry, origin.edgeId);
  const from = graph.edgeFrom[origin.edgeId];
  const isLoop = from === graph.edgeTo[origin.edgeId];
  const backwards = isLoop ? origin.fraction <= 0.5 : node === from;
  const points: LonLat[] = [
    origin.point,
    ...(backwards
      ? first.slice(0, origin.segment + 1).reverse()
      : first.slice(origin.segment + 1)),
  ];
  const edgeIds = [origin.edgeId];

  for (const hop of hops.reverse()) {
    const line = edgePoints(geometry, hop.edge);
    // Polylines run from edgeFrom to edgeTo; flip when arriving at edgeFrom.
    if (hop.node === graph.edgeFrom[hop.edge]) line.reverse();
    points.push(...line.slice(1));
    edgeIds.push(hop.edge);
  }
  return { points, edgeIds };
}
