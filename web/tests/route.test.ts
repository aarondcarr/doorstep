import { describe, expect, it } from 'vitest';
import { FLAG_STEPS } from '../src/core/assets';
import { dijkstra, route, type RouteOptions } from '../src/core/route';
import { A, C, D, edgeNamed, graphFrom, nodeAt, routeFrom, snapOk, tiny } from './helpers';

function random(seed: number) {
  let state = seed;
  return (n: number) => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };
}

type TestEdge = { a: number; b: number; meters: number; flags: number };

/** Floyd–Warshall, independent of the code under test. */
function allPairs(count: number, edges: TestEdge[], avoidStairs: boolean): number[][] {
  const d = Array.from({ length: count }, (_, i) =>
    Array.from({ length: count }, (_, j) => (i === j ? 0 : Infinity)),
  );
  for (const { a, b, meters, flags } of edges) {
    if (avoidStairs && flags & FLAG_STEPS) continue;
    d[a][b] = d[b][a] = Math.min(d[a][b], meters);
  }
  for (let k = 0; k < count; k++)
    for (let i = 0; i < count; i++)
      for (let j = 0; j < count; j++) d[i][j] = Math.min(d[i][j], d[i][k] + d[k][j]);
  return d;
}

describe('dijkstra against a brute-force reference', () => {
  it('matches on 50 random graphs, with cutoffs, stairs, loops and parallel edges', () => {
    let reached = 0;
    let cut = 0;
    for (let trial = 0; trial < 50; trial++) {
      const next = random(trial + 1);
      const count = 2 + next(11);
      const edges = Array.from({ length: next(count * 3) }, () => ({
        a: next(count),
        b: next(count),
        meters: 1 + next(100),
        flags: next(4) === 0 ? FLAG_STEPS : 0,
      }));
      const options: RouteOptions = {
        cutoffSeconds: 20 + next(300),
        paceMps: 1,
        avoidStairs: trial % 2 === 1,
      };
      const source = next(count);
      const expected = allPairs(count, edges, options.avoidStairs)[source].map((d) =>
        d <= options.cutoffSeconds ? d : Infinity,
      );
      const graph = graphFrom(count, edges);
      const got = dijkstra(graph, [{ node: source, seconds: 0, edge: -1 }], options);
      expect(Array.from(got.seconds)).toEqual(expected);
      for (let node = 0; node < count; node++) {
        if (!Number.isFinite(expected[node])) cut++;
        else if (node !== source) {
          reached++;
          // The predecessor edge accounts exactly for the last step.
          const edge = got.predEdge[node];
          expect(got.seconds[got.predNode[node]] + edges[edge].meters).toBe(got.seconds[node]);
        }
      }
    }
    expect(reached).toBeGreaterThan(50);
    expect(cut).toBeGreaterThan(20);
  });

  it('includes a node exactly at the cutoff and excludes one just past it', () => {
    const graph = graphFrom(3, [
      { a: 0, b: 1, meters: 60 },
      { a: 1, b: 2, meters: 1 },
    ]);
    const options = { cutoffSeconds: 60, paceMps: 1, avoidStairs: false };
    const got = dijkstra(graph, [{ node: 0, seconds: 0, edge: -1 }], options);
    expect(Array.from(got.seconds)).toEqual([0, 60, Infinity]);
    expect(got.predNode[2]).toBe(-1);
  });
});

describe('route from a snapped origin', () => {
  it('splits the origin edge and scales by pace', async () => {
    const mid: [number, number] = [-122.3995, 37.76];
    const slow = await routeFrom(mid);
    const fast = await routeFrom(mid, { paceMps: 2 });
    const { graph } = slow.assets;
    const alpha = graph.edgeMeters[edgeNamed(graph, 'Alpha St')];
    expect(slow.result.seconds[nodeAt(graph, A)]).toBeCloseTo(alpha / 2, 1);
    expect(fast.result.seconds[nodeAt(graph, C)]).toBeCloseTo(
      slow.result.seconds[nodeAt(graph, C)] / 2,
      3,
    );
  });

  it('avoid-stairs removes steps edges', async () => {
    const stairs = await routeFrom(A);
    const flat = await routeFrom(A, { avoidStairs: true });
    const { graph } = stairs.assets;
    const c = nodeAt(graph, C);
    expect(stairs.result.predEdge[c]).toBe(edgeNamed(graph, 'Stair Way'));
    expect(flat.result.predEdge[c]).toBe(edgeNamed(graph, 'Loop Rd'));
    expect(flat.result.seconds[c]).toBeGreaterThan(stairs.result.seconds[c] + 100);
  });

  it('leaves far nodes at Infinity', async () => {
    const { assets, result } = await routeFrom(A, { cutoffSeconds: 100 });
    expect(result.seconds[nodeAt(assets.graph, D)]).toBe(Infinity);
  });

  it('refuses an origin on steps when avoiding stairs', async () => {
    const { assets, index } = await tiny();
    const onSteps = snapOk(index, [-122.3985, 37.76]);
    const options = { cutoffSeconds: 100, paceMps: 1, avoidStairs: true };
    expect(() => route(assets.graph, onSteps, options)).toThrow('steps');
  });
});
