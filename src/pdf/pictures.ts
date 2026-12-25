// Finds the pictures in a PDF and how large each one is on the paper. A photo of
// 4000 dots that is only as wide as a matchbox has far more dots than it needs.
import type { Bytes } from '../types.ts';

export type Dict = Record<string, unknown>;
// What qpdf tells about a file. "5 0 R" is a link to the object "obj:5 0 R".
export type Objects = Record<string, { value?: unknown; stream?: { dict: Dict; datafile?: string } }>;
type Matrix = number[];
type Step = ['save'] | ['back'] | ['move', Matrix] | ['draw', string];

export interface Picture {
  id: string; // such as "5 0 R"
  dict: Dict;
  width: number; // in dots
  height: number;
  parts: 1 | 3; // grey or colour
  jpeg: boolean;
  wide: number; // on the paper, 72 for each inch
  tall: number;
  mask: boolean; // says which parts of another picture are see-through
}

const times = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const isDict = (v: unknown): v is Dict => v !== null && typeof v === 'object' && !Array.isArray(v);
const isLink = (v: unknown): v is string => typeof v === 'string' && /^\d+ \d+ R$/.test(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const isMatrix = (v: unknown): v is Matrix => Array.isArray(v) && v.length === 6 && v.every((n) => typeof n === 'number');
const plainName = (s: string) => s.replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

const SPACE = new Set([0, 9, 10, 12, 13, 32]);
const EDGE = new Set([...SPACE, ...[...'()<>[]{}/%'].map((c) => c.charCodeAt(0))]);

// Reads the drawing commands of a page and keeps the few that move or draw
// pictures. Everything else, such as text and lines, is skipped.
export function steps(b: Uint8Array): Step[] {
  const out: Step[] = [];
  let args: (string | number)[] = [];
  let i = 0;
  while (i < b.length) {
    const c = b[i];
    if (SPACE.has(c)) i++;
    else if (c === 0x25) while (i < b.length && b[i] !== 10 && b[i] !== 13) i++; // % a note
    else if (c === 0x28) { // ( text, which can have more ( ) in it
      let depth = 0;
      do {
        if (b[i] === 0x5c) i++;
        else if (b[i] === 0x28) depth++;
        else if (b[i] === 0x29) depth--;
        i++;
      } while (depth && i < b.length);
    } else if (c === 0x3c && b[i + 1] !== 0x3c) while (i < b.length && b[i++] !== 0x3e); // <hex text>
    else if (c !== 0x2f && EDGE.has(c)) i++;
    else {
      const start = i++;
      while (i < b.length && !EDGE.has(b[i])) i++;
      const word = String.fromCharCode(...b.subarray(start, Math.min(i, start + 200)));
      if (c === 0x2f) args.push(plainName(word));
      else if (/^[-+.\d]/.test(word)) args.push(Number(word) || 0);
      else {
        if (word === 'q') out.push(['save']);
        else if (word === 'Q') out.push(['back']);
        else if (word === 'cm' && isMatrix(args.slice(-6))) out.push(['move', args.slice(-6) as Matrix]);
        else if (word === 'Do' && typeof args.at(-1) === 'string') out.push(['draw', args.at(-1) as string]);
        else if (word === 'ID') { // the dots of a tiny picture, up to EI
          while (i < b.length && !(b[i] === 0x45 && b[i + 1] === 0x49 && SPACE.has(b[i - 1]) && (i + 2 >= b.length || SPACE.has(b[i + 2])))) i++;
          i += 2;
        }
        args = [];
      }
    }
  }
  return out;
}

export function explore(objects: Objects) {
  const look = (v: unknown): unknown => {
    if (!isLink(v)) return v;
    const found = objects[`obj:${v}`];
    return found?.stream?.dict ?? found?.value;
  };
  const dictOf = (v: unknown): Dict => {
    const found = look(v);
    return isDict(found) ? found : {};
  };
  const numberOf = (v: unknown) => {
    const n = look(v);
    return typeof n === 'number' ? n : 0;
  };

  const pages: { contents: string[]; resources: unknown; unit: number; size: number }[] = [];
  const seen = new Set<unknown>();
  const gather = (link: unknown, above: Dict) => {
    if (seen.has(link)) return;
    seen.add(link);
    const node = { ...above, ...dictOf(link) };
    if (Array.isArray(look(node['/Kids']))) {
      const { '/Resources': resources, '/MediaBox': box } = node;
      for (const kid of look(node['/Kids']) as unknown[]) gather(kid, { '/Resources': resources, '/MediaBox': box });
      return;
    }
    const box = list(look(node['/MediaBox'])).map(numberOf);
    const unit = numberOf(node['/UserUnit']) || 1;
    const contents = isLink(node['/Contents']) && !Array.isArray(look(node['/Contents'])) ? [node['/Contents']] : list(look(node['/Contents']));
    pages.push({ contents: contents.filter(isLink), resources: node['/Resources'], unit, size: Math.max(Math.abs(box[2] - box[0]), Math.abs(box[3] - box[1]), 0) * unit || 842 });
  };
  gather(dictOf(dictOf(objects.trailer?.value)['/Root'])['/Pages'], {});

  const streams = Object.entries(objects).flatMap(([key, o]) => (o.stream ? [{ id: key.replace('obj:', ''), dict: o.stream.dict }] : []));
  const forms = streams.filter((s) => s.dict['/Subtype'] === '/Form').map((s) => s.id);
  const images = streams.filter((s) => s.dict['/Subtype'] === '/Image');

  // 1 for grey, 3 for colour, and 0 for all kinds that are left as they are.
  const partsOf = (space: unknown): 0 | 1 | 3 => {
    const found = look(space);
    const [kind, more] = Array.isArray(found) ? found : [found];
    if (kind === '/DeviceRGB' || kind === '/CalRGB') return 3;
    if (kind === '/DeviceGray' || kind === '/CalGray') return 1;
    if (kind !== '/ICCBased') return 0;
    const n = numberOf(dictOf(more)['/N']);
    return n === 1 || n === 3 ? n : 0;
  };

  // data: the commands of the pages and forms by their id
  function pictures(data: Map<string, Uint8Array>): Picture[] {
    const sizes = new Map<string, [number, number]>();
    const known = new Map<string, Step[]>();
    const commands = (id: string) => {
      if (!known.has(id)) known.set(id, steps(data.get(id) ?? new Uint8Array()));
      return known.get(id)!;
    };
    let budget = 3_000_000; // some files draw forms inside forms inside forms
    const walk = (ids: string[], resources: unknown, from: Matrix, depth: number) => {
      const names = dictOf(dictOf(resources)['/XObject']);
      const things = new Map(Object.entries(names).map(([k, v]) => [plainName(k), v]));
      const saved: Matrix[] = [];
      let now = from;
      for (const step of ids.flatMap(commands)) {
        if (--budget < 0) return;
        if (step[0] === 'save') saved.push(now);
        else if (step[0] === 'back') now = saved.pop() ?? now;
        else if (step[0] === 'move') now = times(now, step[1]);
        else {
          const link = things.get(step[1]);
          if (!isLink(link)) continue;
          const dict = dictOf(link);
          if (dict['/Subtype'] === '/Image') {
            const [w, h] = sizes.get(link) ?? [0, 0];
            sizes.set(link, [Math.max(w, Math.hypot(now[0], now[1])), Math.max(h, Math.hypot(now[2], now[3]))]);
          } else if (dict['/Subtype'] === '/Form' && depth < 12) {
            const matrix = look(dict['/Matrix']);
            walk([link], dict['/Resources'] ?? resources, isMatrix(matrix) ? times(now, matrix) : now, depth + 1);
          }
        }
      }
    };
    for (const p of pages) walk(p.contents, p.resources, [p.unit, 0, 0, p.unit, 0, 0], 0);

    const largest = Math.max(...pages.map((p) => p.size), 72);
    const masks = new Map(images.filter((i) => isLink(i.dict['/SMask'])).map((i) => [i.dict['/SMask'] as string, i.id]));
    return images.flatMap(({ id, dict }): Picture[] => {
      const [width, height] = [numberOf(dict['/Width']), numberOf(dict['/Height'])];
      const parts = partsOf(dict['/ColorSpace']);
      const filters = list(look(dict['/Filter'])).map(look);
      const jpeg = filters.at(-1) === '/DCTDecode';
      const odd = dict['/ImageMask'] === true || dict['/Decode'] !== undefined || dict['/Matte'] !== undefined || Array.isArray(look(dict['/Mask'])) || numberOf(dict['/BitsPerComponent']) !== 8;
      const other = filters.some((f) => !['/DCTDecode', '/FlateDecode', '/LZWDecode', '/RunLengthDecode', '/ASCII85Decode', '/ASCIIHexDecode'].includes(String(f)));
      if (!parts || odd || other || !(width > 0 && height > 0)) return [];
      // One that is drawn in an unusual way counts as large as the page.
      const [wide, tall] = sizes.get(masks.get(id) ?? id) ?? [largest, largest];
      return [{ id, dict, width, height, parts, jpeg, wide, tall, mask: masks.has(id) }];
    });
  }

  // A signature covers every byte, so it does not survive any change.
  const signed = Object.values(objects).some((o) => isDict(o.value) && (o.value['/Type'] === '/Sig' || (o.value['/ByteRange'] !== undefined && o.value['/Contents'] !== undefined)));
  return { needed: images.length ? [...new Set([...pages.flatMap((p) => p.contents), ...forms])] : [], pictures, signed };
}

// The part of its dots that a picture needs on the paper, 1 for all of them.
export function scaleFor(p: Picture, dpi: number): number {
  const scale = Math.max((p.wide / 72) * dpi / p.width, (p.tall / 72) * dpi / p.height);
  return scale < 0.85 ? Math.max(scale, 8 / Math.max(p.width, p.height)) : 1;
}

// Tells what is in a JPEG, and leaves out notes in it that make a browser turn
// or colour it. A PDF does not look at those.
export function cleanJpeg(b: Bytes): { bytes: Bytes; width: number; height: number; parts: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const keep: Bytes[] = [b.subarray(0, 2)];
  let size: { width: number; height: number; parts: number } | null = null;
  for (let i = 2; i + 4 <= b.length; ) {
    if (b[i] !== 0xff) return null;
    const kind = b[i + 1];
    if (kind === 0xff) {
      i++;
      continue;
    }
    if (kind === 0xda) {
      if (!size) return null;
      keep.push(b.subarray(i));
      const bytes = new Uint8Array(keep.reduce((n, k) => n + k.length, 0));
      let at = 0;
      for (const k of keep) {
        bytes.set(k, at);
        at += k.length;
      }
      return { bytes, ...size };
    }
    const end = i + 2 + (b[i + 2] << 8 | b[i + 3]);
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) size = { height: b[i + 5] << 8 | b[i + 6], width: b[i + 7] << 8 | b[i + 8], parts: b[i + 9] };
    if (kind !== 0xe1 && kind !== 0xe2) keep.push(b.subarray(i, end));
    i = end;
  }
  return null;
}

// Prepares the dots of a picture so that they pack well, the way PNG does it:
// each line says how it differs from its neighbours.
export function filterRows(data: Uint8Array, width: number, parts: number): Bytes {
  const row = width * parts;
  const height = Math.floor(data.length / row);
  const out = new Uint8Array(height * (row + 1));
  const tries = Array.from({ length: 5 }, () => new Uint8Array(row));
  for (let y = 0; y < height; y++) {
    const at = y * row;
    const sums = [0, 0, 0, 0, 0];
    for (let x = 0; x < row; x++) {
      const v = data[at + x];
      const a = x >= parts ? data[at + x - parts] : 0;
      const b = y ? data[at + x - row] : 0;
      const c = x >= parts && y ? data[at + x - row - parts] : 0;
      const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      const near = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const all = [v, v - a, v - b, v - ((a + b) >> 1), v - near];
      for (let k = 0; k < 5; k++) {
        const n = (tries[k][x] = all[k]);
        sums[k] += n < 128 ? n : 256 - n;
      }
    }
    const best = sums.indexOf(Math.min(...sums));
    out[y * (row + 1)] = best;
    out.set(tries[best], y * (row + 1) + 1);
  }
  return out;
}
