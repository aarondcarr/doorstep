/** Grid index over edge polylines, and snapping a coordinate onto the nearest one. */
import { edgePoints, FLAG_STEPS, type Geometry, type Graph } from './assets';
import { haversineMeters, inBoundary, METERS_PER_DEG_LAT, type Boundary, type LonLat } from './geo';

export interface Snap {
  status: 'ok';
  edgeId: number;
  /** The point on the edge. */
  point: LonLat;
  /** Straight-line distance from the query to that point. */
  offStreetMeters: number;
  /** Share of the edge's length between edgeFrom and the point. */
  fraction: number;
  /** The point lies between polyline points segment and segment + 1. */
  segment: number;
  /** Name of the edge, or else of the nearest named edge close by; may be empty. */
  streetName: string;
}

export type SnapResult = Snap | { status: 'out_of_area' } | { status: 'no_street' };

const CELL_DEG = 0.002;
/** Step-free islands smaller than this are dead ends, not places to start from. */
const MIN_ISLAND_NODES = 100;
export const MAX_SNAP_METERS = 500;
/** Most sidewalks are unnamed; label them with a named street at most this far away. */
const NAME_RADIUS_METERS = 60;

const cellKey = (x: number, y: number) => x * 1_000_000 + y;
const cellOf = (degrees: number) => Math.floor(degrees / CELL_DEG);

/**
 * For each edge, 1 if it can start a step-free walk: not steps, and not on a
 * small island that only steps connect to the rest of the city.
 */
function stepFreeEdges(graph: Graph): Uint8Array {
  const parent = Int32Array.from({ length: graph.nodeCount }, (_, node) => node);
  const find = (node: number) => {
    while (parent[node] !== node) node = parent[node] = parent[parent[node]];
    return node;
  };
  const isSteps = (edge: number) => (graph.edgeFlags[edge] & FLAG_STEPS) !== 0;
  for (let edge = 0; edge < graph.edgeCount; edge++) {
    if (!isSteps(edge)) parent[find(graph.edgeFrom[edge])] = find(graph.edgeTo[edge]);
  }
  const sizes = new Uint32Array(graph.nodeCount);
  for (let node = 0; node < graph.nodeCount; node++) sizes[find(node)]++;
  const enough = Math.min(MIN_ISLAND_NODES, sizes.reduce((a, b) => Math.max(a, b), 0));
  return Uint8Array.from({ length: graph.edgeCount }, (_, edge) =>
    !isSteps(edge) && sizes[find(graph.edgeFrom[edge])] >= enough ? 1 : 0,
  );
}

export class EdgeIndex {
  /** cell -> [edge, segment, edge, segment, ...] */
  private readonly cells = new Map<number, number[]>();
  /** Built on the first step-free snap. */
  private stepFree?: Uint8Array;

  constructor(
    private readonly graph: Graph,
    private readonly geometry: Geometry,
    private readonly boundary: Boundary,
  ) {
    for (let edge = 0; edge < graph.edgeCount; edge++) {
      const points = edgePoints(geometry, edge);
      for (let i = 0; i + 1 < points.length; i++) {
        const [a, b] = [points[i], points[i + 1]];
        for (let x = cellOf(Math.min(a[0], b[0])); x <= cellOf(Math.max(a[0], b[0])); x++) {
          for (let y = cellOf(Math.min(a[1], b[1])); y <= cellOf(Math.max(a[1], b[1])); y++) {
            const key = cellKey(x, y);
            const cell = this.cells.get(key);
            if (cell) cell.push(edge, i);
            else this.cells.set(key, [edge, i]);
          }
        }
      }
    }
  }

  snap(query: LonLat, options: { avoidStairs?: boolean } = {}): SnapResult {
    if (!inBoundary(query, this.boundary)) return { status: 'out_of_area' };
    const kx = METERS_PER_DEG_LAT * Math.cos((query[1] * Math.PI) / 180);
    const ky = METERS_PER_DEG_LAT;
    const cellMeters = CELL_DEG * Math.min(kx, ky);
    const cx = cellOf(query[0]);
    const cy = cellOf(query[1]);
    const rings = Math.ceil(MAX_SNAP_METERS / cellMeters) + 1;

    const usable = options.avoidStairs ? (this.stepFree ??= stepFreeEdges(this.graph)) : null;

    let best = { distance: Infinity, edge: -1, segment: -1, t: 0 };
    let named = { distance: NAME_RADIUS_METERS, name: 0 };
    for (let ring = 0; ring <= rings; ring++) {
      for (let x = cx - ring; x <= cx + ring; x++) {
        for (let y = cy - ring; y <= cy + ring; y++) {
          if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== ring) continue;
          const cell = this.cells.get(cellKey(x, y));
          if (!cell) continue;
          for (let i = 0; i < cell.length; i += 2) {
            const edge = cell[i];
            const segment = cell[i + 1];
            if (usable && !usable[edge]) continue;
            const p = this.geometry.offsets[edge] + segment;
            const ax = (this.geometry.lon[p] / 1e6 - query[0]) * kx;
            const ay = (this.geometry.lat[p] / 1e6 - query[1]) * ky;
            const dx = (this.geometry.lon[p + 1] / 1e6 - query[0]) * kx - ax;
            const dy = (this.geometry.lat[p + 1] / 1e6 - query[1]) * ky - ay;
            const length2 = dx * dx + dy * dy;
            const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length2));
            const distance = Math.hypot(ax + t * dx, ay + t * dy);
            if (distance < best.distance) best = { distance, edge, segment, t };
            const name = this.graph.edgeName[edge];
            if (name && distance < named.distance) named = { distance, name };
          }
        }
      }
      // Anything in a further ring is at least this far away. One ring of
      // neighbours always gets scanned, which covers the name radius.
      if (ring > 0 && best.distance <= ring * cellMeters) break;
    }
    if (best.distance > MAX_SNAP_METERS) return { status: 'no_street' };

    const points = edgePoints(this.geometry, best.edge);
    let before = 0;
    let total = 0;
    for (let i = 0; i + 1 < points.length; i++) {
      const length = haversineMeters(points[i], points[i + 1]);
      if (i < best.segment) before += length;
      else if (i === best.segment) before += length * best.t;
      total += length;
    }
    const [a, b] = [points[best.segment], points[best.segment + 1]];
    return {
      status: 'ok',
      edgeId: best.edge,
      point: [a[0] + (b[0] - a[0]) * best.t, a[1] + (b[1] - a[1]) * best.t],
      offStreetMeters: best.distance,
      fraction: total === 0 ? 0 : before / total,
      segment: best.segment,
      streetName: this.graph.names[this.graph.edgeName[best.edge] || named.name],
    };
  }
}

export function pinLabel(snap: Snap): string {
  return snap.streetName ? `Pin on ${snap.streetName}` : 'Dropped pin';
}
