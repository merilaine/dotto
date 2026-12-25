// Reading and writing CSV and TSV, and working out text encodings.

import type { Row } from './shape.ts';

export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Older Windows files. In Cyrillic text most letters are above 0xC0,
    // in Western text only the occasional accented one is.
    let high = 0;
    let latin = 0;
    for (const b of bytes) {
      if (b >= 0xc0) high++;
      else if ((b | 32) >= 97 && (b | 32) <= 122) latin++;
    }
    return new TextDecoder(high > latin * 0.4 ? 'windows-1251' : 'windows-1252').decode(bytes);
  }
}

function guessDelimiter(text: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0, '|': 0 };
  let quoted = false;
  let lines = 0;
  for (const c of text.slice(0, 20000)) {
    if (c === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (c === '\n') {
      if (++lines === 1 && Object.values(counts).some(Boolean)) break; // the header row decides
    } else if (c in counts) counts[c]++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] : ',';
}

export function parseDelimited(text: string, delimiter?: string): string[][] {
  text = text.replace(/^\uFEFF/, '');
  const hint = /^sep=(.)\r?\n/i.exec(text);
  if (hint) text = text.slice(hint[0].length);
  const d = delimiter ?? hint?.[1] ?? guessDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let started = false; // the current cell began with a quote
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell === '' && !started) quoted = started = true;
    else if (c === d) {
      row.push(cell);
      cell = '';
      started = false;
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      started = false;
    } else cell += c;
  }
  if (cell !== '' || row.length || started) {
    row.push(cell);
    rows.push(row);
  }
  while (rows.length && rows.at(-1)!.every((c) => c === '')) rows.pop();
  return rows;
}

export function writeDelimited(rows: Row[], d: string): string {
  const cell = (v: unknown) => {
    const s = v == null ? '' : typeof v === 'boolean' ? String(v).toUpperCase() : String(v);
    return s.includes(d) || /["\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const width = rows.reduce((n, r) => Math.max(n, r.length), 0);
  const line = (r: Row) => Array.from({ length: width }, (_, i) => cell(r[i])).join(d);
  // The mark at the start tells Excel the text is UTF-8, so õ, ä and ж survive.
  return '\uFEFF' + rows.map(line).join('\r\n') + '\r\n';
}
