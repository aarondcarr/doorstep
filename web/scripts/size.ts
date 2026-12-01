/**
 * Gzip sizes of the built JavaScript and data against PLAN §5; exits 1 over budget.
 * npm run build && npm run size
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const KB = 1000;
const MB = 1000 * KB;
const dist = join(import.meta.dirname, '../dist');
const data = join(dist, 'data/2026-11-18.0');
const gzip = (path: string) => gzipSync(readFileSync(path), { level: 9 }).length;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const files = (folder: string, pattern: RegExp) =>
  readdirSync(folder)
    .filter((name) => pattern.test(name))
    .map((name) => ({ name, bytes: gzip(join(folder, name)) }));

const app = files(join(dist, 'assets'), /\.js$/);
const maplibre = files(join(dist, 'assets/maplibre'), /\.mjs$/);
if (!app.length || !maplibre.length) throw new Error('no built JavaScript; run npm run build first');
const js = [...app, ...maplibre];
console.log('Built JavaScript (gzip bytes)');
console.table(js);
const shards = (folder: string) => files(join(data, folder), /\.json$/).map((f) => f.bytes);
const rows: [label: string, bytes: number, limit: number][] = [
  // Everything is counted, lazy or not: a visit downloads all of it within seconds.
  ['JS: app code (all but MapLibre)', sum(app.map((f) => f.bytes)), 100 * KB],
  ['JS: total including MapLibre', sum(js.map((f) => f.bytes)), 400 * KB],
  ['data: graph.bin', gzip(join(data, 'graph.bin')), 3 * MB],
  ['data: edges-geom.bin', gzip(join(data, 'edges-geom.bin')), 3 * MB],
  ['data: places.json', gzip(join(data, 'places.json')), 400 * KB],
  ['data: parks.json', gzip(join(data, 'parks.json')), 300 * KB],
  ['data: names/ (all)', sum(shards('names')), 1.5 * MB],
  ['data: addr/ (largest)', Math.max(...shards('addr')), 150 * KB],
  ['data: addr/ (all)', sum(shards('addr')), 6 * MB],
];

console.table(rows.map(([asset, bytes, budget]) => ({ asset, gzip: bytes, budget, ok: bytes <= budget })));
const over = rows.filter(([, bytes, limit]) => bytes > limit).map(([label]) => label);
if (over.length) {
  console.error(`over budget: ${over.join(', ')}`);
  process.exit(1);
}
