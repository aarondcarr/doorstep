/**
 * A static server that behaves like a project site: files exist only under the
 * sub-path, and anything else is a real 404 (no single-page-app fallback, which
 * would hide a wrong URL).
 * npx tsx scripts/pages-server.ts <folder> </sub-path/> <port>
 */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

const [folder, base, port] = process.argv.slice(2);
if (!folder || !base?.startsWith('/') || !base.endsWith('/') || !Number(port)) {
  throw new Error('usage: pages-server.ts <folder> </sub-path/> <port>');
}
const root = resolve(folder);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.pmtiles': 'application/octet-stream',
};

createServer((request, response) => {
  const missing = () => {
    response.writeHead(404, { 'Content-Type': 'text/plain' });
    response.end('Not found');
  };
  const path = new URL(request.url ?? '/', 'http://localhost').pathname;
  if (!path.startsWith(base)) return missing();
  let file: string;
  try {
    file = join(root, decodeURIComponent(path.slice(base.length)) || 'index.html');
  } catch {
    return missing();
  }
  if (!file.startsWith(root + sep)) return missing();
  readFile(file).then((body) => {
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    // Byte ranges, like GitHub Pages: the PMTiles basemap reads its files in ranges.
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    if (range) {
      const start = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : body.length - 1, body.length - 1);
      if (start > end) {
        response.writeHead(416, { 'Content-Range': `bytes */${body.length}` });
        return response.end();
      }
      response.writeHead(206, {
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${end}/${body.length}`,
        'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes',
      });
      return response.end(body.subarray(start, end + 1));
    }
    response.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length, 'Accept-Ranges': 'bytes' });
    response.end(body);
  }, missing);
}).listen(Number(port), () => console.log(`serving ${root} at http://localhost:${port}${base}`));
