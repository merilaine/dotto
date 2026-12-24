import * as simple from './simple.js';
import { FORMATS } from '../formats.js';

const plain = (img) => new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);

function canvasOf(image) {
  const canvas = new OffscreenCanvas(image.width, image.height);
  canvas.getContext('2d').putImageData(image, 0, 0);
  return canvas;
}

function pixels(bitmap) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This image is too large for your browser.');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

const native = async (bytes, type) => pixels(await createImageBitmap(new Blob([bytes], { type })));

const readers = {
  jpg: (b) => native(b, 'image/jpeg'),
  png: (b) => native(b, 'image/png'),
  webp: (b) => native(b, 'image/webp'),
  gif: (b) => native(b, 'image/gif'),
  bmp: (b) => native(b, 'image/bmp'),
  ico: (b) => {
    const { bytes, mime } = simple.largestIcon(b);
    return native(bytes, mime);
  },
  tga: async (b) => plain(simple.decodeTga(b)),
  qoi: async (b) => plain(simple.decodeQoi(b)),
  ppm: async (b) => plain(simple.decodePpm(b)),
  pgm: async (b) => plain(simple.decodePpm(b)),
  pbm: async (b) => plain(simple.decodePpm(b)),
  hdr: async (b) => plain(simple.decodeHdr(b)),
  avif: async (b) => {
    try {
      return await native(b, 'image/avif');
    } catch {
      const { default: decode } = await import('@jsquash/avif/decode.js');
      return decode(b.slice().buffer);
    }
  },
  jxl: async (b) => {
    const { default: decode } = await import('@jsquash/jxl/decode.js');
    return decode(b.slice().buffer);
  },
  heic: async (b) => {
    const { default: libheif } = await import('libheif-js/wasm-bundle');
    const [image] = new libheif.HeifDecoder().decode(b);
    if (!image) throw new Error('This HEIC file could not be read.');
    const out = new ImageData(image.get_width(), image.get_height());
    await new Promise((resolve, reject) => {
      image.display(out, (done) => (done ? resolve() : reject(new Error('This HEIC file could not be read.'))));
    });
    image.free();
    return out;
  },
  tiff: async (b) => {
    const { default: UTIF } = await import('utif2');
    const buffer = b.slice().buffer;
    const pages = UTIF.decode(buffer);
    // The largest page is the picture. Small ones are usually previews.
    const area = (p) => (p.t256?.[0] ?? 0) * (p.t257?.[0] ?? 0);
    const page = pages.reduce((a, p) => (area(p) > area(a) ? p : a));
    UTIF.decodeImage(buffer, page);
    return plain({ data: UTIF.toRGBA8(page), width: page.width, height: page.height });
  },
  psd: async (b) => {
    const { readPsd, initializeCanvas } = await import('ag-psd');
    initializeCanvas((w, h) => new OffscreenCanvas(w, h), undefined, (w, h) => new ImageData(w, h));
    const psd = readPsd(b, { useImageData: true, skipLayerImageData: true, skipThumbnail: true });
    const img = psd.imageData;
    if (!img) throw new Error('This PSD was saved without a preview. In Photoshop, save it with "Maximize Compatibility" on.');
    let { data } = img;
    if (data instanceof Uint16Array) data = Uint8ClampedArray.from(data, (n) => n / 257);
    else if (data instanceof Float32Array) data = Uint8ClampedArray.from(data, (n) => n * 255);
    return plain({ data, width: img.width, height: img.height });
  },
};

// Photos straight from the camera
async function readRaw(b) {
  const { default: LibRaw } = await import('libraw-wasm');
  const raw = new LibRaw();
  try {
    await raw.open(b.slice(), { useCameraWb: true, outputColor: 1, outputBps: 8 });
    const { data, width, height } = await raw.imageData();
    const out = new ImageData(width, height);
    const each = data.length / (width * height);
    for (let i = 0, o = 0; o < out.data.length; i += each, o += 4) {
      out.data[o] = data[i];
      out.data[o + 1] = data[i + (each > 1 ? 1 : 0)];
      out.data[o + 2] = data[i + (each > 1 ? 2 : 0)];
      out.data[o + 3] = 255;
    }
    return out;
  } catch (e) {
    console.error(e);
    throw new Error('This RAW photo could not be read. The camera may be too new, or the file is damaged.');
  } finally {
    raw.dispose();
  }
}

// Rare pictures that ffmpeg can open
async function readRare(b, from) {
  const { ffmpeg } = await import('../media/ffmpeg.js');
  const file = new Blob([b]);
  const one = ['-frames:v', '1', '-update', '1'];
  if (from === 'exr') {
    // EXR holds light instead of colours, just like HDR.
    const hdr = await ffmpeg(file, 'exr', [{ args: [...one, '-pix_fmt', 'gbrpf32le'], out: 'out.hdr' }]);
    return plain(simple.decodeHdr(hdr));
  }
  const png = await ffmpeg(file, FORMATS[from].ext[0], [{ args: [...one, '-pix_fmt', 'rgba'], out: 'out.png' }]);
  return native(png, 'image/png');
}

// quality: 0 to 100. The formats count differently, so each gets its own number
// for about the same look. colours: for PNG, which otherwise loses nothing.
const howTo = (quality, colours = 0) => ({ jpg: quality, webp: Math.max(5, quality - 3), avif: Math.round(quality * 0.68), jxl: Math.max(5, quality - 6), colours });
const LEVEL = {
  small: { how: howTo(76, 256), side: 4096 },
  tiny: { how: howTo(62, 128), side: 2048 },
};
const BEST = howTo(92);

function shrink(image, side) {
  const k = side / Math.max(image.width, image.height);
  if (k >= 1) return image;
  // Halve step by step, which keeps fine detail clean.
  let source = canvasOf(image);
  let [w, h] = [image.width, image.height];
  const [W, H] = [w, h].map((n) => Math.max(1, Math.round(n * k)));
  while (w > W) {
    [w, h] = [Math.max(W, Math.ceil(w / 2)), Math.max(H, Math.ceil(h / 2))];
    const next = new OffscreenCanvas(w, h);
    const ctx = next.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, h);
    source = next;
  }
  return source.getContext('2d').getImageData(0, 0, W, H);
}

async function canvasEncode(image, type, quality) {
  const blob = await canvasOf(image).convertToBlob({ type, quality });
  return blob.type === type ? new Uint8Array(await blob.arrayBuffer()) : null;
}

const hasAlpha = ({ data }) => {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
};

// Choosing 256 colours for a GIF is slow, so look at up to 400,000 pixels.
function sample(data, alpha) {
  const step = Math.floor(data.length / 4 / 400_000);
  if (step < 2) return data;
  const from = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  const out = new Uint32Array(Math.floor(from.length / step));
  for (let i = 0; i < out.length; i++) out[i] = from[i * step];
  if (alpha) out[0] = 0; // always keep a place for transparency
  return new Uint8ClampedArray(out.buffer);
}

const writers = {
  png: async (img, how = BEST) => {
    if (!how.colours) return canvasEncode(img, 'image/png');
    const { encodePng8 } = await import('./png8.js');
    return encodePng8(img, how.colours);
  },
  jpg: async (img, how = BEST) => {
    const flat = plain(simple.onWhite(img));
    if (how.jpg > 85) return canvasEncode(flat, 'image/jpeg', how.jpg / 100);
    const { default: encode } = await import('@jsquash/jpeg/encode.js'); // MozJPEG makes smaller files
    return new Uint8Array(await encode(flat, { quality: how.jpg }));
  },
  webp: async (img, how = BEST) => {
    const done = await canvasEncode(img, 'image/webp', how.webp / 100);
    if (done) return done;
    const { default: encode } = await import('@jsquash/webp/encode.js'); // Safari
    return new Uint8Array(await encode(img, { quality: how.webp }));
  },
  avif: async (img, how = BEST) => {
    const { default: encode } = await import('@jsquash/avif/encode.js');
    return new Uint8Array(await encode(img, { quality: how.avif, speed: 8 }));
  },
  jxl: async (img, how = BEST) => {
    const { default: encode } = await import('@jsquash/jxl/encode.js');
    return new Uint8Array(await encode(img, { quality: how.jxl, effort: 4 }));
  },
  gif: async (img) => {
    const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
    const alpha = hasAlpha(img);
    const format = alpha ? 'rgba4444' : 'rgb565';
    const large = img.width * img.height > 800_000; // photos have too many colours for the slow, exact way
    const palette = quantize(sample(img.data, alpha), 256, { format: large && !alpha ? 'rgb444' : format, oneBitAlpha: alpha });
    const index = applyPalette(img.data, palette, format);
    const clear = alpha ? palette.findIndex((c) => c[3] === 0) : -1;
    const gif = GIFEncoder();
    gif.writeFrame(index, img.width, img.height, { palette, transparent: clear >= 0, transparentIndex: Math.max(0, clear) });
    gif.finish();
    return gif.bytes();
  },
  tiff: async (img) => {
    const { default: UTIF } = await import('utif2');
    return new Uint8Array(UTIF.encodeImage(img.data.buffer, img.width, img.height));
  },
  bmp: async (img) => simple.encodeBmp(img),
  tga: async (img) => simple.encodeTga(img),
  qoi: async (img) => simple.encodeQoi(img),
  ppm: async (img) => simple.encodePpm(img),
  ico: async (img) => {
    const source = canvasOf(img);
    const longest = Math.max(img.width, img.height);
    const sizes = [16, 32, 48, 64, 128, 256].filter((s) => s <= longest || s === 16);
    const images = [];
    for (const size of sizes) {
      const canvas = new OffscreenCanvas(size, size);
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      const w = Math.max(1, Math.round((img.width / longest) * size));
      const h = Math.max(1, Math.round((img.height / longest) * size));
      ctx.drawImage(source, (size - w) / 2, (size - h) / 2, w, h);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      images.push({ size, png: new Uint8Array(await blob.arrayBuffer()) });
    }
    return simple.packIco(images);
  },
  pdf: async (img, how = BEST) => {
    const alpha = hasAlpha(img);
    return onPage(alpha ? await writers.png(img) : await writers.jpg(img, how), alpha, img.width, img.height, how.paper);
  },
};

const PAPER = { a4: [595.28, 841.89], letter: [612, 792] };

// A PDF with one page that shows a JPG or PNG. The page is turned to match it.
// paper "photo": the page is as large as A4 but shaped like the picture.
async function onPage(bytes, png, width, height, paper = 'a4') {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const picture = png ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  let page;
  let margin = 28;
  if (paper === 'photo') {
    const k = PAPER.a4[1] / Math.max(width, height);
    page = [width * k, height * k];
    margin = 0;
  } else {
    const [short, long] = PAPER[paper];
    page = width > height ? [long, short] : [short, long];
  }
  const k = Math.min((page[0] - margin * 2) / width, (page[1] - margin * 2) / height, margin ? 1 : Infinity);
  const [w, h] = [width * k, height * k];
  doc.addPage(page).drawImage(picture, { x: (page[0] - w) / 2, y: (page[1] - h) / 2, width: w, height: h });
  return doc.save();
}

// Tries lower quality first and a smaller picture after that, until it fits.
async function fitUnder(image, to, limit, report) {
  let bytes;
  for (const how of [howTo(80, 256), howTo(66, 128), howTo(52, 64), howTo(38, 32)]) {
    bytes = await writers[to](image, how);
    if (bytes.length <= limit) return bytes;
  }
  let side = Math.max(image.width, image.height);
  for (let i = 0; i < 8 && side > 64; i++) {
    report('Making it smaller…');
    side = Math.floor(side * Math.min(0.9, Math.max(0.3, Math.sqrt(limit / bytes.length) * 0.97)));
    image = shrink(image, side);
    bytes = await writers[to](image, howTo(52, 64));
    if (bytes.length <= limit) break;
  }
  return bytes;
}

export async function convertImage({ from, to, bytes, bitmap, cut, mask, logo, changes, touch, base, size = 'best', settings = {} }, report) {
  // A photo can go into a PDF exactly as it is, unless it is stored turned.
  if (to === 'pdf' && settings.original && from === 'jpg') {
    const jpg = simple.jpegSize(bytes);
    if (jpg) return [{ name: '', bytes: await onPage(bytes, false, jpg.width, jpg.height, settings.paper) }];
  }
  let image = bitmap ? pixels(bitmap) : FORMATS[from].raw ? await readRaw(bytes) : await (readers[from] ?? readRare)(bytes, from);
  let picture;
  if (cut) {
    const { removeBackground, preview } = await import('./cutout.js');
    const original = image;
    let plain;
    ({ image, mask, plain } = await removeBackground(image, { mask, logo, changes, settings, base, report }));
    // For touching up: the picture before and after, not too large.
    if (touch) return [{ name: '', bytes: new Uint8Array(await (await preview(plain, 1400, 1400)).arrayBuffer()), preview: await preview(original, 1400, 1400), mask }];
    picture = await preview(image);
  }
  const level = LEVEL[size];
  if (to !== 'ico') image = shrink(image, Math.min(level?.side ?? Infinity, Number(settings.side) || Infinity));
  const done = settings.limit ? await fitUnder(image, to, settings.limit, report) : await writers[to](image, { ...(level?.how ?? howTo(settings.quality ? settings.quality + 2 : 92)), paper: settings.paper });
  return [{ name: '', bytes: done, preview: picture, mask }];
}
