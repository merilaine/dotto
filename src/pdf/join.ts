// Writes the new PDF, in a worker of its own that is thrown away afterwards.
import workerUrl from './worker.ts?worker&url';
import { startWorker } from '../guard.ts';
import type { Plan } from './plan.ts';

export interface JoinJob extends Plan {
  sources: { blob: Blob; password?: string }[];
}
export type JoinAnswer = { blob: Blob } | { error: string };

export async function join(job: JoinJob): Promise<Blob> {
  const worker = await startWorker(workerUrl);
  try {
    return await new Promise<Blob>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<JoinAnswer>) => ('error' in data ? reject(new Error(data.error)) : resolve(data.blob));
      worker.onerror = () => reject(new Error('The PDF could not be saved. It may be too large for your browser.'));
      worker.postMessage(job);
    });
  } finally {
    worker.terminate();
  }
}
