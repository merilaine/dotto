// Writes the new PDF, in a worker of its own that is thrown away afterwards.
import workerUrl from './worker.js?worker&url';
import { startWorker } from '../guard.js';

// sources: [{ blob, password }]. pages: [{ source, index, turn }] in the new order.
// main: the source whose bookmarks, title and protection are kept, or -1.
export async function join(job) {
  const worker = await startWorker(workerUrl);
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data.blob));
      worker.onerror = () => reject(new Error('The PDF could not be saved. It may be too large for your browser.'));
      worker.postMessage(job);
    });
  } finally {
    worker.terminate();
  }
}
