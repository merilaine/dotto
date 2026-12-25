import * as simple from './simple.ts';
import { FORMATS, type FormatId } from '../formats.ts';
import type { Bytes, Job, Made, Paper, Report, Size } from '../types.ts';

type Pixels = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };

const plain = (img: Pixels) => new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);

function canvasOf(image: ImageData): OffscreenCanvas {
  const canvas = new OffscreenCanvas(image.width, image.height);
  canvas.getContext('2d')!.putImageData(image, 0, 0);
  return canvas;
}

export function pixels(bitmap: ImageBitmap): ImageData {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This image is too large for your browser.');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

const native = async (bytes: Bytes, type: string) => pixels(await createImageBitmap(new Blob([bytes], { type })));

const readers: Partial<Record<FormatId, (b: Bytes) => Promise<ImageData>>> = {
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
      const image = await decode(b.slice().buffer);
      if (!image) throw new Error('This AVIF file could not be read.');
      return image;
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
    await new Promise<void>((resolve, reject) => {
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
    const side = (tag: unknown) => (Array.isArray(tag) ? Number(tag[0]) : 0);
    const area = (p: (typeof pages)[number]) => side(p.t256) * side(p.t257);
    const page = pages.reduce((a, p) => (area(p) > area(a) ? p : a));
    UTIF.decodeImage(buffer, page);
    return plain({ data: UTIF.toRGBA8(page), width: page.width, height: page.height });
  },
  psd: async (b) => {
    const { readPsd, initializeCanvas } = await import('ag-psd');
    initializeCanvas((w, h) => new OffscreenCanvas(w, h) as unknown as HTMLCanvasElement, (w, h) => new ImageData(w, h));
    const psd = readPsd(b, { useImageData: true, skipLayerImageData: true, skipThumbnail: true });
    const img = psd.imageData;
    if (!img) throw new Error('This PSD was saved without a preview. In Photoshop, save it with "Maximize Compatibility" on.');
    // Some have 16 or 32 bits for each colour.
    const { data, width, height } = img;
    if (data instanceof Uint16Array) return plain({ data: Uint8ClampedArray.from(data, (n) => n / 257), width, height });
    if (data instanceof Float32Array) return plain({ data: Uint8ClampedArray.from(data, (n) => n * 255), width, height });
    return plain({ data, width, height });
  },
};

// Photos straight from the camera
async function readRaw(b: Bytes): Promise<ImageData> {
  const { default: LibRaw } = await import('libraw-wasm');
  const raw = new LibRaw();
  try {
    await raw.open(b.slice(), { useCameraWb: true, outputColor: 1, outputBps: 8 });
    const picture = await raw.imageData();
    if (!picture) throw new Error('There is no picture in this file.');
    const { data, width, height } = picture;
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
async function readRare(b: Bytes, from: FormatId): Promise<ImageData> {
  const { ffmpeg } = await import('../media/ffmpeg.ts');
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
interface How {
  jpg: number;
  webp: number;
  avif: number;
  jxl: number;
  colours: number;
  paper?: Paper;
}
const howTo = (quality: number, colours = 0): How => ({ jpg: quality, webp: Math.max(5, quality - 3), avif: Math.round(quality * 0.68), jxl: Math.max(5, quality - 6), colours });
const LEVEL: Partial<Record<Size, { how: How; side: number }>> = {
  small: { how: howTo(76, 256), side: 4096 },
  tiny: { how: howTo(62, 128), side: 2048 },
};
const BEST = howTo(92);

export function shrink(image: ImageData, side: number): ImageData {
  const k = side / Math.max(image.width, image.height);
  if (k >= 1) return image;
  // Halve step by step, which keeps fine detail clean.
  let source = canvasOf(image);
  let [w, h] = [image.width, image.height];
  const [W, H] = [w, h].map((n) => Math.max(1, Math.round(n * k)));
  while (w > W) {
    [w, h] = [Math.max(W, Math.ceil(w / 2)), Math.max(H, Math.ceil(h / 2))];
    const next = new OffscreenCanvas(w, h);
    const ctx = next.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, h);
    source = next;
  }
  return source.getContext('2d')!.getImageData(0, 0, W, H);
}

async function canvasEncode(image: ImageData, type: string, quality?: number): Promise<Bytes | null> {
  const blob = await canvasOf(image).convertToBlob({ type, quality });
  return blob.type === type ? new Uint8Array(await blob.arrayBuffer()) : null;
}

const hasAlpha = ({ data }: ImageData) => {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
};

// Choosing 256 colours for a GIF is slow, so look at up to 400,000 pixels.
function sample(data: ImageData['data'], alpha: boolean) {
  const step = Math.floor(data.length / 4 / 400_000);
  if (step < 2) return data;
  const from = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  const out = new Uint32Array(Math.floor(from.length / step));
  for (let i = 0; i < out.length; i++) out[i] = from[i * step];
  if (alpha) out[0] = 0; // always keep a place for transparency
  return new Uint8ClampedArray(out.buffer);
}

// Null: this browser cannot write the format.
type Writer = (img: ImageData, how: How) => Promise<Bytes | null>;

async function write(to: FormatId, image: ImageData, how: How): Promise<Bytes> {
  const done = await writers[to]?.(image, how);
  if (!done?.length) throw new Error('Your browser could not save this format.');
  return done;
}

const writers: Partial<Record<FormatId, Writer>> = {
  png: async (img, how) => {
    if (!how.colours) return canvasEncode(img, 'image/png');
    const { encodePng8 } = await import('./png8.ts');
    return encodePng8(img, how.colours);
  },
  jpg: async (img, how) => {
    const flat = plain(simple.onWhite(img));
    if (how.jpg > 85) return canvasEncode(flat, 'image/jpeg', how.jpg / 100);
    const { default: encode } = await import('@jsquash/jpeg/encode.js'); // MozJPEG makes smaller files
    return new Uint8Array(await encode(flat, { quality: how.jpg }));
  },
  webp: async (img, how) => {
    const done = await canvasEncode(img, 'image/webp', how.webp / 100);
    if (done) return done;
    const { default: encode } = await import('@jsquash/webp/encode.js'); // Safari
    return new Uint8Array(await encode(img, { quality: how.webp }));
  },
  avif: async (img, how) => {
    const { default: encode } = await import('@jsquash/avif/encode.js');
    return new Uint8Array(await encode(img, { quality: how.avif, speed: 8 }));
  },
  jxl: async (img, how) => {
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
    return new Uint8Array(UTIF.encodeImage(new Uint8Array(img.data.buffer), img.width, img.height));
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
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      const w = Math.max(1, Math.round((img.width / longest) * size));
      const h = Math.max(1, Math.round((img.height / longest) * size));
      ctx.drawImage(source, (size - w) / 2, (size - h) / 2, w, h);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      images.push({ size, png: new Uint8Array(await blob.arrayBuffer()) });
    }
    return simple.packIco(images);
  },
  pdf: async (img, how) => {
    const alpha = hasAlpha(img);
    return onPage(await (alpha ? write('png', img, BEST) : write('jpg', img, how)), alpha, img.width, img.height, how.paper);
  },
};

type Sides = [number, number];
const PAPER: Record<Exclude<Paper, 'photo'>, Sides> = { a4: [595.28, 841.89], letter: [612, 792] };

// A PDF with one page that shows a JPG or PNG. The page is turned to match it.
// paper "photo": the page is as large as A4 but shaped like the picture.
async function onPage(bytes: Bytes, png: boolean, width: number, height: number, paper: Paper = 'a4'): Promise<Bytes> {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const picture = png ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  let page: Sides;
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
  return (await doc.save()) as Bytes;
}

// Tries lower quality first and a smaller picture after that, until it fits.
async function fitUnder(image: ImageData, to: FormatId, limit: number, report: Report): Promise<Bytes> {
  let bytes: Bytes = new Uint8Array();
  for (const how of [howTo(80, 256), howTo(66, 128), howTo(52, 64), howTo(38, 32)]) {
    bytes = await write(to, image, how);
    if (bytes.length <= limit) return bytes;
  }
  let side = Math.max(image.width, image.height);
  for (let i = 0; i < 8 && side > 64; i++) {
    report('Making it smaller…');
    side = Math.floor(side * Math.min(0.9, Math.max(0.3, Math.sqrt(limit / bytes.length) * 0.97)));
    image = shrink(image, side);
    bytes = await write(to, image, howTo(52, 64));
    if (bytes.length <= limit) break;
  }
  return bytes;
}

export async function convertImage({ from, to, bytes = new Uint8Array(), bitmap, cut, mask, logo, changes, touch, base, size, settings }: Job, report: Report): Promise<Made[]> {
  // A photo can go into a PDF exactly as it is, unless it is stored turned.
  if (to === 'pdf' && settings.original && from === 'jpg') {
    const jpg = simple.jpegSize(bytes);
    if (jpg) return [{ name: '', bytes: await onPage(bytes, false, jpg.width, jpg.height, settings.paper) }];
  }
  let image = bitmap ? pixels(bitmap) : FORMATS[from].raw ? await readRaw(bytes) : await (readers[from] ?? readRare)(bytes, from);
  let picture: Blob | undefined;
  if (cut) {
    const { removeBackground, preview } = await import('./cutout.ts');
    const original = image;
    let plain: ImageData;
    ({ image, mask, plain } = await removeBackground(image, { mask, logo, changes, settings, base, report }));
    // For touching up: the picture before and after, not too large.
    if (touch) return [{ name: '', bytes: new Uint8Array(await (await preview(plain, 1400, 1400)).arrayBuffer()), preview: await preview(original, 1400, 1400), mask }];
    picture = await preview(image);
  }
  const level = LEVEL[size];
  if (to !== 'ico') image = shrink(image, Math.min(level?.side ?? Infinity, Number(settings.side) || Infinity));
  const done = settings.limit ? await fitUnder(image, to, settings.limit, report) : await write(to, image, { ...(level?.how ?? howTo(settings.quality ? settings.quality + 2 : 92)), paper: settings.paper });
  return [{ name: '', bytes: done, preview: picture, mask }];
}
