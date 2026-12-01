/**
 * Find real addresses where "avoid stairs" changes a default errand's minutes:
 * npx tsx scripts/find-stairs.ts [street names...]
 * Checks every address on the given streets (default: streets near known stairs).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadAssets, readJson, type ReadAsset } from '../src/core/assets';
import { displayMinutes } from '../src/core/compare';
import { DEFAULT_CUTOFF_SECONDS, DEFAULT_ERRANDS, PACES } from '../src/core/errandKeys';
import { findErrands } from '../src/core/errands';
import { route } from '../src/core/route';
import { addressShard } from '../src/core/normalize';
import { EdgeIndex } from '../src/core/snap';

const data = join(import.meta.dirname, '../public/data/2026-11-18.0');
const read: ReadAsset = async (path) => new Uint8Array(await readFile(join(data, path))).buffer;
const assets = await loadAssets(read);
const index = new EdgeIndex(assets.graph, assets.geometry, assets.meta.boundary);

const streets = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['FILBERT ST', 'GREENWICH ST', 'CALHOUN TER', 'MONTGOMERY ST', 'MORAGA ST', '16TH AVE', '15TH AVE',
     'VULCAN STAIRWAY', 'SATURN ST', 'LYON ST', 'VALLEJO ST', 'BAKER ST', 'JOOST AVE', 'PEMBERTON PL'];

type Row = [number: string, street: string, lon: number, lat: number];
const hits: { address: string; lat: number; lon: number; errand: string; with: string; without: string; delta: number }[] = [];

for (const street of streets) {
  const rows = await readJson<Row[]>(read, `addr/${addressShard(street)}.json`);
  for (const [number, name, lon, lat] of rows.filter((row) => row[1] === street)) {
    const [stairs, flat] = [false, true].map((avoidStairs) => {
      const origin = index.snap([lon, lat], { avoidStairs });
      if (origin.status !== 'ok') return null;
      const walked = route(assets.graph, origin, {
        cutoffSeconds: DEFAULT_CUTOFF_SECONDS,
        paceMps: PACES.typical,
        avoidStairs,
      });
      return findErrands(assets, walked, DEFAULT_ERRANDS);
    });
    if (!stairs || !flat) continue;
    DEFAULT_ERRANDS.forEach((errand, i) => {
      const [a, b] = [stairs[i], flat[i]];
      if (a.status !== 'found') return;
      const before = displayMinutes(a.seconds);
      const after = b.status === 'found' ? displayMinutes(b.seconds) : DEFAULT_CUTOFF_SECONDS / 60 + 1;
      if (after - before < 2) return;
      hits.push({
        address: `${number} ${name}`, lat, lon, errand,
        with: `${before} ${a.name}`,
        without: b.status === 'found' ? `${after} ${b.name}` : 'none within 20',
        delta: after - before,
      });
    });
  }
}

// The biggest change per street.
const best = new Map<string, (typeof hits)[number]>();
for (const hit of hits) {
  const key = hit.address.slice(hit.address.indexOf(' ') + 1);
  if ((best.get(key)?.delta ?? 0) < hit.delta) best.set(key, hit);
}
console.log(`${hits.length} address/errand pairs change by 2 min or more`);
console.table([...best.values()].sort((a, b) => b.delta - a.delta));
