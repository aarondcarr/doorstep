import { describe, expect, it } from 'vitest';
import type { Graph } from '../src/core/assets';
import { haversineMeters, inBoundary, type Boundary } from '../src/core/geo';
import { EdgeIndex, pinLabel } from '../src/core/snap';
import { edgeNamed, snapOk, tiny } from './helpers';

describe('snapping', () => {
  it('lands on an edge midpoint', async () => {
    const { assets, index } = await tiny();
    const snap = snapOk(index, [-122.3995, 37.7601]);
    expect(snap.edgeId).toBe(edgeNamed(assets.graph, 'Alpha St'));
    expect(snap.fraction).toBeCloseTo(0.5, 3);
    expect(snap.point[0]).toBeCloseTo(-122.3995, 6);
    expect(snap.point[1]).toBeCloseTo(37.76, 6);
    expect(snap.offStreetMeters).toBeCloseTo(
      haversineMeters([-122.3995, 37.76], [-122.3995, 37.7601]),
      1,
    );
    expect(pinLabel(snap)).toBe('Pin on Alpha St');
  });

  it('never snaps onto steps when avoiding stairs', async () => {
    const { assets, index } = await tiny();
    const onStairs: [number, number] = [-122.3985, 37.76];
    expect(snapOk(index, onStairs).edgeId).toBe(edgeNamed(assets.graph, 'Stair Way'));
    for (let i = 0; i <= 10; i++) {
      const snap = snapOk(index, [-122.399 + i / 10_000, 37.76], true);
      expect(snap.edgeId).not.toBe(edgeNamed(assets.graph, 'Stair Way'));
    }
  });

  it('follows a bent polyline', async () => {
    const { assets, index } = await tiny();
    const snap = snapOk(index, [-122.3985, 37.7611]);
    expect(snap.edgeId).toBe(edgeNamed(assets.graph, 'Loop Rd'));
    expect(snap.fraction).toBeCloseTo(0.5, 2);
  });

  it('returns typed results outside the boundary and far from any street', async () => {
    const { index } = await tiny();
    expect(index.snap([-122.27, 37.8])).toEqual({ status: 'out_of_area' });
    expect(index.snap([-122.4095, 37.7505])).toEqual({ status: 'no_street' });
  });

  it('labels an unnamed sidewalk with the named street beside it', () => {
    // Two parallel east-west edges: an unnamed sidewalk, and Main St 22 m north.
    const lon = [-122.4, -122.399, -122.4, -122.399].map((d) => Math.round(d * 1e6));
    const lat = [37.76, 37.76, 37.7602, 37.7602].map((d) => Math.round(d * 1e6));
    const graph = { edgeCount: 2, edgeName: new Uint16Array([0, 1]), names: ['', 'Main St'],
      edgeFlags: new Uint8Array(2) } as unknown as Graph;
    const geometry = { offsets: new Uint32Array([0, 2, 4]), lon: Int32Array.from(lon),
      lat: Int32Array.from(lat) };
    const boundary: Boundary = { type: 'Polygon', coordinates: [
      [[-123, 37], [-122, 37], [-122, 38], [-123, 38], [-123, 37]],
    ] };
    const snap = snapOk(new EdgeIndex(graph, geometry, boundary), [-122.3995, 37.75999]);
    expect(snap.edgeId).toBe(0);
    expect(pinLabel(snap)).toBe('Pin on Main St');
  });

  it('does not start a step-free walk on an island only steps reach', () => {
    // A three-node street, and a separate two-node stub 22 m north of it.
    const lon = [-122.4, -122.399, -122.399, -122.398, -122.4, -122.399];
    const lat = [37.76, 37.76, 37.76, 37.76, 37.7602, 37.7602];
    const micro = (d: number[]) => Int32Array.from(d, (v) => Math.round(v * 1e6));
    const graph = { nodeCount: 5, edgeCount: 3, edgeFrom: new Uint32Array([0, 1, 3]),
      edgeTo: new Uint32Array([1, 2, 4]), edgeFlags: new Uint8Array(3),
      edgeName: new Uint16Array(3), names: [''] } as unknown as Graph;
    const geometry = { offsets: new Uint32Array([0, 2, 4, 6]), lon: micro(lon), lat: micro(lat) };
    const boundary: Boundary = { type: 'Polygon', coordinates: [
      [[-123, 37], [-122, 37], [-122, 38], [-123, 38], [-123, 37]],
    ] };
    const index = new EdgeIndex(graph, geometry, boundary);
    const onStub: [number, number] = [-122.3995, 37.7602];
    expect(snapOk(index, onStub).edgeId).toBe(2);
    expect(snapOk(index, onStub, true).edgeId).toBe(0);
  });

  it('handles multipolygons and holes', () => {
    const square = (x: number, size: number) => [
      [x, 0], [x + size, 0], [x + size, size], [x, size], [x, 0],
    ];
    const hole = [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]];
    const boundary = {
      type: 'MultiPolygon' as const,
      coordinates: [[square(0, 4), hole], [square(10, 1)]],
    };
    expect(inBoundary([3, 3], boundary)).toBe(true);
    expect(inBoundary([1.5, 1.5], boundary)).toBe(false);
    expect(inBoundary([10.5, 0.5], boundary)).toBe(true);
    expect(inBoundary([7, 0.5], boundary)).toBe(false);
  });
});
