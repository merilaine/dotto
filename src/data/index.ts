import { decodeText, parseDelimited, writeDelimited } from './text.ts';
import { sheetsToTree, treeToSheets, treeToXmlShape, typeTree, typed, type Row, type Sheet } from './shape.ts';
import type { CellObject, WorkBook } from '@e965/xlsx';
import type { FormatId } from '../formats.ts';
import type { Bytes, JobSettings, Made } from '../types.ts';

type Library = typeof import('@e965/xlsx');

const BOOKS: FormatId[] = ['xlsx', 'xls', 'ods'];
const TREES: FormatId[] = ['json', 'xml', 'yaml'];
const utf8 = (s: string): Bytes => new TextEncoder().encode(s);
const problem = (e: unknown) => (e instanceof Error ? e.message : String(e));

const loadXlsx = () => import('@e965/xlsx');

function readBook(XLSX: Library, bytes: Bytes): WorkBook {
  let wb;
  try {
    wb = XLSX.read(bytes, { type: 'array', cellNF: true, cellFormula: true });
  } catch (e) {
    if (/password|encrypt/i.test(problem(e))) throw new Error('This spreadsheet is protected with a password. Remove it and try again.');
    throw new Error('This spreadsheet could not be read. It may be damaged.');
  }
  return wb;
}

// The library keeps the kind of a cell in t, its value in v and its look in z.
function cellValue(XLSX: Library, c: CellObject): unknown {
  if (c.t === 'e') return c.w ?? '#ERROR';
  if (c.t === 'd') return new Date(c.v as Date).toISOString().replace(/T00:00:00.*/, '').replace(/\.000Z$/, '');
  if (c.t === 'n' && c.z && XLSX.SSF.is_date(c.z)) {
    const v = c.v as number;
    const time = v % 1 !== 0;
    return XLSX.SSF.format(v < 1 ? 'hh:mm:ss' : time ? 'yyyy-mm-dd hh:mm:ss' : 'yyyy-mm-dd', v);
  }
  return c.v;
}

function bookToSheets(XLSX: Library, wb: WorkBook): Sheet[] {
  const sheets: Sheet[] = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const rows: Row[] = [];
    for (const [ref, c] of Object.entries(ws) as [string, CellObject][]) {
      if (ref[0] === '!') continue;
      const empty = c.v === undefined || c.v === '';
      if (empty && !c.f) continue;
      const at = XLSX.utils.decode_cell(ref);
      // A formula saved without its result is kept as a formula.
      (rows[at.r] ??= [])[at.c] = empty ? `=${c.f}` : cellValue(XLSX, c);
    }
    const full = Array.from(rows, (r) => Array.from(r ?? [], (v) => v ?? null));
    if (full.length || wb.SheetNames.length === 1) sheets.push({ name, rows: full });
  }
  return sheets.length ? sheets : [{ name: wb.SheetNames[0], rows: [] }];
}

// guess: turn text that looks like a number into a number. Only for files
// such as CSV, where everything is text.
function sheetsToBook(XLSX: Library, sheets: Sheet[], to: FormatId, guess: boolean): WorkBook {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const { name, rows } of sheets) {
    const width = rows.reduce((n, r) => Math.max(n, r.length), 0);
    if (to === 'xls' && (rows.length > 65536 || width > 256)) throw new Error('This table is too big for XLS. Choose XLSX instead.');
    if (rows.length > 1048576 || width > 16384) throw new Error('This table is too big for a spreadsheet.');
    const cells = rows.map((r) =>
      r.map((v) => {
        const n = guess ? typed(v) : v;
        if (typeof v === 'string' && typeof n === 'number') {
          const decimals = v.split('.')[1]?.length ?? 0;
          return { t: 'n', v: n, z: decimals ? `0.${'0'.repeat(decimals)}` : n > 99999999999 ? '0' : undefined };
        }
        if (typeof n === 'string' && n.length > 32767) throw new Error('One of the cells has too much text for a spreadsheet.');
        return n === '' ? null : n;
      }),
    );
    const ws = XLSX.utils.aoa_to_sheet(cells);
    ws['!cols'] = Array.from({ length: width }, (_, i) => ({
      wch: Math.min(60, Math.max(8, ...rows.slice(0, 200).map((r) => String(r[i] ?? '').length + 2))),
    }));
    const base = name.replace(/[[\]:*?/\\]/g, ' ').replace(/^'|'$/g, '').trim().slice(0, 28) || 'Sheet';
    let unique = base;
    for (let n = 2; used.has(unique.toLowerCase()); n++) unique = `${base} ${n}`;
    used.add(unique.toLowerCase());
    XLSX.utils.book_append_sheet(wb, ws, unique);
  }
  return wb;
}

// OpenDocument stores dates as dates, while Excel files store day numbers.
function datesForOds(XLSX: Library, wb: WorkBook) {
  for (const ws of Object.values(wb.Sheets)) {
    for (const [ref, c] of Object.entries(ws) as [string, CellObject][]) {
      if (ref[0] === '!' || c.t !== 'n' || !c.z || typeof c.v !== 'number' || c.v < 1 || !XLSX.SSF.is_date(c.z)) continue;
      const d = XLSX.SSF.parse_date_code(c.v);
      if (!d) continue;
      c.t = 'd';
      c.v = new Date(Date.UTC(d.y, d.m - 1, d.d, d.H, d.M, d.S));
      c.z = d.H || d.M || d.S ? 'yyyy/mm/dd\\ hh:mm:ss' : 'yyyy/mm/dd';
      delete c.w;
    }
  }
}

const writeBook = (XLSX: Library, wb: WorkBook, to: FormatId): Bytes => new Uint8Array(XLSX.write(wb, { type: 'array', bookType: to === 'xls' ? 'biff8' : to === 'ods' ? 'ods' : 'xlsx', compression: true }) as ArrayBuffer);

async function readTree(from: FormatId, bytes: Bytes): Promise<unknown> {
  const text = decodeText(bytes).replace(/^\uFEFF/, '');
  if (from === 'json') {
    try {
      // Whole numbers too long for JavaScript stay exact, as text.
      const exact = (_: string, v: unknown, ctx?: { source?: string }) => (typeof v === 'number' && ctx?.source && /^-?\d{16,}$/.test(ctx.source) && !Number.isSafeInteger(v) ? ctx.source : v);
      return JSON.parse(text, exact);
    } catch (e) {
      // One JSON object per line is also common.
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length > 1) {
        try {
          return lines.map((l) => JSON.parse(l));
        } catch { /* report the first problem */ }
      }
      throw new Error(`This JSON file has a mistake in it: ${problem(e)}`);
    }
  }
  if (from === 'yaml') {
    const { parseAllDocuments } = await import('yaml');
    const docs = parseAllDocuments(text);
    const bad = docs.find((d) => d.errors.length);
    if (bad) throw new Error(`This YAML file has a mistake in it: ${bad.errors[0].message.split('\n')[0]}`);
    const values = docs.map((d) => d.toJS());
    return values.length === 1 ? values[0] : values;
  }
  const { XMLParser, XMLValidator } = await import('fast-xml-parser');
  const valid = XMLValidator.validate(text, { allowBooleanAttributes: true });
  if (valid !== true) throw new Error(`This XML file has a mistake on line ${valid.err.line}.`);
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false, parseAttributeValue: false, ignoreDeclaration: true, ignorePiTags: true });
  return typeTree(parser.parse(text));
}

async function writeTree(to: FormatId, tree: unknown): Promise<Bytes> {
  if (to === 'json') return utf8(JSON.stringify(tree ?? null, null, 2) + '\n');
  if (to === 'yaml') {
    const { stringify } = await import('yaml');
    return utf8(stringify(tree ?? null, { aliasDuplicateObjects: false, lineWidth: 0 }));
  }
  const { XMLBuilder } = await import('fast-xml-parser');
  const builder = new XMLBuilder({ ignoreAttributes: false, attributeNamePrefix: '@', format: true, suppressBooleanAttributes: false });
  return utf8('<?xml version="1.0" encoding="UTF-8"?>\n' + builder.build(treeToXmlShape(tree)));
}

interface Task {
  from: FormatId;
  to: FormatId;
  bytes?: Bytes;
  settings?: JobSettings;
}

export async function convertData({ from, to, bytes = new Uint8Array(), settings = {} }: Task): Promise<Made[]> {
  const comma = settings.separator ?? ',';
  const one = (b: Bytes) => [{ name: '', bytes: b }];
  if (TREES.includes(from)) {
    const tree = await readTree(from, bytes);
    if (TREES.includes(to)) return one(await writeTree(to, tree));
    return writeSheets(treeToSheets(tree), to, comma);
  }
  if (BOOKS.includes(from)) {
    const XLSX = await loadXlsx();
    const wb = readBook(XLSX, bytes);
    if (to === 'ods') datesForOds(XLSX, wb);
    if (BOOKS.includes(to)) return one(writeBook(XLSX, wb, to));
    const sheets = bookToSheets(XLSX, wb);
    return TREES.includes(to) ? one(await writeTree(to, sheetsToTree(sheets))) : writeSheets(sheets, to, comma);
  }
  const rows = parseDelimited(decodeText(bytes), from === 'tsv' ? '\t' : undefined);
  const sheets = [{ name: 'Sheet1', rows }];
  return TREES.includes(to) ? one(await writeTree(to, sheetsToTree(sheets, true))) : writeSheets(sheets, to, comma, true);
}

async function writeSheets(sheets: Sheet[], to: FormatId, comma: string, guess = false): Promise<Made[]> {
  if (BOOKS.includes(to)) {
    const XLSX = await loadXlsx();
    return [{ name: '', bytes: writeBook(XLSX, sheetsToBook(XLSX, sheets, to, guess), to) }];
  }
  const d = to === 'tsv' ? '\t' : comma;
  return sheets.map((s) => ({ name: sheets.length > 1 ? s.name : '', bytes: utf8(writeDelimited(s.rows, d)) }));
}
