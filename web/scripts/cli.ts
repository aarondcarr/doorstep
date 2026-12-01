/**
 * npx tsx scripts/cli.ts "402 43rd Ave" [--avoid-stairs] [--pace=brisk] [--data=<dir>]
 * Prints the nearest place per default errand from the generated assets.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadAssets, type ReadAsset } from '../src/core/assets';
import { displayMinutes } from '../src/core/compare';
import { DEFAULT_CUTOFF_SECONDS, DEFAULT_ERRANDS, PACES } from '../src/core/errandKeys';
import { findErrands } from '../src/core/errands';
import { route } from '../src/core/route';
import { SearchIndex } from '../src/core/search';
import { EdgeIndex } from '../src/core/snap';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    data: { type: 'string' },
    pace: { type: 'string', default: 'typical' },
    'avoid-stairs': { type: 'boolean', default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const input = positionals.join(' ');
if (!input) fail('usage: npx tsx scripts/cli.ts "<SF address or place>"');
if (!Object.hasOwn(PACES, values.pace)) fail(`--pace must be one of ${Object.keys(PACES).join(', ')}`);
const paceMps = PACES[values.pace as keyof typeof PACES];
const avoidStairs = values['avoid-stairs'];

const dataDir = values.data ?? join(import.meta.dirname, '../public/data/2026-11-18.0');
const read: ReadAsset = async (path) => {
  const bytes = await readFile(join(dataDir, path));
  return new Uint8Array(bytes).buffer;
};

const assets = await loadAssets(read).catch((error: Error) =>
  fail(`cannot load assets from ${dataDir} (run ./pipeline/run.sh first)\n${error.message}`),
);

const found = await new SearchIndex(read).search(input);
if (found.status !== 'ok') fail(`no result for "${input}" (${found.reason})`);
const match = found.matches[0];

const index = new EdgeIndex(assets.graph, assets.geometry, assets.meta.boundary);
const origin = index.snap([match.lon, match.lat], { avoidStairs });
if (origin.status === 'out_of_area') fail('Doorstep covers San Francisco only');
if (origin.status === 'no_street') fail('no walkable street near that point');

const started = performance.now();
const result = route(assets.graph, origin, {
  cutoffSeconds: DEFAULT_CUTOFF_SECONDS,
  paceMps,
  avoidStairs,
});
const elapsed = performance.now() - started;

const note = match.exact ? '' : ' (closest match)';
console.log(`${match.label}${note} [${found.kind}] on ${origin.streetName || 'an unnamed way'}`);
console.log(`pace ${paceMps} m/s${avoidStairs ? ', avoiding stairs' : ''}\n`);
console.table(
  findErrands(assets, result, DEFAULT_ERRANDS).map((r) =>
    r.status === 'found'
      ? { errand: r.errand, nearest: r.name, minutes: displayMinutes(r.seconds), 'within 10 min': r.countWithin10 }
      : { errand: r.errand, nearest: `none within ${r.cutoffMin} min`, minutes: '-', 'within 10 min': 0 },
  ),
);
console.log(`Dijkstra: ${elapsed.toFixed(1)} ms`);
