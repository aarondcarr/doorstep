import { describe, expect, it } from 'vitest';
import { compare, displayMinutes, isNearby } from '../src/core/compare';
import { findErrands, nearestOptions, type ErrandResult } from '../src/core/errands';
import type { LonLat } from '../src/core/geo';
import { pathTo } from '../src/core/path';
import { A, B, C, D, edgeNamed, nodeAt, routeFrom } from './helpers';

function found(result: ErrandResult) {
  if (result.status !== 'found') throw new Error(`${result.errand}: ${result.status}`);
  return result;
}

const LOOP_BEND: LonLat = [-122.3985, 37.761];

describe('errand lookup', () => {
  it('adds the place snap distance and counts options within 10 minutes', async () => {
    const { assets, result } = await routeFrom(A, { paceMps: 1.3 });
    const [grocery, park] = findErrands(assets, result, ['grocery', 'park']).map(found);
    const c = nodeAt(assets.graph, C);
    expect(grocery.seconds).toBeCloseTo(result.seconds[c] + 13 / 1.3, 3);
    expect(grocery.countWithin10).toBe(1);
    // The park is the nearer of its two target nodes.
    expect(park.seconds).toBe(result.seconds[c]);
    expect(park.path.points.at(-1)).toEqual(C);
  });

  it('adds the walk from the node to a park with no street along its edge', async () => {
    const { assets, result } = await routeFrom(A, { paceMps: 1.3 });
    const playground = found(findErrands(assets, result, ['playground'])[0]);
    const c = nodeAt(assets.graph, C);
    expect(playground.seconds).toBeCloseTo(result.seconds[c] + 26 / 1.3, 3);
  });

  it('reports none_within instead of failing', async () => {
    const { assets, result } = await routeFrom(A, { cutoffSeconds: 120 });
    const [gym, library, coffee] = findErrands(assets, result, ['gym', 'library', 'coffee']);
    expect(gym).toEqual({ status: 'none_within', errand: 'gym', cutoffMin: 2 });
    expect(library).toEqual({ status: 'none_within', errand: 'library', cutoffMin: 2 });
    expect(coffee.status).toBe('found');
  });

  it('drops a place whose snap distance pushes it past the cutoff', async () => {
    const { assets, result } = await routeFrom(A, { cutoffSeconds: 180 });
    expect(result.seconds[nodeAt(assets.graph, C)]).toBeLessThan(180);
    expect(findErrands(assets, result, ['grocery'])[0].status).toBe('none_within');
  });
});

describe('path reconstruction', () => {
  it('uses edgeId to pick the right parallel edge', async () => {
    const stairs = await routeFrom(A);
    const flat = await routeFrom(A, { avoidStairs: true });
    const { graph } = stairs.assets;
    const direct = found(findErrands(stairs.assets, stairs.result, ['gym'])[0]).path;
    const around = found(findErrands(flat.assets, flat.result, ['gym'])[0]).path;
    const names = (ids: number[]) => ids.map((e) => graph.names[graph.edgeName[e]]);
    expect(names(direct.edgeIds)).toEqual(['Alpha St', 'Stair Way', 'Delta Ave']);
    expect(names(around.edgeIds)).toEqual(['Alpha St', 'Loop Rd', 'Delta Ave']);
    expect(direct.points).toEqual([A, B, C, D]);
    expect(around.points).toEqual([A, B, LOOP_BEND, C, D]);
  });

  it('stays continuous in both directions along edges', async () => {
    const { assets, result } = await routeFrom(D, { avoidStairs: true });
    const path = pathTo(result, assets.graph, assets.geometry, nodeAt(assets.graph, A));
    expect(path.points).toEqual([D, C, LOOP_BEND, B, A]);
    expect(path.edgeIds[0]).toBe(edgeNamed(assets.graph, 'Delta Ave'));
  });

  it('starts at the snap point partway along a bent edge', async () => {
    const start: LonLat = [-122.39875, 37.7605];
    const { assets, result } = await routeFrom(start, { avoidStairs: true });
    const path = pathTo(result, assets.graph, assets.geometry, nodeAt(assets.graph, D));
    // The start is on the first leg of Loop Rd, so the walk passes the bend.
    expect(path.points).toEqual([result.origin.point, LOOP_BEND, C, D]);
  });

  it('refuses unreached nodes', async () => {
    const { assets, result } = await routeFrom(A, { cutoffSeconds: 10 });
    const d = nodeAt(assets.graph, D);
    expect(() => pathTo(result, assets.graph, assets.geometry, d)).toThrow('not reached');
  });
});

describe('compare', () => {
  const at = (seconds: number): ErrandResult => ({
    status: 'found', errand: 'grocery', id: 'x', name: 'x', lon: 0, lat: 0,
    seconds, countWithin10: 1, path: { points: [], edgeIds: [], ascentMeters: 0, descentMeters: 0 },
  });
  const none: ErrandResult = { status: 'none_within', errand: 'grocery', cutoffMin: 20 };

  it('highlights both columns when displayed minutes are equal', () => {
    const { rows, wins } = compare([[at(290)], [at(320)], [at(600)]]);
    expect(rows[0].minutes).toEqual([5, 5, 10]);
    expect(rows[0].best).toEqual([0, 1]);
    expect(wins).toEqual([1, 1, 0]);
  });

  it('ranks none_within last and highlights nothing when all are missing', () => {
    expect(compare([[none], [at(900)]]).rows[0].best).toEqual([1]);
    expect(compare([[none], [none]]).rows[0].best).toEqual([]);
  });
});

describe('next nearest', () => {
  it('lists candidates closest first, with a path to each', async () => {
    const { assets, result } = await routeFrom(A, { paceMps: 1.3 });
    const coffee = assets.places.find((p) => p.errand === 'coffee')!;
    const farther = { ...coffee, id: 'c2', name: 'Far Coffee', node: nodeAt(assets.graph, D) };
    const more = { ...assets, places: [farther, ...assets.places] };
    const nearest = nearestOptions(more, result, 'coffee');
    expect(nearest.options.map((o) => o.name)).toEqual(['Test Coffee', 'Far Coffee']);
    expect(nearest.options[1].path.points.at(-1)).toEqual(D);
    expect(nearestOptions(more, result, 'coffee', 1).options).toHaveLength(1);
  });

  it('lists a park split into several polygons once', async () => {
    const { assets, result } = await routeFrom(A);
    const park = assets.parks.find((p) => p.errand === 'park')!;
    // The pipeline marks the parts of one park with a shared polygon id.
    const twice = { ...assets, parks: [...assets.parks, { ...park, id: 'p1b', group: park.id }] };
    const once = nearestOptions(twice, result, 'park');
    expect(once.options).toHaveLength(1);
    expect(once.countWithin10).toBe(nearestOptions(assets, result, 'park').countWithin10);
    expect(once.countWithin10).toBe(1);
  });

  it('lists a split park at its closest part', async () => {
    const { assets, result } = await routeFrom(A);
    const park = assets.parks.find((p) => p.errand === 'park')!;
    const far = { ...park, id: 'far', group: 'far', nodes: [nodeAt(assets.graph, D)] };
    const near = { ...park, id: 'near', group: 'far', nodes: [nodeAt(assets.graph, B)] };
    const nearest = nearestOptions({ ...assets, parks: [far, near] }, result, 'park');
    expect(nearest.options.map((o) => o.id)).toEqual(['near']);
  });

  it('keeps unnamed parks distinct: the name is never the key', async () => {
    const { assets, result } = await routeFrom(A);
    const park = { ...assets.parks.find((p) => p.errand === 'park')!, name: 'Park' };
    const parks = [{ ...park, id: 'u1' }, { ...park, id: 'u2' }];
    const nearest = nearestOptions({ ...assets, parks }, result, 'park');
    expect(nearest.options.map((o) => o.id)).toEqual(['u1', 'u2']);
    expect(nearest.countWithin10).toBe(2);
  });

  it('counts "within 10 min" by the same rounded minute it prints', async () => {
    // 629 s prints as 10 and counts; 630 s prints as 11 and does not.
    expect([629, 630].map(displayMinutes)).toEqual([10, 11]);
    expect([600, 629, 630].map(isNearby)).toEqual([true, true, false]);
    const { assets, result } = await routeFrom(A);
    const coffee = assets.places.find((p) => p.errand === 'coffee')!;
    const walk = result.seconds[coffee.node];
    const at = (seconds: number, id: string) => ({ ...coffee, id, snapMeters: (seconds - walk) * result.paceMps });
    const places = [at(628, 'in'), at(632, 'out')];
    expect(nearestOptions({ ...assets, places }, result, 'coffee').countWithin10).toBe(1);
  });

  it('shows anything under a minute as 0, which the UI prints as <1', () => {
    expect([59, 60, 89, 90].map(displayMinutes)).toEqual([0, 1, 1, 2]);
  });
});
