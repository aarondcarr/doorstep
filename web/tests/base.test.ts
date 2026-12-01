// @vitest-environment jsdom
/** The sub-path the site is served under, and the routing worker's plumbing. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { maplibreRequest } from '../scripts/vite-maplibre';
import { appBase } from '../src/app/base';
import type { Reply } from '../src/app/types';
import { workerBackend } from '../src/app/workerBackend';
import { createHandler } from '../src/app/workerCore';
import { FIXTURE_DIR } from './helpers';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('sub-path', () => {
  it('resolves the base against the page', () => {
    window.history.replaceState(null, '', '/doorstep/?e=gym');
    vi.stubEnv('BASE_URL', '/doorstep/');
    expect(appBase()).toBe(`${window.location.origin}/doorstep/`);
  });

  it('hands the worker an absolute data folder before any request', () => {
    const sent: unknown[] = [];
    vi.stubGlobal(
      'Worker',
      class {
        postMessage(message: unknown) {
          sent.push(message);
        }
        terminate() {}
      },
    );
    vi.stubEnv('BASE_URL', '/doorstep/');
    const backend = workerBackend();
    void backend.search('x').catch(() => {});
    expect(sent[0]).toEqual({ type: 'init', dataBase: `${window.location.origin}/doorstep/data/2026-11-18.0/` });
    expect(sent[1]).toMatchObject({ type: 'search' });
    backend.dispose();
  });

  it('serves MapLibre in development under whatever base is set', () => {
    expect(maplibreRequest('/assets/maplibre/maplibre-gl.mjs', '/')).toBe('maplibre-gl.mjs');
    expect(maplibreRequest('/doorstep/assets/maplibre/maplibre-gl.mjs?import', '/doorstep/')).toBe('maplibre-gl.mjs');
    expect(maplibreRequest('/assets/maplibre/maplibre-gl.mjs', '/doorstep/')).toBeUndefined();
    expect(maplibreRequest('/doorstep/assets/maplibre/other.mjs', '/doorstep/')).toBeUndefined();
  });
});

describe('routing worker', () => {
  const DATA = 'https://example.test/doorstep/data/r/';
  const NETWORK = ['meta.json', 'graph.bin', 'edges-geom.bin', 'places.json', 'parks.json'];
  const fileOf = (path: string) => readFile(join(FIXTURE_DIR, path));

  function start() {
    const replies: Reply[] = [];
    const asked: string[] = [];
    const failing = new Set<string>();
    const fetcher = async (input: string | URL | Request) => {
      const url = String(input);
      asked.push(url);
      const path = url.slice(DATA.length);
      if (!url.startsWith(DATA) || failing.has(path)) return new Response('', { status: 500 });
      return new Response(new Uint8Array(await fileOf(path)));
    };
    const handle = createHandler(DATA, (reply) => replies.push(reply), fetcher);
    const bytes = () => replies.flatMap((reply) => (reply.type === 'progress' ? [reply.bytes] : []));
    return { handle, asked, failing, bytes, replies };
  }

  const networkBytes = async () =>
    (await Promise.all(NETWORK.map(fileOf))).reduce((total, file) => total + file.length, 0);

  it('fetches from the folder the page gave it', async () => {
    const { handle, asked } = start();
    await handle({ id: 0, type: 'load' });
    expect(asked.sort()).toEqual(NETWORK.map((path) => DATA + path).sort());
  });

  it('loads again after a failed load, counting from zero', async () => {
    const { handle, failing, bytes, replies } = start();
    failing.add('graph.bin');
    await expect(handle({ id: 0, type: 'load' })).rejects.toThrow('graph.bin: HTTP 500');
    // The failed attempt's other downloads may still be finishing.
    await new Promise((resolve) => setTimeout(resolve, 100));
    replies.length = 0;
    failing.clear();
    await expect(handle({ id: 1, type: 'load' })).resolves.toBeNull();
    expect(Math.max(...bytes())).toBe(await networkBytes());
  });

  it('does not count search shards as network progress', async () => {
    const { handle, bytes } = start();
    await handle({ id: 0, type: 'search', query: '10 Alpha St' });
    expect(bytes()).toEqual([]);
    await handle({ id: 1, type: 'load' });
    expect(Math.max(...bytes())).toBe(await networkBytes());
  });
});
