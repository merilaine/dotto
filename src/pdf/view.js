// Opens PDFs and draws their pages, with the viewer that is also in Firefox.
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.mjs?worker&url';
import { startWorker } from '../guard.js';

let loading = null;

function library() {
  loading ??= (async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    return { pdfjs, worker: new pdfjs.PDFWorker({ port: await startWorker(workerUrl) }) };
  })();
  loading.catch(() => (loading = null));
  return loading;
}

const DAMAGED = 'This PDF could not be read. It may be damaged.';

// Fails with { locked: true } when the PDF needs a password.
export async function openPdf(blob, password) {
  const { pdfjs, worker } = await library();
  const parts = new URL('pdf/', document.baseURI).href;
  try {
    return await pdfjs.getDocument({
      data: new Uint8Array(await blob.arrayBuffer()),
      password,
      worker,
      verbosity: 0,
      fontExtraProperties: true, // the names of the fonts, for Word
      cMapUrl: `${parts}cmaps/`,
      standardFontDataUrl: `${parts}standard_fonts/`,
      iccUrl: `${parts}iccs/`,
      wasmUrl: `${parts}wasm/`,
    }).promise;
  } catch (e) {
    if (e?.name === 'PasswordException') throw Object.assign(new Error('This is not the right password.'), { locked: true });
    console.error(e);
    throw new Error(DAMAGED);
  }
}

export const closePdf = (doc) => doc?.loadingTask.destroy().catch(() => {});

// Some authors forbid changes to their PDF. Null means that everything is allowed.
const CHANGE = 0x08;
const COPY = 0x10;
const ASSEMBLE = 0x400;
export async function mayChange(doc) {
  const allowed = await doc.getPermissions();
  return !allowed || allowed.has(CHANGE) || allowed.has(ASSEMBLE);
}

export async function mayCopy(doc) {
  const allowed = await doc.getPermissions();
  return !allowed || allowed.has(COPY);
}

export const operations = async () => (await library()).pdfjs.OPS;

// Draws a page so that it fits into width and height. index counts from 0, and
// turn is added to the way the page is stored.
export async function drawPage(doc, index, width, height, turn = 0) {
  const page = await doc.getPage(index + 1);
  const rotation = (page.rotate + turn) % 360;
  const full = page.getViewport({ scale: 1, rotation });
  const viewport = page.getViewport({ scale: Math.min(width / full.width, height / full.height), rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  await page.render({ canvas, viewport, background: '#fff' }).promise;
  page.cleanup();
  return canvas;
}
