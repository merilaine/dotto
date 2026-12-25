// Removes the background with the IS-Net model. It runs on the device: the
// model is downloaded once and the picture never leaves the browser.
import * as ort from 'onnxruntime-web/wasm';
import type { Bytes, Change, JobSettings, Report, Rgb } from '../types.ts';
import { apply, keepDrawing } from './touch.ts';

const SIDE = 1024; // the size the model works at
const PARTS = ['cutout-1.bin', 'cutout-2.bin'];
const BYTES = 46_724_560;
const CACHE = 'dotto-model-1';

ort.env.wasm.numThreads = 1; // more threads need server settings GitHub Pages does not have
ort.env.logLevel = 'error';

let session: ort.InferenceSession | null = null;

async function download(url: string, onBytes: (count: number, saved: boolean) => void): Promise<ArrayBuffer> {
  const cache = await globalThis.caches?.open(CACHE).catch(() => null);
  const saved = await cache?.match(url).catch(() => null);
  const response = saved ?? (await fetch(url));
  if (!response.ok) throw new Error('missing');
  const chunks: Bytes[] = [];
  const reader = response.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    onBytes(value.length, Boolean(saved));
  }
  const blob = new Blob(chunks);
  if (!saved) await cache?.put(url, new Response(blob)).catch(() => {});
  return blob.arrayBuffer();
}

async function load(base: string, report: Report) {
  let got = 0;
  const count = (n: number, saved: boolean) => {
    got += n;
    if (!saved) report(`Downloading the cutout tool: ${Math.round(got / 1e6)} of ${Math.round(BYTES / 1e6)} MB. Only the first time.`);
  };
  let parts: ArrayBuffer[];
  try {
    parts = await Promise.all(PARTS.map((p) => download(new URL(`model/${p}`, base).href, count)));
  } catch {
    throw new Error('The cutout tool could not be downloaded. Check the internet connection and try again.');
  }
  report('Getting ready…');
  const model = new Uint8Array(parts[0].byteLength + parts[1].byteLength);
  model.set(new Uint8Array(parts[0]));
  model.set(new Uint8Array(parts[1]), parts[0].byteLength);
  return ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
}

const context = (w: number, h: number) => new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;

function resize(source: OffscreenCanvas, w: number, h: number) {
  const ctx = context(w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  return ctx;
}

// Average over a square, twice, which is close to a soft blur.
type Plane = Float32Array<ArrayBuffer>;
function blur(src: Plane, w: number, h: number, r: number): Plane {
  let a = src;
  for (let pass = 0; pass < 2; pass++) {
    for (const [len, lines, step, jump] of [[w, h, 1, w], [h, w, w, 1]]) {
      const out = new Float32Array(a.length);
      for (let l = 0; l < lines; l++) {
        const o = l * jump;
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += a[o + Math.min(len - 1, Math.max(0, i)) * step];
        for (let i = 0; i < len; i++) {
          out[o + i * step] = sum / (2 * r + 1);
          sum += a[o + Math.min(len - 1, i + r + 1) * step] - a[o + Math.max(0, i - r) * step];
        }
      }
      a = out;
    }
  }
  return a;
}

// Around hair and soft edges the old background shines through. Work out the
// colours of the object and of the background nearby, to take the latter away.
function nearbyColours(small: Uint8ClampedArray, mask: Plane, w: number, h: number) {
  const at = (inside: boolean) => {
    const weight = new Float32Array(w * h);
    for (let i = 0; i < weight.length; i++) weight[i] = (inside ? mask[i] : 1 - mask[i]) ** 3 + 1e-4;
    const total = blur(weight, w, h, 9);
    return [0, 1, 2].map((c) => {
      const v = new Float32Array(w * h);
      for (let i = 0; i < v.length; i++) v[i] = small[i * 4 + c] * weight[i];
      const b = blur(v, w, h, 9);
      for (let i = 0; i < b.length; i++) b[i] /= total[i];
      return b;
    });
  };
  const pack = (channels: Plane[]) => {
    const img = new ImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      for (let c = 0; c < 3; c++) img.data[i * 4 + c] = channels[c][i];
      img.data[i * 4 + 3] = 255;
    }
    const ctx = context(w, h);
    ctx.putImageData(img, 0, 0);
    return ctx.canvas;
  };
  return { front: pack(at(true)), back: pack(at(false)) };
}

// Finds the object. Slow, so the answer is kept for when only a setting changes.
async function findObject(small: Uint8ClampedArray, base: string, report: Report): Promise<Bytes> {
  session ??= await load(base, report);
  report('Removing the background…');
  const n = SIDE * SIDE;
  const input = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = small[i * 4 + c] / 255 - 0.5;
  const result = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIDE, SIDE]) });
  const found = result[session.outputNames[0]].data as Float32Array;
  let top = 0;
  for (const v of found) if (v > top) top = v;
  if (top < 0.3) throw new Error('Dotto could not find an object in this picture. Try one with a clear subject.');
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = Math.min(255, Math.max(0, ((found[i] / top - 0.03) / 0.94) * 255));
  return mask;
}

const BACKGROUND: Record<string, Rgb> = { white: [255, 255, 255], black: [0, 0, 0] };

// Cuts off rows and columns without a visible part of the object.
function crop(image: ImageData): ImageData {
  const { width, height, data } = image;
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 20) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  if (right < 0) return image;
  const space = Math.round(Math.max(right - left, bottom - top) * 0.02);
  [left, top] = [Math.max(0, left - space), Math.max(0, top - space)];
  [right, bottom] = [Math.min(width - 1, right + space), Math.min(height - 1, bottom + space)];
  const out = new ImageData(right - left + 1, bottom - top + 1);
  for (let y = 0; y < out.height; y++) {
    const from = ((y + top) * width + left) * 4;
    out.data.set(data.subarray(from, from + out.width * 4), y * out.width * 4);
  }
  return out;
}

function paint(image: ImageData, [r, g, b]: Rgb) {
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    data[i] = data[i] * a + r * (1 - a);
    data[i + 1] = data[i + 1] * a + g * (1 - a);
    data[i + 2] = data[i + 2] * a + b * (1 - a);
    data[i + 3] = 255;
  }
}

interface Options {
  mask?: Bytes; // from an earlier run with the same picture
  logo?: boolean;
  changes?: Change[];
  settings: JobSettings;
  base: string;
  report: Report;
}
// plain: the picture before the changes by hand and the settings
interface Cut {
  image: ImageData;
  mask?: Bytes;
  plain: ImageData;
}

export async function removeBackground(image: ImageData, { mask: known, logo, changes = [], settings, base, report }: Options): Promise<Cut> {
  if (logo) {
    // Try the whole picture first: a logo on a plain ground needs no model.
    const out = new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
    if (keepDrawing(out)) return { image: finish(out, image, changes, settings), mask: known, plain: out };
  }
  const { width, height } = image;
  const full = context(width, height);
  full.putImageData(image, 0, 0);
  const small = resize(full.canvas, SIDE, SIDE).getImageData(0, 0, SIDE, SIDE).data;
  const found = known ?? (await findObject(small, base, report));

  const n = SIDE * SIDE;
  let mask = Float32Array.from(found, (v) => v / 255);
  if (settings.edges === 'soft') mask = blur(mask, SIDE, SIDE, 2);
  if (settings.edges === 'sharp') mask = mask.map((v) => Math.min(1, Math.max(0, (v - 0.62) * 3.2 + 0.5)));
  const maskImage = new ImageData(SIDE, SIDE);
  for (let i = 0; i < n; i++) {
    maskImage.data[i * 4] = mask[i] * 255;
    maskImage.data[i * 4 + 3] = 255;
  }

  const { front, back } = nearbyColours(small, mask, SIDE, SIDE);
  const maskSmall = context(SIDE, SIDE);
  maskSmall.putImageData(maskImage, 0, 0);

  // Large photos go strip by strip, to use less memory.
  const out = new ImageData(new Uint8ClampedArray(image.data), width, height);
  const strip = 512;
  for (let y0 = 0; y0 < height; y0 += strip) {
    const h = Math.min(strip, height - y0);
    const [m, f, b] = [maskSmall.canvas, front, back].map((src) => {
      const ctx = context(width, h);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, 0, -y0, width, height);
      return ctx.getImageData(0, 0, width, h).data;
    });
    const base0 = y0 * width * 4;
    for (let i = 0; i < m.length; i += 4) {
      const o = base0 + i;
      const a = m[i] / 255;
      if (a > 0.004 && a < 0.996) {
        for (let c = 0; c < 3; c++) {
          const mixed = out.data[o + c];
          out.data[o + c] = f[i + c] + a * (mixed - a * f[i + c] - (1 - a) * b[i + c]);
        }
      }
      out.data[o + 3] = out.data[o + 3] * a;
    }
  }
  if (logo) keepDrawing(out);
  return { image: finish(out, image, changes, settings), mask: found, plain: out };
}

// The changes made by hand, then the settings for the result.
function finish(plain: ImageData, original: ImageData, changes: Change[], settings: JobSettings): ImageData {
  let out = plain;
  if (changes.length) {
    out = new ImageData(new Uint8ClampedArray(plain.data), plain.width, plain.height);
    for (const change of changes) apply(out, original, change);
  }
  if (settings.crop) out = crop(out);
  if (settings.background && settings.background !== 'none') {
    if (out === plain) out = new ImageData(new Uint8ClampedArray(plain.data), plain.width, plain.height);
    const { colour = '#ffffff' } = settings;
    const part = (i: number) => parseInt(colour.slice(i, i + 2), 16);
    paint(out, BACKGROUND[settings.background] ?? [part(1), part(3), part(5)]);
  }
  return out;
}

// A small picture to show on the page.
export async function preview(image: ImageData, wide = 900, tall = 640): Promise<Blob> {
  const ctx = context(image.width, image.height);
  ctx.putImageData(image, 0, 0);
  const k = Math.min(1, wide / image.width, tall / image.height);
  const canvas = resize(ctx.canvas, Math.max(1, Math.round(image.width * k)), Math.max(1, Math.round(image.height * k))).canvas;
  return canvas.convertToBlob({ type: 'image/png' });
}
