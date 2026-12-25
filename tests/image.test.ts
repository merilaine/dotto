import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePng8 } from '../src/image/png8.ts';
import { decodeHdr, decodePpm, decodeQoi, decodeTga, encodePpm, encodeQoi, encodeTga } from '../src/image/simple.ts';
import { sniff } from '../src/detect.ts';
import { FORMATS, readable, targetsFor } from '../src/formats.ts';

// Flat areas, gradients, noise and transparency together reach every QOI operation.
const width = 67;
const height = 41;
const data = new Uint8ClampedArray(width * height * 4);
let seed = 1;
const random = () => (seed = (seed * 16807) % 2147483647) % 256;
for (let i = 0; i < width * height; i++) {
  const part = Math.floor(i / 500);
  const px = part === 0 ? [9, 9, 9, 255] : part === 1 ? [i, i * 2, i * 3, 255] : part === 2 ? [random(), random(), random(), 255] : [random() % 4, 0, 0, random()];
  data.set(px.map((n) => n & 255), i * 4);
}
const image = { width, height, data };

test('QOI and TGA keep every pixel', () => {
  assert.deepEqual(decodeQoi(encodeQoi(image)), image);
  assert.deepEqual(decodeTga(encodeTga(image)), image);
});

test('PPM keeps colours', () => {
  const solid = { width, height, data: data.map((n, i) => (i % 4 === 3 ? 255 : n)) };
  assert.deepEqual(decodePpm(encodePpm(solid)), solid);
});

test('cut-off files are reported', () => {
  assert.throws(() => decodeTga(encodeTga(image).slice(0, 500)), /damaged/);
  assert.throws(() => decodePpm(encodePpm(image).slice(0, 500)), /damaged/);
  assert.throws(() => decodeQoi(encodeQoi(image).slice(0, 500)), /damaged/);
});

test('file type is read from the content', () => {
  assert.equal(sniff(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(sniff(new TextEncoder().encode('\0\0\0\x18ftypheic')), 'heic');
  assert.equal(sniff(new TextEncoder().encode('name,price')), null);
});

test('every format has somewhere to go', () => {
  for (const id of readable) {
    const { all, best } = targetsFor(id);
    assert.ok(best.length >= 2 && !best.includes(id) && best.every((t) => all.includes(t)) && all.every((t) => FORMATS[t].write), id);
  }
});

test('black and white and grey pictures', () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  assert.deepEqual([...decodePpm(enc('P1\n# hi\n2 1\n1 0\n')).data], [0, 0, 0, 255, 255, 255, 255, 255]);
  assert.deepEqual([...decodePpm(Uint8Array.from([...enc('P4\n2 1\n'), 0b10000000])).data], [0, 0, 0, 255, 255, 255, 255, 255]);
  assert.deepEqual([...decodePpm(Uint8Array.from([...enc('P5 1 1 255\n'), 7])).data], [7, 7, 7, 255]);
});

test('HDR white is white', () => {
  const file = Uint8Array.from([...new TextEncoder().encode('#?RADIANCE\n\n-Y 1 +X 1\n'), 128, 128, 128, 129]);
  assert.ok(decodeHdr(file).data[0] > 230);
});

test('PNG with a palette starts like a PNG and keeps its size', () => {
  const png = encodePng8(image, 256);
  assert.equal(sniff(png), 'png');
  assert.equal(new DataView(png.buffer).getUint32(16), width);
});
