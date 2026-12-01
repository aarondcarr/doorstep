/**
 * npx tsx scripts/cli.ts "402 43rd Ave" [--avoid-stairs] [--pace=brisk] [--data=<dir>]
 * Prints the nearest place per default errand from the generated assets.
 *
 * npx tsx scripts/cli.ts "<from>" --to "<to>"
 * Prints minutes and climb both ways. Either end may also be "lat,lon".
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadAssets, type ReadAsset } from '../src/core/assets';
import { displayMinutes } from '../src/core/compare';
import { DEFAULT_CUTOFF_SECONDS, DEFAULT_ERRANDS, PACES } from '../src/core/errandKeys';
import { findErrands } from '../src/core/errands';
import type { LonLat } from '../src/core/geo';
import { walkTo } from '../src/core/path';
import { route } from '../src/core/route';
import { SearchIndex } from '../src/core/search';
import { EdgeIndex } from '../src/core/snap';

/** Far longer than any walk across the city. */
const PAIR_CUTOFF_SECONDS = 4 * 3600;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    data: { type: 'string' },
    to: { type: 'string' },
    pace: { type: 'string', default: 'typical' },
    'avoid-stairs': { type: 'boolean', default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const input = positionals.join(' ');
if (!input) fail('usage: npx tsx scripts/cli.ts "<SF address or place>" [--to "<address>"]');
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
const index = new EdgeIndex(assets.graph, assets.geometry, assets.meta.boundary);
const searcher = new SearchIndex(read);

/** An address, a place name or "lat,lon", snapped to the walking network. */
async function locate(query: string) {
  const pair = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(query);
  let point: LonLat;
  let label = query;
  if (pair) {
    point = [Number(pair[2]), Number(pair[1])];
  } else {
    const found = await searcher.search(query);
    if (found.status !== 'ok') fail(`no result for "${query}" (${found.reason})`);
    const match = found.matches[0];
    point = [match.lon, match.lat];
    label = `${match.label}${match.exact ? '' : ' (closest match)'} [${found.kind}]`;
  }
  const snap = index.snap(point, { avoidStairs });
  if (snap.status === 'out_of_area') fail('Doorstep covers San Francisco only');
  if (snap.status === 'no_street') fail('no walkable street near that point');
  return { label: `${label} on ${snap.streetName || 'an unnamed way'}`, snap };
}

const from = await locate(input);
const settings = `pace ${paceMps} m/s${avoidStairs ? ', avoiding stairs' : ''}\n`;

if (values.to !== undefined) {
  const to = await locate(values.to);
  console.log(`A: ${from.label}\nB: ${to.label}\n${settings}`);
  console.table(
    [
      { walk: 'A to B', start: from.snap, end: to.snap },
      { walk: 'B to A', start: to.snap, end: from.snap },
    ].map(({ walk, start, end }) => {
      const walked = route(assets.graph, start, {
        cutoffSeconds: PAIR_CUTOFF_SECONDS,
        paceMps,
        avoidStairs,
      });
      const { seconds, ascentMeters, descentMeters } = walkTo(walked, assets.graph, assets.geometry, end);
      // The same walk with every slope ignored: what a flat-ground model said.
      const flatGraph = { ...assets.graph, cost: assets.graph.meters };
      const flatRoute = route(flatGraph, start, { cutoffSeconds: PAIR_CUTOFF_SECONDS, paceMps, avoidStairs });
      const flat = walkTo(flatRoute, flatGraph, assets.geometry, end).seconds;
      return {
        walk,
        'flat seconds': Math.round(flat),
        seconds: Math.round(seconds),
        minutes: displayMinutes(seconds),
        'climb m': Math.round(ascentMeters),
        'descent m': Math.round(descentMeters),
      };
    }),
  );
} else {
  const started = performance.now();
  const result = route(assets.graph, from.snap, {
    cutoffSeconds: DEFAULT_CUTOFF_SECONDS,
    paceMps,
    avoidStairs,
  });
  const elapsed = performance.now() - started;

  console.log(`${from.label}\n${settings}`);
  console.table(
    findErrands(assets, result, DEFAULT_ERRANDS).map((r) =>
      r.status === 'found'
        ? { errand: r.errand, nearest: r.name, minutes: displayMinutes(r.seconds), 'within 10 min': r.countWithin10 }
        : { errand: r.errand, nearest: `none within ${r.cutoffMin} min`, minutes: '-', 'within 10 min': 0 },
    ),
  );
  console.log(`Dijkstra: ${elapsed.toFixed(1)} ms`);
}
