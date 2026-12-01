/**
 * Single-source walking times with a cutoff (binary-heap Dijkstra). Times are
 * one way, outwards from the origin: slopes make the walk back differ.
 */
import { FLAG_STEPS, type Graph } from './assets';
import type { Snap } from './snap';

export interface RouteOptions {
  cutoffSeconds: number;
  paceMps: number;
  avoidStairs: boolean;
}

export interface Seed {
  node: number;
  seconds: number;
  /** Edge the walk arrives by, or -1. */
  edge: number;
}

export interface Search {
  /** Seconds to each node; Infinity when not reached within the cutoff. */
  seconds: Float32Array;
  /** Previous node on the best path; -1 for seeds and unreached nodes. */
  predNode: Int32Array;
  /** Edge used to arrive at each node; -1 when unreached. */
  predEdge: Int32Array;
}

export interface Route extends Search, RouteOptions {
  origin: Snap;
}

class MinHeap {
  private readonly keys: number[] = [];
  private readonly values: number[] = [];

  get size() {
    return this.keys.length;
  }

  push(key: number, value: number) {
    let i = this.keys.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent] <= key) break;
      this.keys[i] = this.keys[parent];
      this.values[i] = this.values[parent];
      i = parent;
    }
    this.keys[i] = key;
    this.values[i] = value;
  }

  pop(): [key: number, value: number] {
    const top: [number, number] = [this.keys[0], this.values[0]];
    const key = this.keys.pop()!;
    const value = this.values.pop()!;
    const size = this.keys.length;
    if (size > 0) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= size) break;
        if (child + 1 < size && this.keys[child + 1] < this.keys[child]) child++;
        if (this.keys[child] >= key) break;
        this.keys[i] = this.keys[child];
        this.values[i] = this.values[child];
        i = child;
      }
      this.keys[i] = key;
      this.values[i] = value;
    }
    return top;
  }
}

export function dijkstra(graph: Graph, seeds: Seed[], options: RouteOptions): Search {
  const { cutoffSeconds, paceMps, avoidStairs } = options;
  if (!(paceMps > 0)) throw new Error('paceMps must be positive');
  const seconds = new Float32Array(graph.nodeCount).fill(Infinity);
  const predNode = new Int32Array(graph.nodeCount).fill(-1);
  const predEdge = new Int32Array(graph.nodeCount).fill(-1);
  const heap = new MinHeap();

  const relax = (node: number, time: number, from: number, edge: number) => {
    // Compare at the stored precision so stale heap entries are detected.
    const rounded = Math.fround(time);
    if (rounded <= cutoffSeconds && rounded < seconds[node]) {
      seconds[node] = rounded;
      predNode[node] = from;
      predEdge[node] = edge;
      heap.push(rounded, node);
    }
  };

  for (const seed of seeds) relax(seed.node, seed.seconds, -1, seed.edge);
  while (heap.size > 0) {
    const [time, node] = heap.pop();
    if (time > seconds[node]) continue;
    for (let half = graph.offsets[node]; half < graph.offsets[node + 1]; half++) {
      if (avoidStairs && graph.flags[half] & FLAG_STEPS) continue;
      relax(graph.targets[half], time + graph.cost[half] / paceMps, node, graph.edgeId[half]);
    }
  }
  return { seconds, predNode, predEdge };
}

/**
 * Walking times from a snapped origin: the origin splits its edge in two, and
 * the off-street distance to reach the edge counts too.
 */
export function route(graph: Graph, origin: Snap, options: RouteOptions): Route {
  const edge = origin.edgeId;
  if (options.avoidStairs && graph.edgeFlags[edge] & FLAG_STEPS) {
    throw new Error('origin is snapped to steps; snap again with avoidStairs');
  }
  const seed = (node: number, along: number): Seed => ({
    node,
    seconds: (origin.offStreetMeters + along) / options.paceMps,
    edge,
  });
  // Towards edgeFrom is walking the edge backwards. A part of an edge costs its
  // share of the whole; the hop to the street counts as flat.
  const seeds = [
    seed(graph.edgeFrom[edge], origin.fraction * graph.cost[graph.edgeBackward[edge]]),
    seed(graph.edgeTo[edge], (1 - origin.fraction) * graph.cost[graph.edgeForward[edge]]),
  ];
  return { ...dijkstra(graph, seeds, options), ...options, origin };
}
