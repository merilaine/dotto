import { FORMATS, type FormatId } from './formats.ts';
import { startWorker } from './guard.ts';
import { ROOT } from './root.ts';
import workerUrl from './worker.ts?worker&url';
import type { Answer, Bytes, Clip, CutOptions, Job, JobSettings, Made, Report, Result, Size } from './types.ts';

// Every lane is a worker with its own queue, one file at a time. Video and sound
// have a lane of their own, and so does cutting out, because its model is large.
// Photos and tables are shared out over a few lanes, so many of them go faster.
const cores = navigator.hardwareConcurrency || 2;
export const LANES = matchMedia('(pointer: coarse)').matches ? Math.min(2, cores) : Math.min(4, Math.max(1, cores >> 1));
interface Waiting {
  resolve: (files: Made[]) => void;
  reject: (error: Error) => void;
  report: Report;
}
interface Lane {
  worker: Worker | null;
  jobs: Map<number, Waiting>;
  last: Promise<void>;
  length: number;
  done: number;
}
const lanes: Record<string, Lane> = {};
const lane = (id: string): Lane => (lanes[id] ??= { worker: null, jobs: new Map(), last: Promise.resolve(), length: 0, done: 0 });
let nextId = 1;

function freest() {
  let best = lane('0');
  for (let i = 1; i < LANES; i++) if (lane(`${i}`).length < best.length) best = lane(`${i}`);
  return best;
}

async function getWorker(at: Lane): Promise<Worker> {
  if (at.worker) return at.worker;
  const worker = await startWorker(workerUrl);
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    const job = at.jobs.get(data.id);
    if ('progress' in data) return job?.report(data.progress);
    at.jobs.delete(data.id);
    if ('error' in data) job?.reject(new Error(data.error));
    else job?.resolve(data.files);
  };
  worker.onerror = () => stop(at, new Error('The converter stopped. The file may be too large for your browser.'));
  at.worker = worker;
  return worker;
}

function stop(at: Lane, error = new Error('Stopped')) {
  at.worker?.terminate();
  at.worker = null;
  at.done = 0;
  for (const job of at.jobs.values()) job.reject(error);
  at.jobs.clear();
}

// After a long list: gives the memory of idle workers back.
export function rest() {
  for (const [id, at] of Object.entries(lanes)) if (id !== 'cut' && !at.length) stop(at);
}

// SVG is the one format only the page itself can draw.
async function drawSvg(file: File): Promise<ImageBitmap> {
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.nodeName !== 'svg') throw new Error('This SVG file could not be read. It may be damaged.');
  const size = (name: string) => {
    const value = svg.getAttribute(name) ?? '';
    return /^\s*[\d.]+(px)?\s*$/.test(value) ? parseFloat(value) : 0;
  };
  const box = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  let w = size('width');
  let h = size('height');
  if (!(w && h)) [w, h] = box[2] > 0 && box[3] > 0 ? [box[2], box[3]] : [512, 512];
  if (!svg.hasAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  // Vector art has no real size, so small icons are drawn large enough to use.
  const k = Math.max(1, 1024 / Math.max(w, h));
  w = Math.max(1, Math.round(w * k));
  h = Math.max(1, Math.round(h * k));
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
    return await createImageBitmap(canvas);
  } catch {
    throw new Error('This SVG file could not be read. It may be damaged.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

const safeName = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'file';

// Packs files one after another, so that hundreds of photos do not have to fit in
// the memory at once. folder: where in the ZIP the file goes.
export async function zip(entries: { name: string; blob: Blob; folder?: string }[]): Promise<Blob> {
  const { Zip, ZipDeflate, ZipPassThrough } = await import('fflate');
  const used = new Set<string>();
  const parts: Blob[] = [];
  let chunks: Bytes[] = [];
  let size = 0;
  let failed = null as Error | null;
  const pack = new Zip((e, chunk) => {
    if (e) failed = e;
    else {
      chunks.push(chunk as Bytes);
      size += chunk.length;
    }
  });
  for (const { name, blob, folder = '' } of entries) {
    const dot = name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length;
    const path = (n: number) => `${folder ? `${folder}/` : ''}${n === 1 ? name : `${name.slice(0, dot)} (${n})${name.slice(dot)}`}`;
    let n = 1;
    while (used.has(path(n).toLowerCase())) n++;
    used.add(path(n).toLowerCase());
    // Photos, videos and music do not get smaller in a ZIP. Tables do.
    const packed = /^text|json|xml|yaml|bmp|x-tga|pixmap|wav|aiff/.test(blob.type);
    const file = packed ? new ZipDeflate(path(n), { level: 6 }) : new ZipPassThrough(path(n));
    pack.add(file);
    file.push(new Uint8Array(await blob.arrayBuffer()), true);
    if (failed) throw failed;
    // The browser may keep a finished part on the disk.
    if (size > 50_000_000) {
      parts.push(new Blob(chunks));
      chunks = [];
      size = 0;
    }
  }
  pack.end();
  if (failed) throw failed;
  return new Blob([...parts, ...chunks], { type: 'application/zip' });
}

// Returns { name, blob } ready to download.
// cut: remove the background first. mask: the object as found in an earlier run.
// logo: keep only the drawing. changes: made by hand, see src/image/touch.ts.
// touch: give the pictures to touch up instead.
// settings: see src/settings.ts. onlySmaller: keep the original if it is smaller.
// report(text) is called with news on the way.
interface Options extends CutOptions {
  size?: Size;
  clip?: Clip | null;
  settings?: JobSettings;
  onlySmaller?: boolean;
  report?: Report;
  signal?: AbortSignal;
}

export async function convert(file: File, from: FormatId, to: FormatId, { cut = false, mask, logo, changes, touch, size = 'best', clip = null, settings = {}, onlySmaller = false, report = () => {}, signal }: Options = {}): Promise<Result> {
  if (from === 'pdf' && to !== 'pdf') {
    const { exportPdf } = await import('./pdf/export.ts');
    return finish(file, to, await exportPdf(file, to, { report, signal, settings }));
  }
  const moving = from === 'gif' && !cut && ['gif', 'webp', 'mp4', 'webm'].includes(to);
  const media = moving || ['video', 'audio'].includes(FORMATS[from].family);
  const at = media ? lane('media') : from === 'pdf' ? lane('pdf') : cut ? lane('cut') : freest();
  const job: Job = { id: nextId++, from, to, cut, mask, logo, changes, touch, size, clip, settings, base: ROOT };
  const before = at.last;
  let next = () => {};
  at.last = new Promise<void>((resolve) => (next = resolve));
  at.length++;
  await before;
  const quit = () => stop(at, signal?.reason);
  let files: Made[];
  try {
    signal?.throwIfAborted();
    const transfer: Transferable[] = [];
    if (from === 'svg') {
      job.bitmap = await drawSvg(file);
      transfer.push(job.bitmap);
    } else if (media || from === 'pdf') {
      job.file = file; // read piece by piece, so big files fit
    } else {
      try {
        job.bytes = new Uint8Array(await file.arrayBuffer());
      } catch {
        throw new Error('This file could not be opened. It may have been moved or deleted.');
      }
      transfer.push(job.bytes.buffer);
    }
    const worker = await getWorker(at);
    signal?.throwIfAborted();
    files = await new Promise<Made[]>((resolve, reject) => {
      signal?.addEventListener('abort', quit, { once: true });
      at.jobs.set(job.id, { resolve, reject, report });
      worker.postMessage(job, transfer);
    });
  } finally {
    signal?.removeEventListener('abort', quit);
    at.length--;
    next();
  }
  // A new worker now and then, because some packages never give memory back.
  if (media || from === 'pdf' ? file.size > 50_000_000 : !cut && ++at.done >= 40) stop(at);
  return finish(file, to, files, { cut, onlySmaller });
}

async function finish(file: File, to: FormatId, files: Made[], { cut = false, onlySmaller = false } = {}): Promise<Result> {
  const { mime, ext } = FORMATS[to];
  const base = (file.name.replace(/\.[^.]+$/, '') || 'file') + (cut ? ' - no background' : '');
  const out = files.map((f) => ({
    name: f.name ? `${base} - ${safeName(f.name)}.${ext[0]}` : `${base}.${ext[0]}`,
    blob: new Blob([f.bytes], { type: mime }),
  }));
  // Some files are already as small as they get. Then the original is the best one.
  if (onlySmaller && out[0].blob.size >= file.size) return { name: file.name, blob: file, same: true };
  if (out.length === 1) return { ...out[0], preview: files[0].preview, mask: files[0].mask, note: files[0].note };
  return { name: `${base}.zip`, blob: await zip(out) };
}
