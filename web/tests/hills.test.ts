/** Direction-aware costs and climb on a small synthetic ramp. */
import { describe, expect, it } from 'vitest';
import type { Geometry } from '../src/core/assets';
import { pathTo, walkTo } from '../src/core/path';
import { dijkstra, route } from '../src/core/route';
import type { Snap } from '../src/core/snap';
import { climbFigures } from '../src/app/format';
import { graphFrom } from './helpers';

/**
 * Nodes 0 - 1 - 2, 100 m each, rising towards 2: 10 m then 4 m. Walking up costs
 * 1.5 and 1.2 times the length; walking down 0.9 and 0.85.
 */
const graph = graphFrom(3, [
  { a: 0, b: 1, meters: 100, factor: [1.5, 0.9], climb: [10, 0] },
  { a: 1, b: 2, meters: 100, factor: [1.2, 0.85], climb: [4, 0] },
]);

const geometry: Geometry = {
  offsets: Uint32Array.from([0, 2, 4]),
  lon: Int32Array.from([0, 1000, 1000, 2000]),
  lat: Int32Array.from([0, 0, 0, 0]),
};

const options = { cutoffSeconds: 10_000, paceMps: 1, avoidStairs: false };

describe('direction-aware routing', () => {
  it('walking uphill takes longer than walking back down', () => {
    const up = dijkstra(graph, [{ node: 0, seconds: 0, edge: -1 }], options);
    const down = dijkstra(graph, [{ node: 2, seconds: 0, edge: -1 }], options);
    expect(up.seconds[2]).toBeCloseTo(100 * 1.5 + 100 * 1.2, 3);
    expect(down.seconds[0]).toBeCloseTo(100 * 0.85 + 100 * 0.9, 3);
    expect(up.seconds[2]).toBeGreaterThan(down.seconds[0]);
  });

  it('scales with pace like a flat metre', () => {
    const slow = dijkstra(graph, [{ node: 0, seconds: 0, edge: -1 }], options);
    const fast = dijkstra(graph, [{ node: 0, seconds: 0, edge: -1 }], { ...options, paceMps: 2 });
    expect(fast.seconds[2]).toBeCloseTo(slow.seconds[2] / 2, 3);
  });

  it('uses the direction of the part of the origin edge it walks', () => {
    const at = (fraction: number): Snap => ({
      status: 'ok', edgeId: 0, point: [0, 0], offStreetMeters: 0, fraction, segment: 0, streetName: '',
    });
    const walked = route(graph, at(0.25), options);
    // Towards node 0 is downhill (0.9), towards node 1 uphill (1.5).
    expect(walked.seconds[0]).toBeCloseTo(25 * 0.9, 3);
    expect(walked.seconds[1]).toBeCloseTo(75 * 1.5, 3);
  });
});

describe('climb along a path', () => {
  const origin: Snap = {
    status: 'ok', edgeId: 0, point: [0, 0], offStreetMeters: 0, fraction: 0, segment: 0, streetName: '',
  };

  it('sums the climb walking up and the descent walking down', () => {
    const walked = route(graph, origin, options);
    const up = pathTo(walked, graph, geometry, 2);
    expect(up.ascentMeters).toBeCloseTo(14, 5);
    expect(up.descentMeters).toBeCloseTo(0, 5);
  });

  it('counts the other way round as descent', () => {
    const top: Snap = { ...origin, edgeId: 1, fraction: 1 };
    const walked = route(graph, top, options);
    const down = pathTo(walked, graph, geometry, 0);
    expect(down.ascentMeters).toBeCloseTo(0, 5);
    expect(down.descentMeters).toBeCloseTo(14, 5);
  });

  it('takes a share of the origin edge and of the destination edge', () => {
    const start: Snap = { ...origin, fraction: 0.5 };
    const end: Snap = { ...origin, edgeId: 1, fraction: 0.5 };
    const walked = route(graph, start, options);
    const walk = walkTo(walked, graph, geometry, end);
    expect(walk.ascentMeters).toBeCloseTo(5 + 2, 3);
    expect(walk.seconds).toBeCloseTo(50 * 1.5 + 50 * 1.2, 3);
    const back = walkTo(route(graph, end, options), graph, geometry, start);
    expect(back.descentMeters).toBeCloseTo(7, 3);
    expect(back.seconds).toBeCloseTo(50 * 0.85 + 50 * 0.9, 3);
  });
});

describe('climb figures', () => {
  it('say nothing below 2 m and round above', () => {
    expect(climbFigures(1.9, 0)).toEqual({ climb: null, descent: null });
    expect(climbFigures(44.6, 30.2)).toEqual({ climb: 45, descent: 30 });
  });
});
