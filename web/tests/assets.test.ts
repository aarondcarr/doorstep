import { describe, expect, it } from 'vitest';
import { decodeGeometry, decodeGraph, edgePoints, FLAG_STEPS } from '../src/core/assets';
import { haversineMeters } from '../src/core/geo';
import { A, B, C, D, edgeNamed, nodeAt, readFixture, tiny } from './helpers';

describe('binary decode round-trip of the pipeline encoder', () => {
  it('recovers nodes, edges, flags and names', async () => {
    const { graph } = (await tiny()).assets;
    expect([graph.nodeCount, graph.edgeCount, graph.targets.length]).toEqual([4, 4, 8]);
    expect(graph.names).toEqual(['', 'Alpha St', 'Delta Ave', 'Loop Rd', 'Stair Way']);
    const stairs = edgeNamed(graph, 'Stair Way');
    const loop = edgeNamed(graph, 'Loop Rd');
    expect(graph.edgeFlags[stairs]).toBe(FLAG_STEPS);
    expect(graph.edgeFlags[loop]).toBe(0);
    // Parallel edges share end nodes but not ids.
    expect([graph.edgeFrom[loop], graph.edgeTo[loop]]).toEqual([
      graph.edgeFrom[stairs],
      graph.edgeTo[stairs],
    ]);
    expect(graph.edgeMeters[edgeNamed(graph, 'Alpha St')]).toBeCloseTo(haversineMeters(A, B), 2);
    for (const point of [A, B, C, D]) expect(nodeAt(graph, point)).toBeGreaterThanOrEqual(0);
  });

  it('recovers polylines running from the lower node to the higher', async () => {
    const { graph, geometry } = (await tiny()).assets;
    for (let edge = 0; edge < graph.edgeCount; edge++) {
      const points = edgePoints(geometry, edge);
      expect(points[0]).toEqual([
        graph.lon[graph.edgeFrom[edge]] / 1e6,
        graph.lat[graph.edgeFrom[edge]] / 1e6,
      ]);
      expect(points.at(-1)).toEqual([
        graph.lon[graph.edgeTo[edge]] / 1e6,
        graph.lat[graph.edgeTo[edge]] / 1e6,
      ]);
    }
    expect(edgePoints(geometry, edgeNamed(graph, 'Loop Rd'))).toHaveLength(3);
  });

  it('rejects files with the wrong magic', async () => {
    const graph = await readFixture('graph.bin');
    const geometry = await readFixture('edges-geom.bin');
    expect(() => decodeGraph(geometry)).toThrow('DSG1');
    expect(() => decodeGeometry(graph)).toThrow('DSE1');
  });

  it('loads places and parks', async () => {
    const { places, parks } = (await tiny()).assets;
    expect(places.map((p) => p.errand).sort()).toEqual(['coffee', 'grocery', 'gym']);
    expect(parks[0].nodes).toHaveLength(2);
  });
});
