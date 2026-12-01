/**
 * Golden checks on the REAL assets (release 2026-11-18.0), reasoned about in
 * docs/golden.md. Needs ./pipeline/run.sh to have run; fails if it has not.
 * A new data release is expected to change these: re-check by hand first.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadAssets, type Assets, type ReadAsset } from '../src/core/assets';
import { displayMinutes } from '../src/core/compare';
import { DEFAULT_CUTOFF_SECONDS, DEFAULT_ERRANDS, PACES } from '../src/core/errandKeys';
import { findErrands } from '../src/core/errands';
import { haversineMeters, type LonLat } from '../src/core/geo';
import { walkTo } from '../src/core/path';
import { route } from '../src/core/route';
import { SearchIndex } from '../src/core/search';
import { EdgeIndex } from '../src/core/snap';

const DATA = join(import.meta.dirname, '../public/data/2026-11-18.0');
const read: ReadAsset = async (path) => new Uint8Array(await readFile(join(DATA, path))).buffer;

// [query, label, street, then name and minutes for each default errand; null: none within 20 min]
const GOLDEN: [string, string, string, ([string, number] | null)[]][] = [
  ['402 43rd Ave', '402 43rd Ave', '43rd Avenue', [
    ['Oceanview Market & Deli', 7], ['Walgreens Pharmacy', 3], ['La Promenade Café', 13],
    ['Lincoln Park', 4], ['Sparkle Laundry Services', 8], ['Jazzercise - Outer Richmond', 13],
  ]],
  ['2000 Fillmore St', '2000 Fillmore St', 'Fillmore Street', [
    ['Nijiya Market', 6], ['Walgreens Pharmacy', 2], ['The Grove', 0],
    ['Cottage Row Mini Park', 4], ['WashClub Bay Area', 8], ['Pacific Heights Health Club', 1],
  ]],
  ['1 Dr Carlton B Goodlett Pl', '1 Dr Carlton B Goodlett Pl', 'Dr. Carlton B. Goodlett Place', [
    ['Sf Organica', 7], ['Walgreens', 6], ['Bi-Rite Cafe', 3],
    ['Civic Center Plaza', 0], ['Eighth Street Laundry', 9], ['Argenta Gym', 5],
  ]],
  ['3420 20th St', '3420 20th St', '20th Street', [
    ['Mission Food Center', 3], ['Farmacia Remedios', 3],
    ["Rodger's Coffee & Tea", 3], ['Alioto Mini Park', 0], ['Fiesta Laundromat', 0],
    ['Folk 20th Street', 3],
  ]],
  ['Ferry Building', 'Ferry Building', 'Herb Caen Way...', [
    ['Village Market', 0], ['Walgreens', 7], ['Tsar Nicoulai Caviar Cafe', 0],
    ['Embarcadero Plaza', 1], null, ['Wheel House - Soma', 5],
  ]],
];

let assets: Assets;
let index: EdgeIndex;

beforeAll(async () => {
  assets = await loadAssets(read);
  index = new EdgeIndex(assets.graph, assets.geometry, assets.meta.boundary);
});

describe('golden queries on real data', () => {
  it.each(GOLDEN)('%s', async (query, label, street, expected) => {
    const found = await new SearchIndex(read).search(query);
    if (found.status !== 'ok') throw new Error(found.reason);
    const match = found.matches[0];
    expect(match).toMatchObject({ label, exact: true });
    const origin = index.snap([match.lon, match.lat]);
    if (origin.status !== 'ok') throw new Error(origin.status);
    expect(origin.streetName).toBe(street);

    const walked = route(assets.graph, origin, {
      cutoffSeconds: DEFAULT_CUTOFF_SECONDS,
      paceMps: PACES.typical,
      avoidStairs: false,
    });
    const results = findErrands(assets, walked, DEFAULT_ERRANDS);
    expect(results.map((r) => (r.status === 'found' ? [r.name, displayMinutes(r.seconds)] : null))).toEqual(expected);

    // A walk cannot beat the straight line to where the path ends.
    for (const r of results) {
      if (r.status !== 'found') continue;
      const end = r.path.points.at(-1)!;
      const straight = haversineMeters([match.lon, match.lat], end);
      expect(r.seconds * PACES.typical).toBeGreaterThanOrEqual(straight - 1);
    }
  });
});

describe('park searches on real data', () => {
  it.each([
    ['Dolores Park', 'Mission Dolores Park', [-122.4269, 37.7596]],
    ['Golden Gate Park', 'Golden Gate Park', [-122.4862, 37.7694]],
  ] as const)('%s lands in the park', async (query, label, centre) => {
    const found = await new SearchIndex(read).search(query);
    if (found.status !== 'ok') throw new Error(found.reason);
    const [first] = found.matches;
    expect(first).toMatchObject({ label, park: true });
    expect(haversineMeters([first.lon, first.lat], [...centre])).toBeLessThan(2500);
  });
});

describe('the avoid-stairs example on real data (docs/golden.md)', () => {
  it('224 Filbert St: the gym is much farther without the Filbert Steps', async () => {
    const found = await new SearchIndex(read).search('224 Filbert St');
    if (found.status !== 'ok') throw new Error(found.reason);
    const { lon, lat } = found.matches[0];
    const gym = [false, true].map((avoidStairs) => {
      const origin = index.snap([lon, lat], { avoidStairs });
      if (origin.status !== 'ok') throw new Error(origin.status);
      const walked = route(assets.graph, origin, {
        cutoffSeconds: DEFAULT_CUTOFF_SECONDS,
        paceMps: PACES.typical,
        avoidStairs,
      });
      const [result] = findErrands(assets, walked, ['gym']);
      if (result.status !== 'found') throw new Error('no gym');
      return [result.name, displayMinutes(result.seconds)];
    });
    expect(gym).toEqual([
      ['Bay Club San Francisco', 5],
      ['Casa Fugazi', 12],
    ]);
  });
});

describe('hills on real data', () => {
  // [name, one end, the other end (lon, lat), flat-ground seconds at 1.3 m/s]
  const PAIRS: [string, LonLat, LonLat, number][] = [
    ['Filbert St, Leavenworth to Hyde (31% block)', [-122.417609, 37.800347], [-122.419257, 37.800139], 113],
    ['22nd St, Vicksburg to Church (Dolores Heights)', [-122.428849, 37.754832], [-122.427756, 37.754901], 74],
    ['Twin Peaks Blvd, Clarendon to Burnett', [-122.448503, 37.759044], [-122.446948, 37.756504], 250],
  ];

  function walk(from: LonLat, to: LonLat, flat = false) {
    const graph = flat ? { ...assets.graph, cost: assets.graph.meters } : assets.graph;
    const a = index.snap(from);
    const b = index.snap(to);
    if (a.status !== 'ok' || b.status !== 'ok') throw new Error('no snap');
    const walked = route(graph, a, { cutoffSeconds: 4 * 3600, paceMps: PACES.typical, avoidStairs: false });
    return walkTo(walked, graph, assets.geometry, b);
  }

  it.each(PAIRS)('%s: uphill is slower than downhill and than flat', (_name, one, other, flatSeconds) => {
    const [there, back] = [walk(one, other), walk(other, one)];
    const [up, down] = there.ascentMeters > back.ascentMeters ? [there, back] : [back, there];
    // With every slope ignored the walk is the old flat-ground one, both ways.
    expect(Math.round(walk(one, other, true).seconds)).toBe(flatSeconds);
    expect(Math.round(walk(other, one, true).seconds)).toBe(flatSeconds);
    expect(up.seconds).toBeGreaterThan(down.seconds + 20);
    expect(up.seconds).toBeGreaterThan(flatSeconds * 1.2);
    expect(up.ascentMeters).toBeGreaterThan(8);
    expect(up.descentMeters).toBeLessThan(2);
    expect(down.descentMeters).toBeCloseTo(up.ascentMeters, 0);
  });
});
