/** The Backend that talks to the routing worker. */
import { appBase } from './base';
import type { Backend, Init, Reply, Request } from './types';

type Body = Request extends infer R ? (R extends Request ? Omit<R, 'id'> : never) : never;

export function workerBackend(): Backend {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const init: Init = { type: 'init', dataBase: new URL('data/2026-11-18.0/', appBase()).href };
  worker.postMessage(init);
  const pending = new Map<number, { resolve(value: never): void; reject(error: Error): void }>();
  let onProgress: (bytes: number) => void = () => {};
  let nextId = 0;

  const failAll = (error: Error) => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  worker.onerror = (event) => failAll(new Error(event.message || 'the routing worker failed'));
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (data.type === 'progress') return onProgress(data.bytes);
    const call = pending.get(data.id);
    pending.delete(data.id);
    if (data.type === 'done') call?.resolve(data.value as never);
    else call?.reject(new Error(data.message));
  };

  const send = <T>(body: Body) =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      worker.postMessage({ ...body, id });
    });

  return {
    load(report) {
      onProgress = report;
      return send<void>({ type: 'load' });
    },
    search: (query) => send({ type: 'search', query }),
    locate: (point) => send({ type: 'locate', point }),
    route: (point, settings) => send({ type: 'route', point, settings }),
    dispose() {
      worker.terminate();
      failAll(new Error('disposed'));
    },
  };
}
