import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanJpeg, explore, filterRows, scaleFor, steps, type Objects, type Picture } from '../src/pdf/pictures.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const image = (more = {}) => ({ stream: { dict: { '/Subtype': '/Image', '/Width': 3000, '/Height': 2000, '/ColorSpace': '/DeviceRGB', '/BitsPerComponent': 8, '/Filter': '/DCTDecode', ...more } } });

// A file with one page. The page gets the pictures of its parent.
const file = (images: Objects, names: Record<string, string>, page = {}): Objects => ({
  trailer: { value: { '/Root': '1 0 R' } },
  'obj:1 0 R': { value: { '/Type': '/Catalog', '/Pages': '2 0 R' } },
  'obj:2 0 R': { value: { '/Kids': ['3 0 R'], '/MediaBox': [0, 0, 600, 800], '/Resources': { '/XObject': names } } },
  'obj:3 0 R': { value: { '/Type': '/Page', '/Contents': '4 0 R', ...page } },
  'obj:4 0 R': { stream: { dict: {} } },
  ...images,
});
const find = (objects: Objects, content: string, forms: Record<string, string> = {}) =>
  explore(objects).pictures(new Map([['4 0 R', enc(content)], ...Object.entries(forms).map(([k, v]) => [k, enc(v)] as const)]));

test('only commands that move or draw pictures are read', () => {
  const tricky = 'q 2 0 0 2 10 20 cm % note Q\n(text \\) with Do (and) more) Tj <48 65> Tj /A#20b Do [(x) 3 (Q)] TJ BI /W 2 /H 1 ID \x01 Q EIx \x02 EI Q';
  assert.deepEqual(steps(enc(tricky)), [['save'], ['move', [2, 0, 0, 2, 10, 20]], ['draw', '/A b'], ['back']]);
});

test('the size on the paper counts every way a picture is drawn', () => {
  const [p] = find(file({ 'obj:5 0 R': image() }, { '/P': '5 0 R' }), 'q 72 0 0 48 0 0 cm /P Do Q q 0 144 -96 0 9 9 cm /P Do Q');
  assert.deepEqual([p.wide, p.tall], [144, 96]);
  assert.equal(scaleFor(p, 150), 0.1); // 3000 dots on 2 inches, 300 are enough
  assert.equal(scaleFor(p, 2000), 1);
});

test('pictures inside of forms and larger units', () => {
  const objects = file(
    { 'obj:5 0 R': image(), 'obj:6 0 R': { stream: { dict: { '/Subtype': '/Form', '/Matrix': [2, 0, 0, 2, 0, 0], '/Resources': { '/XObject': { '/In': '5 0 R' } } } } } },
    { '/F': '6 0 R' }, { '/UserUnit': 3 });
  assert.deepEqual(explore(objects).needed, ['4 0 R', '6 0 R']);
  const [p] = find(objects, 'q 0.5 0 0 0.5 0 0 cm /F Do Q', { '6 0 R': '100 0 0 50 0 0 cm /In Do' });
  assert.deepEqual([p.wide, p.tall], [300, 150]);
});

test('a mask is as large as its picture, and an unknown one as large as the page', () => {
  const found = find(file({
    'obj:5 0 R': image({ '/SMask': '6 0 R' }),
    'obj:6 0 R': image({ '/ColorSpace': '/DeviceGray', '/Filter': '/FlateDecode' }),
    'obj:7 0 R': image(),
  }, { '/P': '5 0 R' }), '90 0 0 60 0 0 cm /P Do');
  const about = (p: Picture) => [p.id, p.wide, p.tall, p.parts, p.jpeg, p.mask];
  assert.deepEqual(found.map(about), [['5 0 R', 90, 60, 3, true, false], ['6 0 R', 90, 60, 1, false, true], ['7 0 R', 800, 800, 3, true, false]]);
});

test('unusual pictures are left alone', () => {
  const kinds = [{ '/ColorSpace': '/DeviceCMYK' }, { '/ColorSpace': ['/Indexed', '/DeviceRGB', 3, 'b:00'] }, { '/BitsPerComponent': 1 }, { '/ImageMask': true }, { '/Decode': [1, 0, 1, 0, 1, 0] }, { '/Mask': [0, 9] }, { '/Filter': '/JPXDecode' }, { '/Filter': '/CCITTFaxDecode' }];
  const images = Object.fromEntries(kinds.map((k, i) => [`obj:${i + 5} 0 R`, image(k)]));
  assert.deepEqual(find(file(images, {}), ''), []);
  const profile = { 'obj:5 0 R': image({ '/ColorSpace': ['/ICCBased', '6 0 R'] }), 'obj:6 0 R': { stream: { dict: { '/N': 3 } } } };
  assert.equal(find(file(profile, {}), '').length, 1);
});

test('signed files are noticed', () => {
  assert.equal(explore(file({}, {})).signed, false);
  assert.equal(explore(file({ 'obj:9 0 R': { value: { '/Type': '/Sig' } } }, {})).signed, true);
});

test('notes in a JPEG that turn it are left out', () => {
  const part = (kind: number, ...data: number[]) => [0xff, kind, 0, data.length + 2, ...data];
  const size = part(0xc0, 8, 0, 20, 0, 30, 3);
  const rest = [0xff, 0xda, 0, 2, 7, 7, 0xff, 0xd9];
  const jpeg = cleanJpeg(new Uint8Array([0xff, 0xd8, ...part(0xe1, 1, 2, 3), ...part(0xee, 5), ...size, ...rest]));
  assert.deepEqual([jpeg?.width, jpeg?.height, jpeg?.parts], [30, 20, 3]);
  assert.deepEqual([...jpeg!.bytes], [0xff, 0xd8, ...part(0xee, 5), ...size, ...rest]);
  assert.equal(cleanJpeg(new Uint8Array([1, 2, 3])), null);
});

test('packed lines can be unpacked again', () => {
  const [width, height, parts] = [13, 9, 3];
  const data = Uint8Array.from({ length: width * height * parts }, (_, i) => (i * i * 7 + (i % 5) * 40) & 255);
  const packed = filterRows(data, width, parts);
  assert.equal(packed.length, height * (width * parts + 1));
  const out = new Uint8Array(data.length);
  const row = width * parts;
  for (let y = 0; y < height; y++) for (let x = 0; x < row; x++) {
    const a = x >= parts ? out[y * row + x - parts] : 0;
    const b = y ? out[(y - 1) * row + x] : 0;
    const c = x >= parts && y ? out[(y - 1) * row + x - parts] : 0;
    const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
    const add = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][packed[y * (row + 1)]];
    out[y * row + x] = packed[y * (row + 1) + 1 + x] + add;
  }
  assert.deepEqual(out, data);
});
