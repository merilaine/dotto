// Turning tables into trees (JSON, XML, YAML) and back.

// A cell holds text, a number, true or false, or nothing.
export type Row = unknown[];
export interface Sheet {
  name: string;
  rows: Row[];
}
type Tree = Record<string, unknown>;

const isObject = (v: unknown): v is Tree => v !== null && typeof v === 'object' && !Array.isArray(v);

// "42" becomes 42, but "007", "+372..." and very long numbers stay text.
export function typed(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(v) && v.replace(/[-.]/g, '').length <= 15) return Number(v);
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === 'true';
  return v;
}

export function rowsToObjects(rows: Row[], guess = false): Tree[] {
  if (!rows.length) return [];
  const width = rows.reduce((n, r) => Math.max(n, r.length), 0);
  const used = new Set<string>();
  const keys = Array.from({ length: width }, (_, i) => {
    const base = String(rows[0][i] ?? '').trim() || `column_${i + 1}`;
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
    used.add(key);
    return key;
  });
  return rows.slice(1).map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] === '' || r[i] === undefined ? null : guess ? typed(r[i]) : r[i]])));
}

export function sheetsToTree(sheets: Sheet[], guess = false): Tree | Tree[] {
  if (sheets.length === 1) return rowsToObjects(sheets[0].rows, guess);
  return Object.fromEntries(sheets.map((s) => [s.name, rowsToObjects(s.rows, guess)]));
}

function flatten(value: Tree, prefix: string, out: Map<string, unknown>): Map<string, unknown> {
  for (const [k, v] of Object.entries(value)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (isObject(v) && Object.keys(v).length) flatten(v, key, out);
    else out.set(key, v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
  }
  return out;
}

function tableRows(list: unknown[]): Row[] {
  if (list.length && list.every(Array.isArray)) {
    return (list as unknown[][]).map((r) => r.map((v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)));
  }
  const flat = list.map((v) => (isObject(v) ? flatten(v, '', new Map()) : new Map<string, unknown>([['value', Array.isArray(v) ? JSON.stringify(v) : v]])));
  const keys = new Set(flat.flatMap((m) => [...m.keys()]));
  return [[...keys], ...flat.map((m) => [...keys].map((k) => m.get(k) ?? null))];
}

export function treeToSheets(tree: unknown): Sheet[] {
  let value = tree;
  let name = 'Sheet1';
  // Step into wrappers such as { "items": [...] } or <rows><row/>...</rows>.
  while (isObject(value) && Object.keys(value).length === 1 && typeof Object.values(value)[0] === 'object' && Object.values(value)[0] !== null) {
    [[name, value]] = Object.entries(value);
  }
  if (Array.isArray(value)) return [{ name, rows: tableRows(value) }];
  if (!isObject(value)) return [{ name, rows: tableRows([value]) }];
  const lists = Object.entries(value).filter((e): e is [string, unknown[]] => Array.isArray(e[1]) && e[1].length > 0 && e[1].every((x) => x !== null && typeof x === 'object'));
  if (!lists.length) return [{ name, rows: tableRows([value]) }];
  const rest = Object.fromEntries(Object.entries(value).filter(([k]) => !lists.some(([l]) => l === k)));
  const sheets = lists.map(([k, v]) => ({ name: k, rows: tableRows(v) }));
  if (Object.keys(rest).length) sheets.push({ name: 'info', rows: tableRows([rest]) });
  return sheets;
}

const xmlName = (k: string) => {
  if (k === '#text') return k;
  const at = k.startsWith('@') ? '@' : '';
  let n = k.slice(at.length).trim().replace(/[^\p{L}\p{N}_.:-]+/gu, '_') || 'item';
  if (!/^[\p{L}_]/u.test(n)) n = `_${n}`;
  return at + n;
};

export function treeToXmlShape(tree: unknown): Tree {
  const clean = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map((x) => (Array.isArray(x) ? { item: clean(x) } : clean(x)));
    if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [xmlName(k), clean(x)]));
    return v ?? '';
  };
  const v = clean(tree);
  if (Array.isArray(v)) return { rows: { row: v } };
  if (!isObject(v)) return { data: v };
  const keys = Object.keys(v);
  if (keys.length === 1 && !Array.isArray(v[keys[0]]) && !keys[0].startsWith('@') && keys[0] !== '#text') return v;
  return { data: v };
}

export function typeTree(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(typeTree);
  if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeTree(x)]));
  return typed(v);
}
