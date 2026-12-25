import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from '@e965/xlsx';
import { convertData } from '../src/data/index.ts';
import { parseDelimited } from '../src/data/text.ts';
import type { FormatId } from '../src/formats.ts';
import type { Bytes } from '../src/types.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const go = async (from: FormatId, to: FormatId, input: string | Bytes) => (await convertData({ from, to, bytes: typeof input === 'string' ? enc(input) : input })).map((f) => f.bytes);
const text = async (...a: Parameters<typeof go>) => new TextDecoder().decode((await go(...a))[0]);
const json = async (from: FormatId, input: string | Bytes) => JSON.parse(await text(from, 'json', input));

test('CSV: quotes, new lines and semicolons', () => {
  assert.deepEqual(parseDelimited('a;b\r\n"x;1";"say ""hi""\nthere"\r\n'), [['a', 'b'], ['x;1', 'say "hi"\nthere']]);
});

test('codes with leading zeros stay text', async () => {
  assert.deepEqual(await json('csv', 'code,n\n007,1.50\n'), [{ code: '007', n: 1.5 }]);
  const wb = XLSX.read((await go('csv', 'xlsx', 'code,n\n007,1.50\n'))[0]);
  assert.equal(wb.Sheets.Sheet1.A2.v, '007');
  assert.equal(wb.Sheets.Sheet1.B2.v, 1.5);
});

test('old Windows Cyrillic and Estonian text', async () => {
  const cyr = Uint8Array.from([0xc3, 0xee, 0xf0, 0xee, 0xe4, 0x0a, 0xd2, 0xe0, 0xeb, 0xeb, 0xe8, 0xed, 0xed]);
  assert.deepEqual(await json('csv', cyr), [{ Город: 'Таллинн' }]);
  const est = Uint8Array.from([...enc('nimi\nK'), 0xe4, ...enc('ru P'), 0xf5, ...enc('ld')]);
  assert.deepEqual(await json('csv', est), [{ nimi: 'Käru Põld' }]);
});

test('dates survive XLSX to CSV and ODS', async () => {
  const ws = XLSX.utils.aoa_to_sheet([['day'], [{ t: 'n', v: 46379, z: 'dd.mm.yyyy' }], [{ t: 'n', v: 46024.5729166667, z: 'yyyy-mm-dd hh:mm' }]]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'A');
  const file = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
  assert.equal(await text('xlsx', 'csv', file), 'day\r\n2026-12-23\r\n2026-01-02 13:45:00\r\n');
  const ods = (await go('xlsx', 'ods', file))[0];
  assert.equal(await text('ods', 'csv', ods), 'day\r\n2026-12-23\r\n2026-01-02 13:45:00\r\n');
});

test('text in JSON and YAML is not turned into numbers', async () => {
  const wb = XLSX.read((await go('yaml', 'xlsx', '- ver: "1.10"\n'))[0]);
  assert.equal(wb.Sheets.Sheet1.A2.v, '1.10');
});

test('several lists give several files', async () => {
  assert.equal((await go('json', 'csv', '{"a":[{"x":1}],"b":[{"y":2}]}')).length, 2);
});

test('XML there and back', async () => {
  const tree = { shop: { item: [{ '@id': 1, name: 'A & B' }, { '@id': 2, name: '<C>' }] } };
  const xml = await text('json', 'xml', JSON.stringify(tree));
  assert.deepEqual(await json('xml', xml), tree);
});

test('very long numbers stay exact', async () => {
  assert.match(await text('json', 'csv', '[{"id":12345678901234567890}]'), /12345678901234567890/);
});

test('mistakes are explained', async () => {
  await assert.rejects(go('json', 'csv', '{"a":'), /mistake/);
  await assert.rejects(go('xml', 'json', '<a><b></a>'), /mistake/);
  await assert.rejects(go('yaml', 'json', 'a: [1'), /mistake/);
});
