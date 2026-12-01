import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  loadAssets,
  nodePoint,
  type Assets,
  type Graph,
  type ReadAsset,
} from '../src/core/assets';
import type { LonLat } from '../src/core/geo';
import { route, type RouteOptions } from '../src/core/route';
import { EdgeIndex, type Snap } from '../src/core/snap';

export const FIXTURE_DIR = join(import.meta.dirname, 'fixtures/tiny');

export const readFixture: ReadAsset = async (path) =>
  new Uint8Array(await readFile(join(FIXTURE_DIR, path))).buffer;

export const A: LonLat = [-122.4, 37.76];
export const B: LonLat = [-122.399, 37.76];
export const C: LonLat = [-122.398, 37.76];
export const D: LonLat = [-122.398, 37.762];

export async function tiny() {
  const assets: Assets = await loadAssets(readFixture);
  const index = new EdgeIndex(assets.graph, assets.geometry, assets.meta.boundary);
  return { assets, index };
}

export function nodeAt(graph: Graph, point: LonLat): number {
  for (let node = 0; node < graph.nodeCount; node++) {
    const [lon, lat] = nodePoint(graph, node);
    if (lon === point[0] && lat === point[1]) return node;
  }
  throw new Error(`no node at ${point}`);
}

export function edgeNamed(graph: Graph, name: string): number {
  const edge = graph.edgeName.indexOf(graph.names.indexOf(name));
  if (edge < 0) throw new Error(`no edge named ${name}`);
  return edge;
}

export function snapOk(index: EdgeIndex, point: LonLat, avoidStairs = false): Snap {
  const snap = index.snap(point, { avoidStairs });
  if (snap.status !== 'ok') throw new Error(snap.status);
  return snap;
}

export async function routeFrom(point: LonLat, options: Partial<RouteOptions> = {}) {
  const { assets, index } = await tiny();
  const full = { cutoffSeconds: 1200, paceMps: 1, avoidStairs: false, ...options };
  const result = route(assets.graph, snapOk(index, point, full.avoidStairs), full);
  return { assets, index, result };
}

/** A graph from an edge list, for algorithm tests that need no geometry. */
export function graphFrom(
  nodeCount: number,
  edges: {
    a: number;
    b: number;
    meters: number;
    flags?: number;
    /** Walking-cost factors (1 = flat), low-to-high node then high-to-low. */
    factor?: [number, number];
    /** Climb in metres, low-to-high node then high-to-low. */
    climb?: [number, number];
  }[],
): Graph {
  const lists: { target: number; edge: number }[][] = Array.from({ length: nodeCount }, () => []);
  edges.forEach(({ a, b }, edge) => {
    lists[a].push({ target: b, edge });
    lists[b].push({ target: a, edge });
  });
  const offsets = new Uint32Array(nodeCount + 1);
  lists.forEach((list, i) => (offsets[i + 1] = offsets[i] + list.length));
  const halves = lists.flat();
  const owner = lists.flatMap((list, node) => list.map(() => node));
  // Direction 0 runs from the lower-numbered node to the higher one.
  const direction = (i: number) => {
    const { a, b } = edges[halves[i].edge];
    return owner[i] === Math.min(a, b) ? 0 : 1;
  };
  const edgeForward = new Uint32Array(edges.length);
  const edgeBackward = new Uint32Array(edges.length);
  halves.forEach((h, i) => ((direction(i) === 0 ? edgeForward : edgeBackward)[h.edge] = i));
  return {
    nodeCount,
    edgeCount: edges.length,
    lon: new Int32Array(nodeCount),
    lat: new Int32Array(nodeCount),
    offsets,
    targets: Uint32Array.from(halves, (h) => h.target),
    meters: Float32Array.from(halves, (h) => edges[h.edge].meters),
    edgeId: Uint32Array.from(halves, (h) => h.edge),
    flags: Uint8Array.from(halves, (h) => edges[h.edge].flags ?? 0),
    cost: Float32Array.from(halves, (h, i) => edges[h.edge].meters * (edges[h.edge].factor?.[direction(i)] ?? 1)),
    ascent: Uint16Array.from(halves, (h, i) => Math.round(10 * (edges[h.edge].climb?.[direction(i)] ?? 0))),
    edgeName: new Uint16Array(edges.length),
    names: [''],
    edgeFrom: Uint32Array.from(edges, (e) => Math.min(e.a, e.b)),
    edgeTo: Uint32Array.from(edges, (e) => Math.max(e.a, e.b)),
    edgeMeters: Float32Array.from(edges, (e) => e.meters),
    edgeFlags: Uint8Array.from(edges, (e) => e.flags ?? 0),
    edgeForward,
    edgeBackward,
  };
}
