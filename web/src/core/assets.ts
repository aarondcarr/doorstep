/** Decoding of the pipeline's assets. Binary layout: docs/data-format.md. */
import type { ErrandKey } from './errandKeys';
import type { Boundary, LonLat } from './geo';

export const FLAG_STEPS = 1;

export interface Graph {
  nodeCount: number;
  edgeCount: number;
  /** Node coordinates in micro-degrees. */
  lon: Int32Array;
  lat: Int32Array;
  /** CSR adjacency; the next four arrays are per half-edge. */
  offsets: Uint32Array;
  targets: Uint32Array;
  meters: Float32Array;
  edgeId: Uint32Array;
  flags: Uint8Array;
  /** Flat-ground metres that take as long as walking this half-edge's way. */
  cost: Float32Array;
  /** Climb walking this half-edge's way, in decimetres. */
  ascent: Uint16Array;
  /** Per undirected edge. */
  edgeName: Uint16Array;
  names: string[];
  /** Derived per edge: lower and higher end node, length and flags. */
  edgeFrom: Uint32Array;
  edgeTo: Uint32Array;
  edgeMeters: Float32Array;
  edgeFlags: Uint8Array;
  /** Derived per edge: the half-edge running edgeFrom to edgeTo, and back. */
  edgeForward: Uint32Array;
  edgeBackward: Uint32Array;
}

/** Polylines in micro-degrees, each running from edgeFrom to edgeTo. */
export interface Geometry {
  offsets: Uint32Array;
  lon: Int32Array;
  lat: Int32Array;
}

export interface Place {
  id: string;
  name: string;
  errand: ErrandKey;
  category: string;
  lon: number;
  lat: number;
  node: number;
  snapMeters: number;
  confidence: number;
  sources: string[];
  address: string | null;
}

export interface Park {
  id: string;
  /** Polygon id shared by the parts of one split park; absent for a lone polygon. */
  group?: string;
  name: string;
  errand: ErrandKey;
  lon: number;
  lat: number;
  nodes: number[];
  /** Extra walk from the node when no street runs along the polygon; usually 0. */
  snapMeters: number;
  sources: string[];
}

export interface Meta {
  release: string;
  releaseUsed: string;
  boundary: Boundary;
}

export interface Assets {
  meta: Meta;
  graph: Graph;
  geometry: Geometry;
  places: Place[];
  parks: Park[];
}

/** Reads a file by its path relative to the release directory. */
export type ReadAsset = (path: string) => Promise<ArrayBuffer>;

const LITTLE_ENDIAN_HOST = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function checkHeader(buffer: ArrayBuffer, magic: string, version: number): DataView {
  if (!LITTLE_ENDIAN_HOST) throw new Error('assets require a little-endian host');
  const found = new TextDecoder().decode(new Uint8Array(buffer, 0, 4));
  const view = new DataView(buffer);
  if (found !== magic || view.getUint32(4, true) !== version) {
    throw new Error(`not a version ${version} ${magic} file`);
  }
  return view;
}

const padded = (bytes: number) => Math.ceil(bytes / 4) * 4;

export function decodeGraph(buffer: ArrayBuffer): Graph {
  const header = checkHeader(buffer, 'DSG2', 2);
  const [nodeCount, halfCount, edgeCount, nameCount, nameBytes] = [8, 12, 16, 20, 24].map(
    (offset) => header.getUint32(offset, true),
  );
  let position = 32;
  const take = <T>(make: (start: number) => T, bytes: number): T => {
    const value = make(position);
    position += padded(bytes);
    return value;
  };
  const i32 = (n: number) => take((at) => new Int32Array(buffer, at, n), n * 4);
  const u32 = (n: number) => take((at) => new Uint32Array(buffer, at, n), n * 4);

  const lon = i32(nodeCount);
  const lat = i32(nodeCount);
  const offsets = u32(nodeCount + 1);
  const targets = u32(halfCount);
  const meters = take((at) => new Float32Array(buffer, at, halfCount), halfCount * 4);
  const edgeId = u32(halfCount);
  const flags = take((at) => new Uint8Array(buffer, at, halfCount), halfCount);
  const u16 = (n: number) => take((at) => new Uint16Array(buffer, at, n), n * 2);
  const factor = u16(halfCount);
  const ascent = u16(halfCount);
  // A factor of 1000 is flat ground, where the cost is exactly the length.
  const cost = Float32Array.from(meters, (m, half) => (m * factor[half]) / 1000);
  const edgeName = take((at) => new Uint16Array(buffer, at, edgeCount), edgeCount * 2);
  const names = new TextDecoder().decode(new Uint8Array(buffer, position, nameBytes)).split('\n');
  if (names.length !== nameCount) throw new Error('graph.bin names table is corrupt');

  const edgeFrom = new Uint32Array(edgeCount);
  const edgeTo = new Uint32Array(edgeCount);
  const edgeMeters = new Float32Array(edgeCount);
  const edgeFlags = new Uint8Array(edgeCount);
  const edgeForward = new Uint32Array(edgeCount);
  const edgeBackward = new Uint32Array(edgeCount);
  for (let node = 0; node < nodeCount; node++) {
    for (let half = offsets[node]; half < offsets[node + 1]; half++) {
      const edge = edgeId[half];
      if (node > targets[half]) {
        edgeBackward[edge] = half;
        continue;
      }
      // A self-loop's two halves sit together; the first is the forward one.
      if (node === targets[half] && half > offsets[node] && edgeId[half - 1] === edge) {
        edgeBackward[edge] = half;
        continue;
      }
      edgeFrom[edge] = node;
      edgeTo[edge] = targets[half];
      edgeMeters[edge] = meters[half];
      edgeFlags[edge] = flags[half];
      edgeForward[edge] = half;
    }
  }
  return {
    nodeCount, edgeCount, lon, lat, offsets, targets, meters, edgeId, flags,
    cost, ascent, edgeName, names, edgeFrom, edgeTo, edgeMeters, edgeFlags,
    edgeForward, edgeBackward,
  };
}

export function decodeGeometry(buffer: ArrayBuffer): Geometry {
  const header = checkHeader(buffer, 'DSE1', 1);
  const edgeCount = header.getUint32(8, true);
  const pointCount = header.getUint32(12, true);
  const offsets = new Uint32Array(buffer, 16, edgeCount + 1);
  const lonStart = 16 + (edgeCount + 1) * 4;
  const lon = new Int32Array(buffer.slice(lonStart, lonStart + pointCount * 4));
  const lat = new Int32Array(buffer.slice(lonStart + pointCount * 4, lonStart + pointCount * 8));
  // Undo the per-edge delta encoding.
  for (let edge = 0; edge < edgeCount; edge++) {
    for (let i = offsets[edge] + 1; i < offsets[edge + 1]; i++) {
      lon[i] += lon[i - 1];
      lat[i] += lat[i - 1];
    }
  }
  return { offsets, lon, lat };
}

export function nodePoint(graph: Graph, node: number): LonLat {
  return [graph.lon[node] / 1e6, graph.lat[node] / 1e6];
}

export function edgePoints(geometry: Geometry, edge: number): LonLat[] {
  const points: LonLat[] = [];
  for (let i = geometry.offsets[edge]; i < geometry.offsets[edge + 1]; i++) {
    points.push([geometry.lon[i] / 1e6, geometry.lat[i] / 1e6]);
  }
  return points;
}

export async function readJson<T>(read: ReadAsset, path: string): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await read(path))) as T;
}

export async function loadAssets(read: ReadAsset): Promise<Assets> {
  const [meta, graph, geometry, places, parks] = await Promise.all([
    readJson<Meta>(read, 'meta.json'),
    read('graph.bin').then(decodeGraph),
    read('edges-geom.bin').then(decodeGeometry),
    readJson<{ places: Place[] }>(read, 'places.json'),
    readJson<{ parks: Park[] }>(read, 'parks.json'),
  ]);
  return { meta, graph, geometry, places: places.places, parks: parks.parks };
}
