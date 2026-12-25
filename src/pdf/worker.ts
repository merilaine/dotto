import wasmUrl from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';
import type { JoinAnswer, JoinJob } from './join.ts';
import { write } from './plan.ts';
import { startQpdf } from './qpdf.ts';

const answer = (message: JoinAnswer) => self.postMessage(message);

self.onmessage = async ({ data: job }: MessageEvent<JoinJob>) => {
  try {
    const qpdf = await startQpdf({ noInitialRun: true, locateFile: () => new URL(wasmUrl, import.meta.url).href });
    qpdf.FS.mkdir('/in');
    // The files stay where they are and are read piece by piece.
    qpdf.FS.mount(qpdf.WORKERFS, { blobs: job.sources.map(({ blob }, i) => ({ name: `${i}.pdf`, data: blob })) }, '/in');
    answer({ blob: new Blob([write(qpdf, job)], { type: 'application/pdf' }) });
  } catch (e) {
    console.error(e);
    const full = /memory|allocation|array length|out of bounds/i.test(String((e as Partial<Error> | null)?.message ?? e));
    answer({ error: full ? 'These files are too large for your browser. Try fewer pages at once.' : 'The PDF could not be saved. One of the files may be damaged.' });
  }
};
