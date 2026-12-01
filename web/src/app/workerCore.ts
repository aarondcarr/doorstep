/** What the routing worker does, apart from the message plumbing. */
import { loadAssets, type ReadAsset } from '../core/assets';
import { SearchIndex } from '../core/search';
import { Engine } from './engine';
import type { Reply, Request } from './types';

/**
 * @param dataBase absolute URL of the release's data folder, sent by the page.
 */
export function createHandler(dataBase: string, post: (reply: Reply) => void, fetcher: typeof fetch = fetch) {
  /** Fetches an asset, telling `count` about every chunk. */
  const reader =
    (count: (bytes: number) => void): ReadAsset =>
    async (path) => {
      const response = await fetcher(new URL(path, dataBase).href);
      if (!response.ok || !response.body) throw new Error(`${path}: HTTP ${response.status}`);
      const chunks: BlobPart[] = [];
      const stream = response.body.getReader();
      for (;;) {
        const { done, value } = await stream.read();
        if (done) break;
        chunks.push(value);
        count(value.byteLength);
      }
      return new Blob(chunks).arrayBuffer();
    };

  // Search needs only its own shards, so it works while the network still loads.
  // Its bytes are not part of the network's progress.
  const search = new SearchIndex(reader(() => {}));
  let engine: Promise<Engine> | undefined;

  const load = () => {
    // One counter per attempt: a retry starts again from zero.
    let loaded = 0;
    const counted = reader((bytes) => post({ type: 'progress', bytes: (loaded += bytes) }));
    return loadAssets(counted).then((assets) => new Engine(assets));
  };

  const getEngine = () => {
    if (!engine) {
      const attempt = load();
      engine = attempt;
      // A failed load (flaky network) must not be remembered.
      attempt.catch(() => {
        if (engine === attempt) engine = undefined;
      });
    }
    return engine;
  };

  return async function handle(request: Request): Promise<unknown> {
    switch (request.type) {
      case 'load':
        await getEngine();
        return null;
      case 'search':
        return search.search(request.query, 6);
      case 'locate':
        return (await getEngine()).locate(request.point);
      case 'route':
        return (await getEngine()).route(request.point, request.settings);
    }
  };
}
