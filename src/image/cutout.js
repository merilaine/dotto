// Removes the background with the IS-Net model. It runs on the device: the
// model is downloaded once and the picture never leaves the browser.
import * as ort from 'onnxruntime-web/wasm';

const SIDE = 1024; // the size the model works at
const PARTS = ['cutout-1.bin', 'cutout-2.bin'];
const BYTES = 46_724_560;
const CACHE = 'dotto-model-1';

ort.env.wasm.numThreads = 1; // more threads need server settings GitHub Pages does not have
ort.env.logLevel = 'error';

let session = null;

async function download(url, onBytes) {
  const cache = await globalThis.caches?.open(CACHE).catch(() => null);
  const saved = await cache?.match(url).catch(() => null);
  const response = saved ?? (await fetch(url));
  if (!response.ok) throw new Error('missing');
  const chunks = [];
  const reader = response.body.getReader();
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

async function load(base, report) {
  let got = 0;
  const count = (n, saved) => {
    got += n;
    if (!saved) report(`Downloading the cutout tool: ${Math.round(got / 1e6)} of ${Math.round(BYTES / 1e6)} MB. Only the first time.`);
  };
  let parts;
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

const context = (w, h) => new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });

function resize(source, w, h) {
  const ctx = context(w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  return ctx;
}

// Average over a square, twice, which is close to a soft blur.
function blur(src, w, h, r) {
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
function nearbyColours(small, mask, w, h) {
  const at = (inside) => {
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
  const pack = (channels) => {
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

export async function removeBackground(image, base, report) {
  session ??= await load(base, report);
  report('Removing the background…');

  const { width, height } = image;
  const full = context(width, height);
  full.putImageData(image, 0, 0);
  const small = resize(full.canvas, SIDE, SIDE).getImageData(0, 0, SIDE, SIDE).data;

  const n = SIDE * SIDE;
  const input = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = small[i * 4 + c] / 255 - 0.5;
  const result = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIDE, SIDE]) });
  const mask = Float32Array.from(result[session.outputNames[0]].data);

  let top = 0;
  for (const v of mask) if (v > top) top = v;
  if (top < 0.3) throw new Error('Dotto could not find an object in this picture. Try one with a clear subject.');
  const maskImage = new ImageData(SIDE, SIDE);
  for (let i = 0; i < n; i++) {
    mask[i] = Math.min(1, Math.max(0, (mask[i] / top - 0.03) / 0.94));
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
  return out;
}

// A small picture to show on the page.
export async function preview(image) {
  const ctx = context(image.width, image.height);
  ctx.putImageData(image, 0, 0);
  const k = Math.min(1, 900 / image.width, 640 / image.height);
  const canvas = resize(ctx.canvas, Math.max(1, Math.round(image.width * k)), Math.max(1, Math.round(image.height * k))).canvas;
  return canvas.convertToBlob({ type: 'image/png' });
}
