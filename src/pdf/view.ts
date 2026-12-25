// Opens PDFs and draws their pages, with the viewer that is also in Firefox.
import type { PDFDocumentProxy, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.mjs?worker&url';
import { startWorker } from '../guard.ts';
import { ROOT } from '../root.ts';

type Library = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let loading: Promise<{ pdfjs: Library; worker: PDFWorker }> | null = null;

function library() {
  const started = (loading ??= (async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    // Its types only know null here, but a worker of one's own is allowed.
    return { pdfjs, worker: new pdfjs.PDFWorker({ port: (await startWorker(workerUrl)) as unknown as null }) };
  })());
  started.catch(() => (loading = null));
  return started;
}

const DAMAGED = 'This PDF could not be read. It may be damaged.';

// The PDF needs a password, or another one.
export class LockedError extends Error {}

export async function openPdf(blob: Blob, password?: string): Promise<PDFDocumentProxy> {
  const { pdfjs, worker } = await library();
  const parts = `${ROOT}pdf/`;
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
    if (e instanceof Error && e.name === 'PasswordException') throw new LockedError('This is not the right password.');
    console.error(e);
    throw new Error(DAMAGED);
  }
}

export const closePdf = (doc?: PDFDocumentProxy | null) => doc?.loadingTask.destroy().catch(() => {});

// Some authors forbid changes to their PDF. Null means that everything is allowed.
const CHANGE = 0x08;
const COPY = 0x10;
const ASSEMBLE = 0x400;
export async function mayChange(doc: PDFDocumentProxy) {
  const allowed = await doc.getPermissions();
  return !allowed || allowed.has(CHANGE) || allowed.has(ASSEMBLE);
}

export async function mayCopy(doc: PDFDocumentProxy) {
  const allowed = await doc.getPermissions();
  return !allowed || allowed.has(COPY);
}

export const operations = async () => (await library()).pdfjs.OPS;

// Draws a page so that it fits into width and height. index counts from 0, and
// turn is added to the way the page is stored.
export async function drawPage(doc: PDFDocumentProxy, index: number, width: number, height: number, turn = 0): Promise<HTMLCanvasElement> {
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
