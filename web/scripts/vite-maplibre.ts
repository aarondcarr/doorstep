/**
 * Serves MapLibre's own ES modules unbundled under assets/maplibre/. The page
 * and MapLibre's worker both import maplibre-gl-shared.mjs, so the browser
 * downloads it once; bundling the worker separately would ship it twice.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const FILES = ['maplibre-gl.mjs', 'maplibre-gl-shared.mjs', 'maplibre-gl-worker.mjs'];
const dist = join(import.meta.dirname, '../node_modules/maplibre-gl/dist');
const read = (file: string) => readFileSync(join(dist, file), 'utf8').replace(/\n\/\/# sourceMappingURL=.*$/m, '');

/** The MapLibre file a dev-server request asks for, under the configured base. */
export function maplibreRequest(url: string | undefined, base: string): string | undefined {
  const path = url?.split('?')[0];
  return FILES.find((name) => path === `${base}assets/maplibre/${name}`);
}

export function maplibreFiles(): Plugin {
  return {
    name: 'maplibre-files',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = maplibreRequest(request.url, server.config.base);
        if (!file) return next();
        response.setHeader('Content-Type', 'text/javascript');
        response.end(read(file));
      });
    },
    generateBundle() {
      for (const file of FILES) {
        this.emitFile({ type: 'asset', fileName: `assets/maplibre/${file}`, source: read(file) });
      }
    },
  };
}
