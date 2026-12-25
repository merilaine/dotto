// Small image formats written by hand: BMP, TGA, QOI, PPM and ICO.
import type { Bytes } from '../types.ts';

// data: four bytes for each dot, red, green, blue and how solid it is
export interface Picture {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

const MAX_PIXELS = 268_000_000;

function check(width: number, height: number, available?: number) {
  if (!(width > 0 && height > 0) || width * height > MAX_PIXELS) throw new Error('This image is damaged or too large.');
  if (available !== undefined && available < 0) throw new Error('This image is damaged: part of the file is missing.');
}

export function onWhite({ width, height, data }: Picture): Picture {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    for (let c = 0; c < 3; c++) out[i + c] = data[i + c] * a + 255 * (1 - a);
    out[i + 3] = 255;
  }
  return { width, height, data: out };
}

export function encodeBmp(image: Picture): Bytes {
  const { width, height, data } = onWhite(image);
  const stride = Math.ceil((width * 3) / 4) * 4;
  const out = new Uint8Array(54 + stride * height);
  const v = new DataView(out.buffer);
  out.set([0x42, 0x4d]);
  v.setUint32(2, out.length, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, width, true);
  v.setInt32(22, height, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  v.setUint32(34, stride * height, true);
  v.setInt32(38, 2835, true);
  v.setInt32(42, 2835, true);
  for (let y = 0; y < height; y++) {
    let o = 54 + (height - 1 - y) * stride;
    for (let x = 0, i = y * width * 4; x < width; x++, i += 4) {
      out[o++] = data[i + 2];
      out[o++] = data[i + 1];
      out[o++] = data[i];
    }
  }
  return out;
}

export function encodeTga({ width, height, data }: Picture): Bytes {
  if (width > 65535 || height > 65535) throw new Error('TGA images can be at most 65535 pixels wide or high.');
  const out = new Uint8Array(18 + width * height * 4);
  const v = new DataView(out.buffer);
  out[2] = 2;
  v.setUint16(12, width, true);
  v.setUint16(14, height, true);
  out[16] = 32;
  out[17] = 0x28; // top-left origin, 8 bits of alpha
  for (let i = 0, o = 18; i < data.length; i += 4, o += 4) {
    out[o] = data[i + 2];
    out[o + 1] = data[i + 1];
    out[o + 2] = data[i];
    out[o + 3] = data[i + 3];
  }
  return out;
}

export function decodeTga(b: Bytes): Picture {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 18) throw new Error('This TGA file is damaged.');
  const type = b[2];
  const base = type & 7;
  const rle = type >= 9;
  const width = v.getUint16(12, true);
  const height = v.getUint16(14, true);
  const depth = b[16];
  const flags = b[17];
  check(width, height);
  const depths = { 1: [8], 2: [15, 16, 24, 32], 3: [8, 16] }[base] ?? [];
  if (![1, 2, 3, 9, 10, 11].includes(type) || !depths.includes(depth)) throw new Error('This kind of TGA file is not supported.');
  let p = 18 + b[0];
  const mapDepth = b[7];
  const mapStart = v.getUint16(3, true);
  const map = p;
  if (b[1] === 1) p += v.getUint16(5, true) * Math.ceil(mapDepth / 8);

  const alphaBits = flags & 15;
  const color = (at: number, bits: number, out: Uint8ClampedArray, o: number) => {
    if (bits === 15 || bits === 16) {
      const n = b[at] | (b[at + 1] << 8);
      out[o] = (((n >> 10) & 31) * 255) / 31;
      out[o + 1] = (((n >> 5) & 31) * 255) / 31;
      out[o + 2] = ((n & 31) * 255) / 31;
      out[o + 3] = 255;
    } else {
      out[o] = b[at + 2];
      out[o + 1] = b[at + 1];
      out[o + 2] = b[at];
      out[o + 3] = bits === 32 && alphaBits ? b[at + 3] : 255;
    }
  };
  const size = Math.ceil(depth / 8);
  const data = new Uint8ClampedArray(width * height * 4);
  const put = (n: number, at: number) => {
    const x = flags & 0x10 ? width - 1 - (n % width) : n % width;
    const row = (n / width) | 0;
    const o = ((flags & 0x20 ? row : height - 1 - row) * width + x) * 4;
    if (base === 1) color(map + (b[at] - mapStart) * Math.ceil(mapDepth / 8), mapDepth, data, o);
    else if (base === 3) {
      data[o] = data[o + 1] = data[o + 2] = b[at];
      data[o + 3] = depth === 16 && alphaBits ? b[at + 1] : 255;
    } else color(at, depth, data, o);
  };
  const total = width * height;
  for (let n = 0; n < total; ) {
    if (p >= b.length) check(1, 1, -1);
    if (!rle) {
      put(n++, p);
      p += size;
      continue;
    }
    const head = b[p++];
    const count = (head & 127) + 1;
    for (let k = 0; k < count && n < total; k++) {
      put(n++, p);
      if (!(head & 128)) p += size;
    }
    if (head & 128) p += size;
  }
  return { width, height, data };
}

export function encodePpm(image: Picture): Bytes {
  const { width, height, data } = onWhite(image);
  const head = new TextEncoder().encode(`P6\n${width} ${height}\n255\n`);
  const out = new Uint8Array(head.length + width * height * 3);
  out.set(head);
  for (let i = 0, o = head.length; i < data.length; i += 4) {
    out[o++] = data[i];
    out[o++] = data[i + 1];
    out[o++] = data[i + 2];
  }
  return out;
}

// PBM, PGM and PPM, as text or as bytes
export function decodePpm(b: Bytes): Picture {
  let p = 2;
  const number = () => {
    for (;;) {
      while (p < b.length && b[p] <= 32) p++;
      if (b[p] !== 35) break;
      while (p < b.length && b[p] !== 10) p++;
    }
    let n = 0;
    const from = p;
    while (b[p] >= 48 && b[p] <= 57) n = n * 10 + b[p++] - 48;
    if (p === from) throw new Error('This PPM file is damaged.');
    return n;
  };
  const kind = b[1] - 48;
  const plain = kind <= 3;
  const width = number();
  const height = number();
  if (kind === 1 || kind === 4) return bitmap(b, p, width, height, plain);
  const each = kind === 3 || kind === 6 ? 3 : 1;
  const max = number();
  const wide = max > 255 ? 2 : 1;
  if (!max || max > 65535) throw new Error('This PPM file is damaged.');
  p++;
  check(width, height, plain ? 0 : b.length - p - width * height * each * wide);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < each; c++) {
      let n: number;
      if (plain) n = number();
      else {
        n = wide === 2 ? (b[p] << 8) | b[p + 1] : b[p];
        p += wide;
      }
      data[i + c] = (n * 255) / max;
    }
    if (each === 1) data[i + 1] = data[i + 2] = data[i];
    data[i + 3] = 255;
  }
  return { width, height, data };
}

// Black and white, one bit for each dot
function bitmap(b: Bytes, p: number, width: number, height: number, plain: boolean): Picture {
  const row = Math.ceil(width / 8);
  check(width, height, plain ? 0 : b.length - p - 1 - row * height);
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  if (!plain) p++;
  for (let y = 0, o = 0; y < height; y++) {
    for (let x = 0; x < width; x++, o += 4) {
      let black: number | boolean;
      if (plain) {
        while (p < b.length && b[p] !== 48 && b[p] !== 49) p++;
        black = b[p++] === 49;
      } else black = (b[p + y * row + (x >> 3)] >> (7 - (x & 7))) & 1;
      if (black) data[o] = data[o + 1] = data[o + 2] = 0;
    }
  }
  return { width, height, data };
}

// Turns light, which has no upper limit, into the 0 to 255 of a screen.
function toScreen(v: number): number {
  const c = v <= 0.8 ? v : 0.8 + 0.2 * (1 - Math.exp(-(v - 0.8) / 0.2)); // bright parts fade out softly
  return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
}

// Radiance HDR
export function decodeHdr(b: Bytes): Picture {
  const text = new TextDecoder('latin1').decode(b.subarray(0, 4096));
  const size = /\n-Y (\d+) \+X (\d+)\n/.exec(text);
  if (!size || !text.startsWith('#?')) throw new Error('This kind of HDR file is not supported.');
  const [height, width] = [Number(size[1]), Number(size[2])];
  check(width, height);
  let p = size.index + size[0].length;
  const data = new Uint8ClampedArray(width * height * 4);
  const line = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (p + 4 > b.length) check(1, 1, -1);
    if (b[p] === 2 && b[p + 1] === 2 && width >= 8 && width < 32768) {
      p += 4;
      for (let c = 0; c < 4; c++) {
        for (let x = 0; x < width; ) {
          const n = b[p++];
          if (n === undefined) check(1, 1, -1);
          if (n > 128) {
            const v = b[p++];
            for (let k = 0; k < n - 128; k++) line[x++ * 4 + c] = v;
          } else for (let k = 0; k < n; k++) line[x++ * 4 + c] = b[p++];
        }
      }
    } else {
      line.set(b.subarray(p, p + width * 4));
      p += width * 4;
    }
    for (let x = 0, o = y * width * 4; x < width; x++, o += 4) {
      const k = line[x * 4 + 3] ? 2 ** (line[x * 4 + 3] - 136) : 0;
      for (let c = 0; c < 3; c++) data[o + c] = toScreen(line[x * 4 + c] * k);
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

// QOI, following the specification at qoiformat.org
export function encodeQoi({ width, height, data }: Picture): Bytes {
  const out = new Uint8Array(14 + width * height * 5 + 8);
  const v = new DataView(out.buffer);
  out.set([0x71, 0x6f, 0x69, 0x66]);
  v.setUint32(4, width);
  v.setUint32(8, height);
  out[12] = 4;
  let p = 14;
  const seen = new Uint8Array(256);
  let r = 0, g = 0, b = 0, a = 255, run = 0;
  for (let i = 0; i < data.length; i += 4) {
    const R = data[i], G = data[i + 1], B = data[i + 2], A = data[i + 3];
    if (R === r && G === g && B === b && A === a) {
      if (++run === 62 || i + 4 === data.length) {
        out[p++] = 0xc0 | (run - 1);
        run = 0;
      }
      continue;
    }
    if (run) {
      out[p++] = 0xc0 | (run - 1);
      run = 0;
    }
    const h = ((R * 3 + G * 5 + B * 7 + A * 11) % 64) * 4;
    if (seen[h] === R && seen[h + 1] === G && seen[h + 2] === B && seen[h + 3] === A) out[p++] = h / 4;
    else {
      seen[h] = R; seen[h + 1] = G; seen[h + 2] = B; seen[h + 3] = A;
      const dr = ((R - r) << 24) >> 24, dg = ((G - g) << 24) >> 24, db = ((B - b) << 24) >> 24;
      const x = dr - dg, y = db - dg;
      if (A !== a) {
        out.set([0xff, R, G, B, A], p);
        p += 5;
      } else if (dr >= -2 && dr < 2 && dg >= -2 && dg < 2 && db >= -2 && db < 2) out[p++] = 0x40 | ((dr + 2) << 4) | ((dg + 2) << 2) | (db + 2);
      else if (dg >= -32 && dg < 32 && x >= -8 && x < 8 && y >= -8 && y < 8) {
        out[p++] = 0x80 | (dg + 32);
        out[p++] = ((x + 8) << 4) | (y + 8);
      } else {
        out.set([0xfe, R, G, B], p);
        p += 4;
      }
    }
    r = R; g = G; b = B; a = A;
  }
  p += 7;
  out[p++] = 1;
  return out.slice(0, p);
}

export function decodeQoi(f: Bytes): Picture {
  if (f.length < 22) throw new Error('This QOI file is damaged.');
  const v = new DataView(f.buffer, f.byteOffset, f.byteLength);
  const width = v.getUint32(4);
  const height = v.getUint32(8);
  check(width, height);
  const data = new Uint8ClampedArray(width * height * 4);
  const seen = new Uint8Array(256);
  let r = 0, g = 0, b = 0, a = 255, run = 0, p = 14;
  for (let i = 0; i < data.length; i += 4) {
    if (run) run--;
    else {
      if (p >= f.length - 8) check(1, 1, -1);
      const n = f[p++];
      if (n === 0xfe || n === 0xff) {
        r = f[p++]; g = f[p++]; b = f[p++];
        if (n === 0xff) a = f[p++];
      } else if (n >> 6 === 0) {
        r = seen[n * 4]; g = seen[n * 4 + 1]; b = seen[n * 4 + 2]; a = seen[n * 4 + 3];
      } else if (n >> 6 === 1) {
        r = (r + ((n >> 4) & 3) - 2) & 255; g = (g + ((n >> 2) & 3) - 2) & 255; b = (b + (n & 3) - 2) & 255;
      } else if (n >> 6 === 2) {
        const m = f[p++], dg = (n & 63) - 32;
        r = (r + dg - 8 + (m >> 4)) & 255; g = (g + dg) & 255; b = (b + dg - 8 + (m & 15)) & 255;
      } else run = n & 63;
      const h = ((r * 3 + g * 5 + b * 7 + a * 11) % 64) * 4;
      seen[h] = r; seen[h + 1] = g; seen[h + 2] = b; seen[h + 3] = a;
    }
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
  }
  return { width, height, data };
}

export function packIco(images: { size: number; png: Bytes }[]): Bytes {
  let offset = 6 + images.length * 16;
  const out = new Uint8Array(images.reduce((n, i) => n + i.png.length, offset));
  const v = new DataView(out.buffer);
  v.setUint16(2, 1, true);
  v.setUint16(4, images.length, true);
  images.forEach(({ size, png }, i) => {
    const e = 6 + i * 16;
    out[e] = out[e + 1] = size === 256 ? 0 : size;
    v.setUint16(e + 4, 1, true);
    v.setUint16(e + 6, 32, true);
    v.setUint32(e + 8, png.length, true);
    v.setUint32(e + 12, offset, true);
    out.set(png, offset);
    offset += png.length;
  });
  return out;
}

// Keep only the largest picture of an icon, so the browser cannot pick a tiny one.
export function largestIcon(b: Bytes): { bytes: Bytes; mime: string } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const count = v.getUint16(4, true);
  let best: { e: number; score: number } | null = null;
  for (let i = 0; i < count && 22 + i * 16 <= b.length; i++) {
    const e = 6 + i * 16;
    const score = (b[e] || 256) * 1000 + v.getUint16(e + 6, true);
    if (!best || score > best.score) best = { e, score };
  }
  if (!best) throw new Error('This ICO file is damaged.');
  const size = v.getUint32(best.e + 8, true);
  const at = v.getUint32(best.e + 12, true);
  const picture = b.subarray(at, at + size);
  if (picture[0] === 0x89 && picture[1] === 0x50) return { bytes: picture, mime: 'image/png' };
  const out = new Uint8Array(22 + picture.length);
  out.set([0, 0, 1, 0, 1, 0]);
  out.set(b.subarray(best.e, best.e + 12), 6);
  new DataView(out.buffer).setUint32(18, 22, true);
  out.set(picture, 22);
  return { bytes: out, mime: 'image/x-icon' };
}

// The size of a JPG, or null when it is stored turned or in another way that
// should be left to the browser.
export function jpegSize(bytes: Bytes): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let size = null;
  for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff; at += 2 + view.getUint16(at + 2)) {
    const kind = bytes[at + 1];
    if (kind === 0xe1 && view.getUint32(at + 4) === 0x45786966) {
      // Inside the photo details: which way is up
      const tiff = at + 10;
      const little = view.getUint16(tiff) === 0x4949;
      const list = tiff + view.getUint32(tiff + 4, little);
      if (list + 2 > bytes.length) return null;
      for (let i = 0, n = view.getUint16(list, little); i < n && list + 14 + i * 12 <= bytes.length; i++) {
        const entry = list + 2 + i * 12;
        if (view.getUint16(entry, little) === 0x112 && view.getUint16(entry + 8, little) > 1) return null;
      }
    }
    if (kind === 0xe2 && view.getUint32(at + 4) === 0x4943435f) {
      // Newer phones use richer colours, which would look dull in a PDF.
      const profile = String.fromCharCode(...bytes.subarray(at, Math.min(bytes.length, at + view.getUint16(at + 2)))).replaceAll('\0', '');
      if (!profile.includes('sRGB')) return null;
    }
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
      // Only ordinary colour and grey photos
      if (![0xc0, 0xc1, 0xc2].includes(kind) || ![1, 3].includes(bytes[at + 9])) return null;
      size = { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
      break;
    }
    if (kind === 0xda) break;
  }
  return size;
}
