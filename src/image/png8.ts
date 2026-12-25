// PNG with a palette of up to 256 colours, usually 3 to 5 times smaller.
import * as gifenc from 'gifenc';
import { zlibSync } from 'fflate';
import type { Bytes } from '../types.ts';
import type { Picture } from './simple.ts';

const quantize = gifenc.quantize ?? gifenc.default.quantize; // the tests load it differently

const table = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

function chunk(type: string, data: Uint8Array): Bytes {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let crc = -1;
  for (let i = 4; i < 8 + data.length; i++) crc = table[(crc ^ out[i]) & 255] ^ (crc >>> 8);
  v.setUint32(8 + data.length, ~crc);
  return out;
}

export function encodePng8({ width, height, data }: Picture, colours: number): Bytes {
  // Choose the colours from a sample of the picture.
  const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const step = Math.max(1, Math.floor(pixels.length / 300_000));
  const sample = new Uint32Array(Math.ceil(pixels.length / step));
  let clear = false;
  for (let i = 0; i < sample.length; i++) sample[i] = pixels[i * step];
  for (let i = 3; i < data.length && !clear; i += 4) clear = data[i] < 255;
  if (clear) sample[0] = 0;
  const palette = quantize(new Uint8ClampedArray(sample.buffer), colours, { format: clear ? 'rgba4444' : 'rgb444' });
  if (clear) palette[palette.length < colours ? palette.length : colours - 1] = [0, 0, 0, 0];

  const near = new Int16Array(clear ? 1 << 20 : 1 << 18).fill(-1);
  const bits = clear ? 5 : 6;
  const find = (r: number, g: number, b: number, a: number) => {
    const down = 8 - bits;
    const key = (r >> down) | ((g >> down) << bits) | ((b >> down) << (2 * bits)) | (clear ? (a >> down) << (3 * bits) : 0);
    if (near[key] >= 0) return near[key];
    let best = 0;
    let least = Infinity;
    for (let i = 0; i < palette.length; i++) {
      const [R, G, B, A = 255] = palette[i];
      const d = (r - R) ** 2 * 2 + (g - G) ** 2 * 4 + (b - B) ** 2 * 3 + (a - A) ** 2 * 6;
      if (d < least) [least, best] = [d, i];
    }
    return (near[key] = best);
  };

  // Spread the error to the neighbours (Floyd and Steinberg), a little softened.
  const rows = new Uint8Array((width + 1) * height);
  let now = new Float32Array((width + 2) * 3);
  let next = new Float32Array((width + 2) * 3);
  const clamp = (n: number) => (n < 0 ? 0 : n > 255 ? 255 : n);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const e = (x + 1) * 3;
      const a = data[i + 3];
      if (a === 0) {
        rows[y * (width + 1) + 1 + x] = find(0, 0, 0, 0);
        continue;
      }
      const c = [clamp(data[i] + now[e]), clamp(data[i + 1] + now[e + 1]), clamp(data[i + 2] + now[e + 2])];
      const p = find(c[0], c[1], c[2], a);
      rows[y * (width + 1) + 1 + x] = p;
      for (let k = 0; k < 3; k++) {
        const d = (c[k] - palette[p][k]) * 0.75;
        now[e + 3 + k] += (d * 7) / 16;
        next[e - 3 + k] += (d * 3) / 16;
        next[e + k] += (d * 5) / 16;
        next[e + 3 + k] += d / 16;
      }
    }
    [now, next] = [next, now];
    next.fill(0);
  }

  const head = new Uint8Array(13);
  const v = new DataView(head.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  head.set([8, 3, 0, 0, 0], 8);
  const parts = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('PLTE', Uint8Array.from(palette.flatMap((c) => c.slice(0, 3))))];
  if (clear) parts.push(chunk('tRNS', Uint8Array.from(palette.map((c) => c[3] ?? 255))));
  parts.push(chunk('IDAT', zlibSync(rows, { level: 9 })), chunk('IEND', new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
