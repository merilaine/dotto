import createQpdf from '@neslinesli93/qpdf-wasm';
import wasmUrl from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';
import { write } from './plan.js';

self.onmessage = async ({ data: job }) => {
  try {
    const qpdf = await createQpdf({ noInitialRun: true, locateFile: () => new URL(wasmUrl, import.meta.url).href });
    qpdf.FS.mkdir('/in');
    // The files stay where they are and are read piece by piece.
    qpdf.FS.mount(qpdf.WORKERFS, { blobs: job.sources.map(({ blob }, i) => ({ name: `${i}.pdf`, data: blob })) }, '/in');
    self.postMessage({ blob: new Blob([write(qpdf, job)], { type: 'application/pdf' }) });
  } catch (e) {
    console.error(e);
    const full = /memory|allocation|array length|out of bounds/i.test(String(e?.message ?? e));
    self.postMessage({ error: full ? 'These files are too large for your browser. Try fewer pages at once.' : 'The PDF could not be saved. One of the files may be damaged.' });
  }
};
