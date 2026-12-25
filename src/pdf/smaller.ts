// Makes a PDF smaller. Text and drawings stay as they are, because they weigh
// little. Pictures get only as many dots as they need on the paper.
import wasmUrl from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';
import { zlibSync } from 'fflate';
import { pixels, shrink } from '../image/index.ts';
import { timeLeft } from '../media/time.ts';
import type { Bytes, Job, Made, Report } from '../types.ts';
import { cleanJpeg, explore, filterRows, scaleFor, type Dict, type Objects, type Picture } from './pictures.ts';
import { startQpdf } from './qpdf.ts';

// dpi: dots for each inch of paper. Screens show about 100, printers use 300.
interface Level {
  dpi: number;
  quality: number;
}
const LEVEL: Record<string, Level> = { small: { dpi: 150, quality: 72 }, tiny: { dpi: 100, quality: 50 } };
// For a limit in MB these are tried one after the other.
const LIMIT: Level[] = [{ dpi: 220, quality: 82 }, { dpi: 170, quality: 74 }, { dpi: 140, quality: 66 }, { dpi: 110, quality: 56 }, { dpi: 85, quality: 46 }, { dpi: 65, quality: 36 }, { dpi: 45, quality: 25 }];

const DAMAGED = 'This PDF could not be read. It may be damaged.';

type Change = { stream: { dict: Dict; datafile: string } };

export async function shrinkPdf({ file, size, settings }: Job, report: Report): Promise<Made[]> {
  if (!file) throw new Error('This file could not be opened. It may have been moved or deleted.');
  const qpdf = await startQpdf({ noInitialRun: true, locateFile: () => new URL(wasmUrl, import.meta.url).href });
  const { FS } = qpdf;
  FS.mkdir('/in');
  FS.mount(qpdf.WORKERFS, { blobs: [{ name: '0.pdf', data: file }] }, '/in');
  // It ends with 3 when everything worked but something in the file was odd.
  const run = (...args: string[]) => {
    FS.writeFile('/commands.txt', ['--no-warn', '/in/0.pdf', ...args].join('\n'));
    return qpdf.callMain(['@/commands.txt']);
  };
  const must = (...args: string[]) => {
    const code = run(...args);
    if (code !== 0 && code !== 3) throw new Error(DAMAGED);
  };
  const take = (path: string) => {
    const bytes = FS.readFile(path);
    FS.unlink(path);
    return bytes;
  };
  const read = (path: string) => JSON.parse(new TextDecoder().decode(take(path)));

  const first = run('--json=2', '--json-key=qpdf', '--json-key=encrypt', '--json-stream-data=none', '/about.json');
  if (first !== 0 && first !== 3) throw new Error((await hasLock(file)) ? 'This PDF is locked with a password, so it cannot be made smaller.' : DAMAGED);
  const { encrypt, qpdf: [head, objects] } = read('/about.json') as { encrypt: { encrypted: boolean; capabilities: { modifyother: boolean; modifyassembly: boolean } }; qpdf: [unknown, Objects] };
  const { modifyother, modifyassembly } = encrypt.capabilities;
  if (encrypt.encrypted && !modifyother && !modifyassembly) throw new Error('The author of this PDF does not allow changes, so it cannot be made smaller.');

  // Unpacks the content of some objects, not too many at once.
  function* unpack(all: { id: string; weight: number }[]): Generator<{ id: string; dict: Dict; bytes: Bytes }> {
    for (let i = 0; i < all.length; ) {
      const some = [];
      for (let sum = 0; i < all.length && (!some.length || sum + all[i].weight < 80_000_000) && some.length < 500; i++) {
        some.push(all[i].id);
        sum += all[i].weight;
      }
      must('--json-output', '--json-key=qpdf', '--json-stream-data=file', '--json-stream-prefix=/part', '--decode-level=generalized', ...some.map((id) => `--json-object=${id.replace(' ', ',').replace(' R', '')}`), '/parts.json');
      const found = (read('/parts.json') as { qpdf: [unknown, Objects] }).qpdf[1];
      for (const id of some) {
        const stream = found[`obj:${id}`]?.stream;
        if (stream?.datafile) yield { id, dict: stream.dict, bytes: take(stream.datafile) };
      }
    }
  }
  const lengthOf = (dict: Dict) => (typeof dict['/Length'] === 'number' ? dict['/Length'] : 0);

  const { needed, pictures, signed } = explore(objects);
  const commands = new Map<string, Uint8Array>();
  for (const { id, bytes } of unpack(needed.map((id) => ({ id, weight: lengthOf(objects[`obj:${id}`]?.stream?.dict ?? {}) * 6 })))) commands.set(id, bytes);
  const all = pictures(commands);
  commands.clear();
  const byId = new Map(all.map((p) => [p.id, p]));
  const weightOf = (p: Picture) => (p.jpeg ? lengthOf(p.dict) : p.width * p.height * p.parts);

  const attempt = async (level: Level): Promise<{ bytes: Bytes; pictures: number }> => {
    const changes: Record<string, Change> = {};
    const paths: string[] = [];
    const start = performance.now();
    let done = 0;
    let sum = 0;
    for (const { id, dict, bytes } of unpack(all.map((p) => ({ id: p.id, weight: weightOf(p) })))) {
      if (all.length > 1) {
        const gone = (performance.now() - start) / 1000;
        const left = done && gone > 4 ? `. ${timeLeft((gone / done) * (all.length - done))}` : '';
        report(`Picture ${done + 1} of ${all.length}: ${Math.floor((done / all.length) * 100)}%${left}`);
      }
      done++;
      const picture = byId.get(id)!;
      const before = lengthOf(picture.dict);
      // A picture that Dotto cannot read stays as it is.
      const made = await redraw(picture, bytes, level).catch((e) => console.warn(`Picture ${id} was left as it is.`, e));
      if (!made || made.bytes.length > before * (made.lossy && !picture.jpeg ? 0.6 : 0.9)) {
        sum += before;
        continue;
      }
      sum += made.bytes.length;
      const path = `/new${paths.length}`;
      FS.writeFile(path, made.bytes);
      paths.push(path);
      const rest = { ...dict };
      for (const key of ['/Filter', '/DecodeParms', '/Length', '/F', '/FFilter']) delete rest[key];
      changes[`obj:${id}`] = { stream: { dict: { ...rest, ...made.dict }, datafile: path } };
    }
    report('Putting the PDF together…');
    FS.writeFile('/changes.json', JSON.stringify({ qpdf: [head, changes] }));
    must('--update-from-json=/changes.json', '--object-streams=generate', '--compression-level=9', '/out.pdf');
    paths.forEach((path) => FS.unlink(path));
    return { bytes: take('/out.pdf'), pictures: sum };
  };

  const { limit } = settings;
  let made = await attempt(limit ? LIMIT[0] : LEVEL[size] ?? LEVEL.small);
  if (limit) {
    for (let i = 1, now = 0; i < LIMIT.length && made.bytes.length > limit; i++) {
      // Skips steps that cannot be enough, because every one takes a while.
      const guess = made.bytes.length - made.pictures * (1 - (LIMIT[i].dpi / LIMIT[now].dpi) ** 2 * 0.8);
      if (guess > limit * 1.3 && i < LIMIT.length - 1) continue;
      made = await attempt(LIMIT[i]);
      now = i;
    }
  }
  return [{ name: '', bytes: made.bytes, note: signed ? 'This PDF had a digital signature. It is not valid in the new file.' : undefined }];
}

// The end of a PDF says whether it is locked, and sometimes the beginning.
async function hasLock(file: File): Promise<boolean> {
  const parts = [file.slice(0, 100_000), file.slice(-1_000_000)].map(async (b) => new TextDecoder('latin1').decode(await b.arrayBuffer()));
  return (await Promise.all(parts)).some((text) => text.includes('/Encrypt'));
}

async function redraw(p: Picture, raw: Bytes, { dpi, quality }: Level): Promise<{ bytes: Bytes; dict: Dict; lossy: boolean } | null> {
  if (p.width * p.height < 4096) return null;
  const scale = scaleFor(p, dpi);
  let image: ImageData;
  if (p.jpeg) {
    const jpeg = cleanJpeg(raw);
    if (!jpeg || jpeg.parts !== p.parts || jpeg.width !== p.width || jpeg.height !== p.height) return null;
    image = pixels(await createImageBitmap(new Blob([jpeg.bytes], { type: 'image/jpeg' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }));
  } else {
    if (raw.length < p.width * p.height * p.parts) return null;
    image = new ImageData(p.width, p.height);
    const { data } = image;
    for (let i = 0, o = 0; o < data.length; i += p.parts, o += 4) {
      data[o] = raw[i];
      data[o + 1] = raw[p.parts === 3 ? i + 1 : i];
      data[o + 2] = raw[p.parts === 3 ? i + 2 : i];
      data[o + 3] = 255;
    }
  }
  if (scale < 1) image = shrink(image, Math.round(Math.max(p.width, p.height) * scale));
  const { width, height, data } = image;
  const size = { '/Width': width, '/Height': height, '/BitsPerComponent': 8 };

  // Masks and drawings with few colours would get dirty edges as JPEG.
  if (p.mask || (!p.jpeg && fewColours(data))) {
    const flat = new Uint8Array(width * height * p.parts);
    for (let i = 0, o = 0; i < flat.length; o += 4) for (let k = 0; k < p.parts; k++) flat[i++] = data[o + k];
    const bytes = zlibSync(filterRows(flat, width, p.parts), { level: 9 }) as Bytes;
    return { bytes, lossy: false, dict: { ...size, '/Filter': '/FlateDecode', '/DecodeParms': { '/Predictor': 15, '/Colors': p.parts, '/BitsPerComponent': 8, '/Columns': width } } };
  }
  const { default: encode } = await import('@jsquash/jpeg/encode.js');
  const bytes = new Uint8Array(await encode(image, { quality, color_space: p.parts === 1 ? 1 : 3 }));
  if (cleanJpeg(bytes)?.parts !== p.parts) return null;
  return { bytes, lossy: true, dict: { ...size, '/Filter': '/DCTDecode' } };
}

function fewColours(data: Uint8ClampedArray): boolean {
  const seen = new Set<number>();
  for (let i = 0; i < data.length; i += 4) {
    seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    if (seen.size > 256) return false;
  }
  return true;
}
