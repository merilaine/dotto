// Turns a PDF into Word, plain text or pictures.
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { FormatId } from '../formats.ts';
import type { Bytes, JobSettings, Made, Report } from '../types.ts';
import { inColumns, plainText, toLines, understand } from './layout.ts';
import { readPage, type PageContent } from './read.ts';
import { LockedError, closePdf, drawPage, mayCopy, openPdf, operations } from './view.ts';
import { makeWord } from './word.ts';

const bytesOf = async (canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Bytes> => {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) throw new Error('This page is too large for your browser.');
  return new Uint8Array(await blob.arrayBuffer());
};

const SHARP = 200 / 72; // 200 dots per inch, enough for printing

// Cuts pictures and drawings out of the drawn page. That way they look right,
// whatever colours or masks the PDF uses.
async function cutOut(doc: PDFDocumentProxy, index: number, page: PageContent) {
  const canvas = await drawPage(doc, index, page.width * SHARP, page.height * SHARP);
  const k = canvas.width / page.width;
  for (const p of page.pictures) {
    const part = document.createElement('canvas');
    part.width = Math.max(1, Math.round((p.x1 - p.x0) * k));
    part.height = Math.max(1, Math.round((p.y1 - p.y0) * k));
    part.getContext('2d')!.drawImage(canvas, -Math.round(p.x0 * k), -Math.round(p.y0 * k));
    p.image = p.photo ? { type: 'jpg', bytes: await bytesOf(part, 'image/jpeg', 0.88) } : { type: 'png', bytes: await bytesOf(part, 'image/png') };
    p.whole = p.x1 - p.x0 > page.width * 0.98 && p.y1 - p.y0 > page.height * 0.98;
    part.width = 0;
  }
  canvas.width = 0;
}

// Works like the converters in the workers.
export async function exportPdf(file: File, to: FormatId, { report, signal, settings }: { report: Report; signal?: AbortSignal; settings: JobSettings }): Promise<Made[]> {
  let doc: PDFDocumentProxy;
  try {
    doc = await openPdf(file);
  } catch (e) {
    throw e instanceof LockedError ? new Error('This PDF is locked with a password, so it cannot be converted.') : e;
  }
  try {
    if (!(await mayCopy(doc))) throw new Error('The author of this PDF does not allow copying from it.');
    const count = doc.numPages;
    const step = (i: number) => {
      signal?.throwIfAborted();
      report(`Page ${i + 1} of ${count}: ${Math.floor((i / count) * 100)}%`);
    };
    if (to === 'jpg' || to === 'png') {
      const out: Made[] = [];
      for (let i = 0; i < count; i++) {
        step(i);
        const { width, height } = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
        const k = Math.min(SHARP, (Number(settings.side) || 8000) / Math.max(width, height));
        const canvas = await drawPage(doc, i, width * k, height * k);
        out.push({ name: count > 1 ? `page ${String(i + 1).padStart(String(count).length, '0')}` : '', bytes: await bytesOf(canvas, to === 'jpg' ? 'image/jpeg' : 'image/png', (settings.quality ?? 90) / 100) });
        canvas.width = 0;
      }
      return out;
    }
    const pages: PageContent[] = [];
    const ops = await operations();
    for (let i = 0; i < count; i++) {
      step(i);
      const page = await doc.getPage(i + 1);
      const found = await readPage(page, ops);
      if (to === 'docx' && found.pictures.length) await cutOut(doc, i, found);
      page.cleanup();
      pages.push(found);
    }
    if (!pages.some((p) => p.items.length) && to === 'txt') throw new Error('There is no text in this PDF. It may be a scan, which is only a picture of the text.');
    if (to === 'txt') {
      const text = pages.map((p) => inColumns(p.items, p.width).flatMap((g) => plainText(toLines(g))).join('\n')).join('\n\n');
      return [{ name: '', bytes: new TextEncoder().encode(`${text}\n`) }];
    }
    return [{ name: '', bytes: makeWord(understand(pages)) }];
  } finally {
    closePdf(doc);
  }
}
