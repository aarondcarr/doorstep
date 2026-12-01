/** The routing worker: loads the assets once and answers the UI's requests. */
import type { Init, Reply, Request } from './types';
import { createHandler } from './workerCore';

const scope = self as unknown as {
  postMessage(reply: Reply): void;
  onmessage: ((event: MessageEvent<Init | Request>) => void) | null;
};

let handle: ReturnType<typeof createHandler>;

scope.onmessage = ({ data }) => {
  // Always the first message: only the page knows where the site lives.
  if (data.type === 'init') {
    handle = createHandler(data.dataBase, (reply) => scope.postMessage(reply));
    return;
  }
  handle(data).then(
    (value) => scope.postMessage({ type: 'done', id: data.id, value }),
    (error: Error) => scope.postMessage({ type: 'failed', id: data.id, message: error.message }),
  );
};
