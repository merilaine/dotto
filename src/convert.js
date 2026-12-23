import { FORMATS } from './formats.js';

// Video and sound get a worker of their own. It can be stopped, or thrown away
// after a big file to free the memory, without losing the other tools.
const workers = { media: null, other: null };
const waiting = { media: new Map(), other: new Map() };
let nextId = 1;
const turn = { media: Promise.resolve(), other: Promise.resolve() }; // one file at a time in each worker

function getWorker(kind) {
  if (workers[kind]) return workers[kind];
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    const job = waiting[kind].get(data.id);
    if (data.progress) return job?.report(data.progress);
    waiting[kind].delete(data.id);
    if (data.error) job?.reject(new Error(data.error));
    else job?.resolve(data.files);
  };
  worker.onerror = () => stop(kind, new Error('The converter stopped. The file may be too large for your browser.'));
  workers[kind] = worker;
  return worker;
}

function stop(kind, error) {
  workers[kind]?.terminate();
  workers[kind] = null;
  for (const job of waiting[kind].values()) job.reject(error);
  waiting[kind].clear();
}

// SVG is the one format only the page itself can draw.
async function drawSvg(file) {
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.nodeName !== 'svg') throw new Error('This SVG file could not be read. It may be damaged.');
  const size = (name) => (/^\s*[\d.]+(px)?\s*$/.test(svg.getAttribute(name) ?? '') ? parseFloat(svg.getAttribute(name)) : 0);
  const box = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  let w = size('width');
  let h = size('height');
  if (!(w && h)) [w, h] = box[2] > 0 && box[3] > 0 ? [box[2], box[3]] : [512, 512];
  if (!svg.hasAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  // Vector art has no real size, so small icons are drawn large enough to use.
  const k = Math.max(1, 1024 / Math.max(w, h));
  w = Math.max(1, Math.round(w * k));
  h = Math.max(1, Math.round(h * k));
  svg.setAttribute('width', w);
  svg.setAttribute('height', h);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    return await createImageBitmap(canvas);
  } catch {
    throw new Error('This SVG file could not be read. It may be damaged.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

const safeName = (s) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'file';

export async function zip(entries) {
  const { zip: pack } = await import('fflate');
  const used = new Set();
  const tree = {};
  for (const { name, blob } of entries) {
    const dot = name.lastIndexOf('.');
    let unique = name;
    for (let n = 2; used.has(unique.toLowerCase()); n++) unique = `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
    used.add(unique.toLowerCase());
    tree[unique] = new Uint8Array(await blob.arrayBuffer());
  }
  const bytes = await new Promise((resolve, reject) => pack(tree, { level: 1 }, (e, out) => (e ? reject(e) : resolve(out))));
  return new Blob([bytes], { type: 'application/zip' });
}

// Returns { name, blob } ready to download.
// cut: remove the background first. mask: the object as found in an earlier run.
// logo: keep only the drawing. changes: made by hand, see src/image/touch.js.
// touch: give the pictures to touch up instead.
// settings: see src/settings.js. onlySmaller: keep the original if it is smaller.
// report(text) is called with news on the way.
export async function convert(file, from, to, { cut = false, mask, logo, changes, touch, size = 'best', clip = null, settings = {}, onlySmaller = false, report = () => {}, signal } = {}) {
  const moving = from === 'gif' && !cut && ['gif', 'webp', 'mp4', 'webm'].includes(to);
  const kind = moving || ['video', 'audio'].includes(FORMATS[from].family) ? 'media' : 'other';
  const job = { id: nextId++, from, to, cut, mask, logo, changes, touch, size, clip, settings, base: document.baseURI };
  const transfer = [];
  if (from === 'svg') {
    job.bitmap = await drawSvg(file);
    transfer.push(job.bitmap);
  } else if (kind === 'media') {
    job.file = file; // read piece by piece, so big videos fit
  } else {
    try {
      job.bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      throw new Error('This file could not be opened. It may have been moved or deleted.');
    }
    transfer.push(job.bytes.buffer);
  }
  const before = turn[kind];
  let next;
  turn[kind] = new Promise((resolve) => (next = resolve));
  await before;
  let files;
  const quit = () => stop(kind, signal.reason);
  try {
    signal?.throwIfAborted();
    files = await new Promise((resolve, reject) => {
      signal?.addEventListener('abort', quit, { once: true });
      const worker = getWorker(kind);
      waiting[kind].set(job.id, { resolve, reject, report });
      worker.postMessage(job, transfer);
    });
  } finally {
    signal?.removeEventListener('abort', quit);
    next();
  }
  if (kind === 'media' && file.size > 50_000_000) stop(kind);
  const { mime, ext } = FORMATS[to];
  const base = (file.name.replace(/\.[^.]+$/, '') || 'file') + (cut ? ' - no background' : '');
  const out = files.map((f) => ({
    name: f.name ? `${base} - ${safeName(f.name)}.${ext[0]}` : `${base}.${ext[0]}`,
    blob: new Blob([f.bytes], { type: mime }),
  }));
  // Some files are already as small as they get. Then the original is the best one.
  if (onlySmaller && out[0].blob.size >= file.size) return { name: file.name, blob: file, same: true };
  if (out.length === 1) return { ...out[0], preview: files[0].preview, mask: files[0].mask };
  return { name: `${base}.zip`, blob: await zip(out) };
}
