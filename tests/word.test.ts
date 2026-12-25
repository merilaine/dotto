import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { findTables, toLines, understand, type Block } from '../src/pdf/layout.ts';
import type { Item, PageContent } from '../src/pdf/read.ts';
import { makeWord } from '../src/pdf/word.ts';

const piece = (text: string, x: number, y: number, more: Partial<Item> = {}): Item => ({ text, x, y, w: text.length * 5, size: 10, font: 'Arial', bold: false, italic: false, colour: '#000000', ...more });
const page = (items: Item[]): PageContent => ({ width: 595, height: 842, items, across: [], down: [], pictures: [] });
const words = (b: Block) => (b.type === 'text' ? b.runs.map((r) => r.text).join('') : '');
const long = 'a line of text that goes on to the edge of the page and then on to the next one, as text does'; // 93 letters

test('lines become paragraphs, and a divided word becomes whole', () => {
  const { blocks } = understand([page([piece(long, 60, 100), piece(`${long.slice(0, 88)}para-`, 60, 112), piece('graph ends.', 60, 124), piece('A new one.', 60, 150)])]);
  assert.equal(blocks.length, 2);
  assert.match(words(blocks[0]), /does a line .*paragraph ends\.$/);
});

test('signs from another font find their place inside a line', () => {
  const [line] = toLines([piece('one two', 0, 10, { w: 70 }), piece(',', 30, 10, { w: 2 })]);
  assert.equal(line.parts.map((p) => p.runs.map((r) => r.text).join('')).join('|'), 'one, two');
});

test('lines that cross are a table, also with joined cells', () => {
  const across = [0, 20, 40].map((y) => ({ y, x0: 0, x1: 100 }));
  const down = [{ x: 0, y0: 0, y1: 40 }, { x: 50, y0: 0, y1: 20 }, { x: 100, y0: 0, y1: 40 }];
  const [table] = findTables({ across, down });
  assert.deepEqual(table.cells.map((c) => [c.r, c.c, c.w, c.h]), [[0, 0, 1, 1], [0, 1, 1, 1], [1, 0, 2, 1]]);
});

test('page numbers go into the footer and strange signs do no harm', () => {
  const pages = [1, 2, 3].map((n) => page([piece('Title', 60, 80, { size: 20, bold: true }), piece(`${long} <&> "${n}`, 60, 120), piece(`Page ${n}`, 270, 810)]));
  const doc = understand(pages);
  assert.equal(doc.footer?.length, 1);
  assert.ok(doc.blocks.every((b) => !/^Page/.test(words(b))));
  const files = unzipSync(makeWord(doc));
  assert.match(strFromU8(files['word/footer1.xml']), /PAGE/);
  const text = strFromU8(files['word/document.xml']);
  assert.match(text, /&lt;&amp;&gt; &quot;1/);
  assert.match(text, /Heading1/);
  assert.equal(Object.keys(files)[0], '[Content_Types].xml');
});

test('a page without anything still gives a file', () => {
  assert.ok(makeWord(understand([page([])])).length > 500);
});
