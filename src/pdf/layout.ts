// A PDF only says which letters stand where. This works out lines, paragraphs,
// lists and tables from that. All places are in points from the top left corner.

import type { Box, Item, PageContent, Picture, Rules } from './read.ts';

export type Run = Item & { up?: boolean; tab?: boolean }; // up: a small raised number
export interface Part {
  x: number;
  runs: Run[];
}
export interface Line {
  y: number;
  size: number;
  x: number;
  end: number;
  top: number;
  bottom: number;
  parts: Part[];
}
type Pieces = Pick<Line, 'y' | 'size'> & { items: Item[] };
export type Edges = Pick<Box, 'x0' | 'x1'>;

interface Place {
  top: number;
  bottom: number;
  fresh?: boolean; // starts a new page
  page?: number;
}
export interface Text extends Place {
  type: 'text';
  align: 'left' | 'center' | 'right' | 'both';
  runs: Run[];
  indent: number;
  offset?: number; // how much further in the first line starts
  bullet?: boolean;
  hang?: number;
  tabs: { at: number; right?: boolean }[];
  size: number;
  before: number;
  lines: number;
  line: number;
  level?: number; // 1 to 3 for headings
}
interface Cell extends Box {
  r: number;
  c: number;
  w: number;
  h: number;
  items: Item[];
  blocks?: Text[];
}
interface Grid extends Box {
  xs: number[];
  ys: number[];
  cells: Cell[];
  owner: Cell[][]; // the cell at each place, because cells can be joined
}
export type Table = { type: 'table' } & Grid & Place;
export type Image = { type: 'picture' } & Picture & Place;
export type Block = Text | Table | Image;

// A line of the header or footer. counts: which number in it follows the page.
export interface Repeated {
  line: Line;
  counts: number;
  y: number;
}
export interface Understood {
  blocks: Block[];
  box: Edges;
  body: number;
  header: Repeated[] | null;
  footer: Repeated[] | null;
  width: number;
  height: number;
}

const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;
const BULLET = /^[•●○◦▪■□‣⁃–—·✓➢*\ue000-\uf8ff-]$/;

/* ---------- Lines ---------- */

// Puts pieces of text on the same height next to each other. A wide gap starts
// a new part of the line.
export function toLines(items: Item[]): Line[] {
  const lines: Pieces[] = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.findLast((l) => Math.abs(l.y - item.y) < 0.45 * Math.max(l.size, item.size) && l.y > item.y - 40);
    if (line) {
      line.items.push(item);
      if (item.size > line.size) [line.size, line.y] = [item.size, item.y];
    } else lines.push({ y: item.y, size: item.size, items: [item] });
  }
  for (const line of lines) line.items = weave(line.items);
  return lines.map(finish);
}

// Some programs write a line first and its commas, from another font, later.
// So a sign that stands inside of a longer piece divides that piece at a space.
function weave(items: Item[]): Item[] {
  const small = items.filter((i) => i.text.length < 4);
  if (!small.length || small.length === items.length) return items;
  let out = items;
  for (const s of small) {
    const at = out.findIndex((i) => i !== s && i.text.length > 4 && s.x > i.x + 2 && s.x + s.w / 2 < i.x + i.w - 1);
    if (at < 0) continue;
    const long = out[at];
    const guess = ((s.x - long.x) / long.w) * long.text.length;
    const spaces = [...long.text.matchAll(/\s+/g)].map((m) => m.index);
    const cut = spaces.sort((a, b) => Math.abs(a - guess) - Math.abs(b - guess))[0];
    if (cut === undefined) continue;
    const back = long.text.slice(cut).trimStart();
    const from = s.x + s.w + long.size * 0.2;
    out = [...out.slice(0, at), { ...long, text: long.text.slice(0, cut), w: s.x - long.x }, { ...long, text: back, x: from, w: Math.max(1, long.x + long.w - from) }, ...out.slice(at + 1)];
  }
  return out;
}

function finish(line: Pieces): Line {
  const items = line.items.sort((a, b) => a.x - b.x);
  const parts: Part[] = [];
  let last: Item | null = null;
  for (const item of items) {
    const gap = last ? item.x - (last.x + last.w) : 0;
    const raised = item.size < line.size * 0.8 && line.y - item.y > line.size * 0.15;
    const piece: Run = { ...item, up: raised };
    if (!last || gap > Math.max(line.size * 1.6, 12)) parts.push({ x: item.x, runs: [piece] });
    else {
      const { runs } = parts.at(-1)!;
      if (gap > line.size * 0.14 && !/\s$/.test(runs.at(-1)!.text) && !/^\s/.test(item.text)) piece.text = ` ${piece.text}`;
      runs.push(piece);
    }
    last = item;
  }
  const end = items.reduce((n, i) => Math.max(n, i.x + i.w), 0);
  return { y: line.y, size: line.size, x: items[0].x, end, top: line.y - line.size * 0.8, bottom: line.y + line.size * 0.25, parts };
}

const textOf = (line: Pick<Line, 'parts'>) => line.parts.map((p) => p.runs.map((r) => r.text).join('')).join('\t');

const endOf = (part: Part) => part.runs.at(-1)!.x + part.runs.at(-1)!.w;

/* ---------- Columns ---------- */

// Looks for an empty strip in the middle of the page with text on both sides.
export function inColumns(items: Item[], width: number): Item[][] {
  const lines = toLines(items);
  const wide = (l: Line) => l.parts.map((p) => ({ x0: p.x, x1: endOf(p), y: l.y }));
  const parts = lines.flatMap(wide);
  let best: { x: number; score: number; crossing: number[] } | null = null;
  for (let x = width * 0.35; x <= width * 0.65; x += 3) {
    const crossing = parts.filter((p) => p.x0 < x && p.x1 > x);
    const left = parts.filter((p) => p.x1 <= x && p.x1 > x - width * 0.12 && p.x1 - p.x0 > width * 0.2);
    const right = parts.filter((p) => p.x0 >= x && p.x0 < x + width * 0.08 && p.x1 - p.x0 > width * 0.2);
    if (left.length < 6 || right.length < 6 || crossing.length > Math.min(left.length, right.length) / 2) continue;
    const score = left.length + right.length - crossing.length * 3;
    if (!best || score > best.score) best = { x, score, crossing: crossing.map((p) => p.y) };
  }
  if (!best) return [items];
  // Text across the full width divides the page into bands.
  const { x: strip } = best;
  const cuts = [...new Set(best.crossing)].sort((a, b) => a - b);
  const groups: Item[][] = [];
  const across = (y: number) => cuts.some((c) => Math.abs(c - y) < 2);
  let from = -Infinity;
  const band = (to: number) => {
    const inside = items.filter((i) => i.y > from && i.y < to && !across(i.y));
    groups.push(inside.filter((i) => i.x < strip), inside.filter((i) => i.x >= strip));
  };
  for (const cut of cuts) {
    band(cut - 2);
    groups.push(items.filter((i) => Math.abs(i.y - cut) < 2));
    from = cut + 2;
  }
  band(Infinity);
  const out: Item[][] = [];
  let full = false;
  for (const g of groups) {
    if (!g.length) continue;
    const crosses = across(g[0].y);
    if (crosses && full) out.at(-1)!.push(...g);
    else out.push(g);
    full = crosses;
  }
  return out;
}

/* ---------- Tables ---------- */

const near = (list: number[], v: number, by = 3) => list.find((n) => Math.abs(n - v) <= by);
function snap(values: number[]): number[] {
  const out: number[] = [];
  for (const v of [...values].sort((a, b) => a - b)) if (near(out, v) === undefined) out.push(v);
  return out;
}

// Lines that touch each other form a grid.
export function findTables({ across, down }: Rules): Grid[] {
  type Side = Box & { flat?: boolean };
  const all: Side[] = [...across.map((s) => ({ x0: s.x0, x1: s.x1, y0: s.y, y1: s.y, flat: true })), ...down.map((s) => ({ x0: s.x, x1: s.x, y0: s.y0, y1: s.y1 }))];
  const groups: Side[][] = [];
  for (const s of all) {
    const touching = groups.filter((g) => g.some((o) => o.x0 <= s.x1 + 3 && s.x0 <= o.x1 + 3 && o.y0 <= s.y1 + 3 && s.y0 <= o.y1 + 3));
    for (const g of touching) groups.splice(groups.indexOf(g), 1);
    groups.push([s, ...touching.flat()]);
  }
  const tables: Grid[] = [];
  for (const g of groups) {
    const flat = g.filter((s) => s.flat);
    const tall = g.filter((s) => !s.flat);
    const xs = snap(tall.map((s) => s.x0));
    const ys = snap(flat.map((s) => s.y0));
    if (xs.length < 2 || ys.length < 2 || (xs.length - 1) * (ys.length - 1) < 2 || xs.length > 40) continue;
    const wall = (x: number, y0: number, y1: number) => tall.some((s) => Math.abs(s.x0 - x) <= 3 && s.y0 <= (y0 + y1) / 2 && s.y1 >= (y0 + y1) / 2);
    const floor = (y: number, x0: number, x1: number) => flat.some((s) => Math.abs(s.y0 - y) <= 3 && s.x0 <= (x0 + x1) / 2 && s.x1 >= (x0 + x1) / 2);
    const owner: Cell[][] = ys.slice(1).map(() => []);
    const cells: Cell[] = [];
    for (let r = 0; r < ys.length - 1; r++) {
      for (let c = 0; c < xs.length - 1; c++) {
        if (owner[r][c]) continue;
        let [w, h] = [1, 1];
        while (c + w < xs.length - 1 && !owner[r][c + w] && !wall(xs[c + w], ys[r], ys[r + 1])) w++;
        while (r + h < ys.length - 1 && !floor(ys[r + h], xs[c], xs[c + w])) h++;
        const cell: Cell = { r, c, w, h, x0: xs[c], x1: xs[c + w], y0: ys[r], y1: ys[r + h], items: [] };
        cells.push(cell);
        for (let i = r; i < r + h; i++) for (let j = c; j < c + w; j++) owner[i][j] = cell;
      }
    }
    if (cells.length > 1) tables.push({ xs, ys, cells, owner, x0: xs[0], x1: xs.at(-1)!, y0: ys[0], y1: ys.at(-1)! });
  }
  // A table inside a cell of another one stays part of the large one.
  const within = (a: Grid, b: Grid) => a !== b && a.x0 >= b.x0 - 2 && a.x1 <= b.x1 + 2 && a.y0 >= b.y0 - 2 && a.y1 <= b.y1 + 2;
  return tables.filter((t) => !tables.some((o) => within(t, o)));
}

/* ---------- Paragraphs ---------- */

interface Lines {
  lines: Line[];
  bullet: boolean;
  numbered: boolean;
  rest: number; // where all lines but the first start
  before: number;
}

const same = (a: Line, b: Line) => Math.abs(a.size - b.size) < 0.6;

// box: the left and right edge of the text around
export function toParagraphs(lines: Line[], box: Edges): Text[] {
  const out: Lines[] = [];
  const width = box.x1 - box.x0;
  const gaps = lines.slice(1).map((l, i) => (same(l, lines[i]) ? (l.y - lines[i].y) / l.size : 0)).filter((g) => g > 0.8 && g < 2.2);
  const usual = middle(gaps) || 1.2;
  const full = limits(lines, box, usual);
  let para: Lines | null = null;
  let last: Line | null = null;
  for (const line of lines) {
    const first = line.parts[0].runs[0].text.trim();
    const bullet = BULLET.test(first) && (line.parts.length > 1 || line.parts[0].runs.length > 1);
    const numbered = /^(\d{1,3}|[a-z])[.)](\s|$)/i.test(textOf(line).trim());
    const gap = last ? (line.y - last.y) / line.size : 0;
    const centre = (l: Line) => Math.abs((l.x + l.end) / 2 - (box.x0 + box.x1) / 2) < 4 && l.x - box.x0 > width * 0.04;
    const joins = para && last && same(line, last) && gap < usual * 1.25 + 0.12 && gap > 0.5
      && !bullet && !numbered && line.parts.length === 1 && (last.parts.length === 1 || para.bullet || para.numbered)
      // The line before was full: the first word of this one had no room there.
      && (last.end + wordWidth(line) > full.get(last)! - width * 0.03 || (centre(line) && centre(last)))
      && (Math.abs(line.x - para.rest) < line.size * 0.7 || para.lines.length === 1 || centre(line));
    if (para && joins) {
      if (para.lines.length === 1) para.rest = line.x;
      para.lines.push(line);
    } else {
      para = { lines: [line], bullet, numbered, rest: line.x, before: last ? Math.max(0, line.y - last.y - usual * line.size) : 0 };
      out.push(para);
    }
    last = line;
  }
  return out.map((p) => shape(p, box, usual));
}

// How far to the right the text around each line goes. A narrow column has an
// edge of its own.
function limits(lines: Line[], box: Edges, usual: number): Map<Line, number> {
  const out = new Map<Line, number>();
  let run: Line[] = [];
  const close = () => {
    const ends = run.map((l) => l.end - l.x);
    const widest = Math.max(...ends);
    const narrow = run.length > 3 && widest > 110 && middle(ends) > widest * 0.86;
    for (const l of run) out.set(l, narrow ? l.x + widest : box.x1);
    run = [];
  };
  for (const line of lines) {
    const last = run.at(-1);
    if (last && !(same(last, line) && Math.abs(last.x - line.x) < 3 && (line.y - last.y) / line.size < usual * 1.25 + 0.12)) close();
    run.push(line);
  }
  if (run.length) close();
  return out;
}

function wordWidth(line: Line): number {
  const run = line.parts[0].runs.find((r) => r.text.trim()) ?? line.parts[0].runs[0];
  const word = run.text.trim().split(/\s/)[0];
  return (run.w * word.length) / Math.max(1, run.text.length) + line.size * 0.25;
}

function shape(p: Lines, box: Edges, usual: number): Text {
  const width = box.x1 - box.x0;
  const [first] = p.lines;
  const all = (test: (l: Line) => boolean) => p.lines.every(test);
  const left = Math.min(...p.lines.map((l) => l.x));
  const spare = (l: Line) => box.x1 - l.end;
  let align: Text['align'] = 'left';
  if (!p.bullet && first.parts.length === 1) {
    if (all((l) => Math.abs(l.x - box.x0 - spare(l)) < 6 && l.x - box.x0 > width * 0.04)) align = 'center';
    else if (all((l) => spare(l) < 3 && l.x - box.x0 > width * 0.25)) align = 'right';
    else if (p.lines.length > 2 && p.lines.slice(0, -1).every((l) => spare(l) < 2)) align = 'both';
  }
  const runs: Run[] = [];
  const tabs: Part[] = [];
  p.lines.forEach((line, n) => {
    line.parts.forEach((part, k) => {
      if (k) {
        runs.push({ ...part.runs[0], text: '\t', tab: true });
        tabs.push(part);
      }
      part.runs.forEach((run) => runs.push(run));
    });
    const next = p.lines[n + 1];
    if (!next) return;
    // Join the lines. A hyphen at the end of a line usually only divides a word.
    const end = runs.at(-1)!;
    const word = next.parts[0].runs[0].text;
    if (/\p{Ll}[-\u00ad]$/u.test(end.text) && /^\p{Ll}/u.test(word)) runs[runs.length - 1] = { ...end, text: end.text.slice(0, -1) };
    else if (!/\s$/.test(end.text)) runs[runs.length - 1] = { ...end, text: `${end.text} ` };
  });
  if (p.bullet) {
    // The sign itself becomes a real list in Word.
    runs.shift();
    if (runs[0]?.tab) runs.shift();
    if (runs[0]) runs[0] = { ...runs[0], text: runs[0].text.trimStart() };
    const start = first.parts[1]?.x ?? first.parts[0].runs[1]?.x ?? first.x + 18;
    return { type: 'text', align, runs, bullet: true, indent: Math.max(18, start - box.x0), hang: Math.max(9, start - first.x), tabs: [], size: first.size, before: p.before, lines: p.lines.length, top: first.top, bottom: p.lines.at(-1)!.bottom, line: usual };
  }
  const indent = align === 'left' || align === 'both' ? Math.max(0, (p.lines.length > 1 ? p.rest : left) - box.x0) : 0;
  const offset = p.lines.length > 1 && (align === 'left' || align === 'both') ? first.x - p.rest : 0;
  return {
    type: 'text', align, runs, indent: indent < 2 ? 0 : indent, offset: Math.abs(offset) < 2 ? 0 : offset,
    // A number that ends at the edge, as in a price list, stays at the edge.
    tabs: tabs.map((part) => {
      const end = endOf(part);
      return Math.abs(box.x1 - end) < 3 ? { at: end - box.x0, right: true } : { at: part.x - box.x0 };
    }),
    size: first.size, before: p.before, lines: p.lines.length, top: first.top, bottom: p.lines.at(-1)!.bottom, line: usual,
  };
}

/* ---------- The whole document ---------- */

const edges = (items: Item[]): Edges => ({ x0: Math.min(...items.map((i) => i.x)), x1: Math.max(...items.map((i) => i.x + i.w)) });
const inside = (i: Item, b: Box) => i.x + i.w / 2 > b.x0 && i.x + i.w / 2 < b.x1 && i.y - i.size * 0.3 > b.y0 && i.y - i.size * 0.3 < b.y1;

// Text that stands at the top or bottom of most pages goes into the header or
// footer of the Word file. Numbers in it may count up.
function repeated(pages: PageContent[]) {
  const found: Record<'header' | 'footer', Repeated[] | null> = { header: null, footer: null };
  if (pages.length < 3) return found;
  type Zone = (l: Pick<Line, 'y'>, p: PageContent) => boolean;
  const zones: ['header' | 'footer', Zone][] = [['header', (l, p) => l.y < p.height * 0.09], ['footer', (l, p) => l.y > p.height * 0.92]];
  for (const [name, zone] of zones) {
    const seen = new Map<string, { n: number; line: Line }[]>();
    pages.forEach((p, n) => {
      const all = toLines(p.items);
      // It stands apart from the text.
      const apart = (l: Line) => all.every((o) => o === l || zone(o, p) || Math.abs(o.y - l.y) > l.size * 1.9);
      for (const line of all.filter((l) => zone(l, p) && apart(l))) {
        const key = `${textOf(line).replace(/\d+/g, '#').trim()}|${Math.round(line.y / 6)}`;
        seen.set(key, [...(seen.get(key) ?? []), { n, line }]);
      }
    });
    const lines = [...seen.values()].filter((list) => list.length >= Math.max(2, pages.length * 0.6));
    if (!lines.length) continue;
    found[name] = lines.map((list) => {
      const { line, n } = list[0];
      const number = (l: { line: Line }, k: number) => (textOf(l.line).match(/\d+/g) ?? [])[k];
      // Does this number follow the page?
      const counts = (line.parts.flatMap((p) => p.runs).map((r) => r.text).join('\t').match(/\d+/g) ?? []).findIndex((_, k) => list.every((l) => Number(number(l, k)) - l.n === Number(number(list[0], k)) - n) && list.length > 1);
      return { line, counts, y: line.y };
    }).sort((a, b) => a.y - b.y);
    for (const { n, line } of lines.flat()) {
      const gone = new Set(line.parts.flatMap((p) => p.runs.map((r) => `${r.x}|${r.y}`)));
      pages[n].items = pages[n].items.filter((i) => !gone.has(`${i.x}|${i.y}`));
    }
  }
  return found;
}

export function understand(pages: PageContent[]): Understood {
  const { header, footer } = repeated(pages);
  const texts = pages.flatMap((p) => p.items);
  const box = texts.length ? edges(texts) : { x0: 72, x1: pages[0].width - 72 };
  // Short lines say nothing about the right edge. Then it is as wide as the left one.
  const edge = pages[0].width - Math.max(36, box.x0);
  if (box.x1 < edge - pages[0].width * 0.12) box.x1 = edge;
  // The size most letters have is the size of ordinary text.
  const sizes = new Map<number, number>();
  for (const i of texts) sizes.set(Math.round(i.size * 2) / 2, (sizes.get(Math.round(i.size * 2) / 2) ?? 0) + i.text.length);
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11;

  const blocks: Block[] = [];
  pages.forEach((page, n) => {
    const own: (Table | Image)[] = [];
    const tables = findTables(page);
    const rest: Item[] = [];
    for (const item of page.items) {
      const cell = tables.flatMap((t) => t.cells).find((c) => inside(item, c));
      if (cell) cell.items.push(item);
      else rest.push(item);
    }
    for (const t of tables) {
      const filled = t.cells.filter((c) => c.items.length);
      if (!filled.length) continue;
      for (const c of t.cells) c.blocks = c.items.length ? toParagraphs(toLines(c.items), { x0: c.x0 + 4, x1: c.x1 - 4 }) : [];
      own.push({ type: 'table', ...t, top: t.y0, bottom: t.y1 });
    }
    // The coloured cells of a table are not a drawing.
    const real = own.filter((b) => b.type === 'table');
    page.pictures = page.pictures.filter((p) => !p.words || !real.some((t) => p.x0 < t.x1 && p.x1 > t.x0 && p.y0 < t.y1 && p.y1 > t.y0));
    for (const p of page.pictures) own.push({ type: 'picture', ...p, top: p.y0, bottom: p.y1 });
    const free = page.pictures.length ? rest.filter((i) => !page.pictures.some((p) => p.words && inside(i, p))) : rest;
    const groups = inColumns(free, page.width);
    const flow = groups.flatMap((g) => toParagraphs(toLines(g), groups.length > 1 && g.length ? edges(g) : box));
    // Tables and pictures go before the first text that stands below them.
    const list: Block[] = [...flow];
    for (const b of own.sort((a, c) => a.top - c.top)) {
      const mid = (b.top + b.bottom) / 2;
      const at = list.findIndex((f) => f.top > mid);
      list.splice(at < 0 ? list.length : at, 0, b);
    }
    if (n && list.length) {
      const before = pages[n - 1];
      const end = Math.max(0, ...blocks.filter((b) => b.page === n - 1).map((b) => b.bottom));
      // The text goes on by itself when the page before was full.
      list[0].fresh = end < before.height * 0.8 || list[0].type === 'picture' || before.width !== page.width;
      if (!list[0].fresh) goesOn(blocks, list);
    }
    for (const b of list) blocks.push({ ...b, page: n });
  });
  for (const b of blocks) if (b.type === 'text') b.level = levelOf(b, body);
  return { blocks, box, body, header, footer, width: pages[0].width, height: pages[0].height };
}

// A paragraph may be divided between two pages.
function goesOn(blocks: Block[], list: Block[]) {
  const [a, b] = [blocks.at(-1), list[0]];
  if (a?.type !== 'text' || b.type !== 'text' || a.bullet !== b.bullet || a.level || Math.abs(a.size - b.size) > 0.6 || b.bullet || a.align !== b.align) return;
  const [end, start] = [a.runs.map((r) => r.text).join('').trim(), b.runs.map((r) => r.text).join('').trim()];
  if (a.lines < 2 || /[.!?:;)"”»]$/.test(end) || !/^[\p{Ll}\d(]/u.test(start)) return;
  a.runs.push({ ...b.runs[0], text: ' ' }, ...b.runs);
  list.shift();
}

function levelOf(b: Text, body: number): number {
  const letters = b.runs.filter((r) => r.text.trim());
  if (!letters.length || b.lines > 3 || b.bullet || b.tabs?.length) return 0;
  const count = letters.reduce((n, r) => n + r.text.length, 0);
  if (count > 160) return 0;
  if (b.size >= body * 1.7) return 1;
  if (b.size >= body * 1.25) return 2;
  return letters.every((r) => r.bold) && b.size >= body * 0.98 && count < 90 && b.align === 'left' ? 3 : 0;
}

export const plainText = (lines: Line[]) => lines.map(textOf);
