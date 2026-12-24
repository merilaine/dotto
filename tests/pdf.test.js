import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFString, StandardFonts, degrees } from 'pdf-lib';
import createQpdf from '@neslinesli93/qpdf-wasm';
import { parsePages, ranges, write } from '../src/pdf/plan.js';

test('page numbers are written short', () => {
  assert.equal(ranges([0, 1, 2, 6]), '1-3,7');
  assert.equal(ranges([4, 3]), '5,4');
  assert.equal(ranges([]), '');
});

test('page numbers are understood the way people write them', () => {
  assert.deepEqual(parsePages('1-3, 8', 10), [0, 1, 2, 7]);
  assert.deepEqual(parsePages('2 – 4', 10), [1, 2, 3]);
  assert.deepEqual(parsePages('9-', 10), [8, 9]);
  assert.deepEqual(parsePages('-2', 10), [0, 1]);
  assert.deepEqual(parsePages('3-1', 10), [2, 1, 0]);
  assert.deepEqual(parsePages('2 5;2', 10), [1, 4]);
  for (const wrong of ['', 'all', '0', '11', '1-20', '-', '1.5']) assert.equal(parsePages(wrong, 10), null, wrong);
});

// A small PDF whose pages can be told apart by their width.
async function sample(widths, bookmarks) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = widths.map((w) => {
    const page = doc.addPage([w, 400]);
    page.drawText(`width ${w}`, { x: 20, y: 200, size: 20, font });
    return page;
  });
  if (bookmarks) {
    const refs = pages.map(() => doc.context.nextRef());
    const top = doc.context.nextRef();
    pages.forEach((page, i) => doc.context.assign(refs[i], doc.context.obj({
      Title: PDFString.of(`Chapter ${i + 1}`), Parent: top, Dest: [page.ref, 'Fit'],
      ...(i && { Prev: refs[i - 1] }), ...(refs[i + 1] && { Next: refs[i + 1] }),
    })));
    doc.context.assign(top, doc.context.obj({ Type: 'Outlines', First: refs[0], Last: refs.at(-1), Count: refs.length }));
    doc.catalog.set(PDFName.of('Outlines'), top);
  }
  return doc.save({ useObjectStreams: false });
}

async function join(inputs, job) {
  const qpdf = await createQpdf({ noInitialRun: true });
  qpdf.FS.mkdir('/in');
  inputs.forEach((bytes, i) => qpdf.FS.writeFile(`/in/${i}.pdf`, bytes));
  return write(qpdf, { sources: inputs.map(() => ({})), ...job });
}

test('pages of several files come out in the new order, turned where asked', async () => {
  const bytes = await join([await sample([101, 102, 103]), await sample([201, 202])], {
    pages: [{ source: 1, index: 1, turn: 0 }, { source: 0, index: 2, turn: 90 }, { source: 0, index: 0, turn: 0 }, { source: 1, index: 0, turn: 180 }],
    main: 0,
  });
  const pages = (await PDFDocument.load(bytes)).getPages();
  assert.deepEqual(pages.map((p) => p.getWidth()), [202, 103, 101, 201]);
  assert.deepEqual(pages.map((p) => p.getRotation()), [0, 90, 0, 180].map(degrees));
});

test('photos alone make a PDF as well', async () => {
  const bytes = await join([await sample([101]), await sample([201])], { pages: [{ source: 1, index: 0, turn: 0 }, { source: 0, index: 0, turn: 0 }], main: -1 });
  assert.deepEqual((await PDFDocument.load(bytes)).getPages().map((p) => p.getWidth()), [201, 101]);
});

test('bookmarks of deleted pages go, the others stay in order', async () => {
  const source = await sample([101, 102, 103, 104], true);
  const page = (index) => ({ source: 0, index, turn: 0 });
  const titles = async (pages) => {
    const doc = await PDFDocument.load(await join([source], { pages, main: 0 }));
    const top = doc.catalog.lookup(PDFName.of('Outlines'));
    const out = [];
    for (let o = top?.lookup(PDFName.of('First')); o; o = o.lookup(PDFName.of('Next'))) out.push(o.lookup(PDFName.of('Title')).decodeText());
    return { out, count: top?.lookup(PDFName.of('Count')).asNumber(), text: Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1') };
  };
  const some = await titles([page(3), page(0)]);
  assert.deepEqual(some.out, ['Chapter 1', 'Chapter 4']);
  assert.equal(some.count, 2);
  assert.ok(!/Chapter ?2/.test(some.text), 'the title of a deleted page is gone from the file');
  assert.equal((await titles([0, 1, 2, 3].map(page))).out.length, 4);
});

test('hundreds of files and thousands of pages are no problem', async () => {
  const photo = await sample([300]);
  const inputs = [await sample(Array.from({ length: 1500 }, (_, i) => 100 + (i % 50)), true), ...Array.from({ length: 700 }, () => photo)];
  const pages = [...Array.from({ length: 750 }, (_, i) => ({ source: 0, index: 1499 - i * 2, turn: 90 * (i % 4) })), ...Array.from({ length: 700 }, (_, i) => ({ source: i + 1, index: 0, turn: 0 }))];
  const doc = await PDFDocument.load(await join(inputs, { pages, main: 0 }));
  assert.equal(doc.getPageCount(), 1450);
  assert.equal(doc.catalog.lookup(PDFName.of('Outlines')).lookup(PDFName.of('Count')).asNumber(), 750);
});
