import test from 'node:test';
import assert from 'node:assert/strict';
import { brush, keepDrawing, removeColour } from '../src/image/touch.ts';
import type { Picture } from '../src/image/simple.ts';
import { SETTINGS, changed, normal } from '../src/settings.ts';
import type { ToolName } from '../src/types.ts';

const picture = (width: number, height: number, paint: (x: number, y: number) => number[]): Picture => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...paint(x, y), 255], (y * width + x) * 4);
  return { width, height, data };
};
const at = (image: Picture, x: number, y: number) => [...image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];
const inside = (x: number, y: number, a: number, b: number, c: number, d: number) => x >= a && y >= b && x < c && y < d;

test('a logo is freed from its card and from what is around it', () => {
  const image = picture(200, 120, (x, y) => (inside(x, y, 80, 45, 120, 75) ? [70, 135, 195] : inside(x, y, 30, 20, 170, 100) ? [228, 228, 226] : [30, 30, 30]));
  assert.equal(keepDrawing(image), true);
  assert.equal(at(image, 5, 5)[3], 0);
  assert.equal(at(image, 40, 50)[3], 0);
  assert.equal(at(image, 30, 60)[3], 0, 'no rim of the card is left');
  assert.deepEqual(at(image, 100, 60), [70, 135, 195, 255]);
});

test('the parts of a logo itself stay', () => {
  const two = picture(200, 120, (x, y) => (inside(x, y, 30, 30, 90, 90) ? [250, 190, 40] : inside(x, y, 110, 50, 180, 70) ? [255, 255, 255] : [18, 20, 28]));
  assert.equal(keepDrawing(two), true);
  assert.deepEqual(at(two, 60, 60), [250, 190, 40, 255]);
  assert.deepEqual(at(two, 150, 60), [255, 255, 255, 255]);
  const badge = picture(200, 120, (x, y) => (inside(x, y, 80, 50, 120, 70) ? [255, 255, 255] : inside(x, y, 40, 20, 160, 100) ? [20, 90, 200] : [255, 255, 255]));
  assert.equal(keepDrawing(badge), true);
  assert.deepEqual(at(badge, 60, 60), [20, 90, 200, 255]);
});

test('a picture without a plain ground is left alone', () => {
  const image = picture(100, 100, (x, y) => [x * 2, y * 2, (x * y) % 255]);
  const before = [...image.data];
  assert.equal(keepDrawing(image), false);
  assert.deepEqual([...image.data], before);
});

test('an edge loses the removed colour', () => {
  const image = picture(20, 20, (x) => (x < 10 ? [255, 255, 255] : x === 10 ? [128, 128, 128] : [0, 0, 0]));
  removeColour(image, [255, 255, 255], 50);
  assert.equal(at(image, 2, 5)[3], 0);
  const edge = at(image, 10, 5);
  assert.ok(edge[3] > 60 && edge[3] < 180);
  assert.equal(edge[0], 0);
  assert.equal(at(image, 15, 5)[3], 255);
});

test('what is erased can be brought back', () => {
  const original = picture(100, 50, () => [10, 20, 30]);
  const image = { ...original, data: new Uint8ClampedArray(original.data) };
  const line: { size: number; points: [number, number][] } = { size: 0.2, points: [[0.3, 0.25], [0.6, 0.25]] };
  brush(image, original, { ...line, kind: 'erase' });
  assert.equal(at(image, 45, 25)[3], 0);
  assert.equal(at(image, 45, 45)[3], 255);
  brush(image, original, { ...line, kind: 'back' });
  assert.deepEqual(at(image, 45, 25), [10, 20, 30, 255]);
});

test('normal settings count as unchanged and are allowed values', () => {
  for (const tool of Object.keys(SETTINGS) as ToolName[]) {
    assert.equal(changed(tool, normal(tool)), 0);
    for (const f of SETTINGS[tool]) if (f.kind === 'choice') assert.ok(f.options.some(([id]) => id === f.off), f.id);
  }
});
