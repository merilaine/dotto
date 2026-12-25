// Changes to a cut out picture. Used twice: for the quick view while touching
// up, and by the worker for the full picture. Places and brush sizes are
// therefore parts of the width, not pixels.

import type { Change, Rgb } from '../types.ts';
import type { Picture } from './simple.ts';

const distance = (d: Uint8ClampedArray, i: number, [r, g, b]: Rgb) => Math.hypot(d[i] - r, d[i + 1] - g, d[i + 2] - b);

// Marks everything within r pixels of a mark.
function widen(marks: Uint8Array, w: number, h: number, r: number) {
  for (const [length, lines, step, jump] of [[w, h, 1, w], [h, w, w, 1]]) {
    for (let l = 0; l < lines; l++) {
      const o = l * jump;
      for (const [from, to, by] of [[0, length, 1], [length - 1, -1, -1]]) {
        let left = 0;
        for (let i = from; i !== to; i += by) {
          const p = o + i * step;
          if (marks[p] === 1) left = r;
          else if (left > 0) {
            left--;
            marks[p] ||= 2;
          }
        }
      }
      for (let i = 0; i < length; i++) if (marks[o + i * step]) marks[o + i * step] = 1;
    }
  }
}

// Takes a colour out of the picture. Pixels on an edge are a mix of the colour
// and what is next to it, so they become partly see-through and lose the colour.
export function removeColour(image: Picture, colour: Rgb, reach: number) {
  const { width: w, height: h, data } = image;
  const n = w * h;
  const far = new Float32Array(n);
  for (let p = 0; p < n; p++) if (data[p * 4 + 3] > 8) far[p] = distance(data, p * 4, colour);
  const inner = reach * 0.6;
  const r = Math.min(4, Math.max(2, Math.round(Math.max(w, h) / 900)));
  const old = new Uint8ClampedArray(data);
  const near = new Uint8Array(n);
  for (let p = 0; p < n; p++) near[p] = data[p * 4 + 3] > 8 && far[p] <= reach ? 1 : 0;
  widen(near, w, h, r * 3 + 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = p * 4;
      if (!data[i + 3]) continue;
      const d = far[p];
      if (d <= inner) {
        data[i + 3] = 0;
        continue;
      }
      if (d > 300 || !near[p]) continue;
      // The colour next to it that differs most is what the edge blends into.
      let best = p;
      let nearColour = false;
      for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) {
        for (let q = yy * w + Math.max(0, x - r), end = yy * w + Math.min(w - 1, x + r); q <= end; q++) {
          if (far[q] > far[best]) best = q;
          if (far[q] <= reach && old[q * 4 + 3] > 8) nearColour = true;
        }
      }
      const top = far[best];
      if (!nearColour) {
        // Small holes in letters never reach the full colour. They count when
        // the pixel is exactly between the colour and what is next to it.
        if (top < 110 || d > top * 0.8) continue;
        const part = d / top;
        let off = 0;
        for (let c = 0; c < 3; c++) off += (old[i + c] - colour[c] - part * (old[best * 4 + c] - colour[c])) ** 2;
        if (off > 500) continue;
      }
      const a = top <= reach ? 0 : Math.min(1, (d - inner) / Math.max(1, top * 0.94 - inner));
      if (a >= 1) continue;
      data[i + 3] = old[i + 3] * a;
      for (let c = 0; c < 3 && a; c++) data[i + c] = old[best * 4 + c];
    }
  }
}

// Erases, or brings back from the original, along a line.
export type Line = Extract<Change, { points: unknown }>;
export function brush(image: Picture, original: Picture, { kind, size, points }: Line, first = 0) {
  const { width: w, height: h, data } = image;
  const r = Math.max(0.5, (size * w) / 2);
  for (let k = Math.max(0, first - 1); k < points.length; k++) {
    const [bx, by] = points[k].map((v) => v * w);
    const [ax, ay] = k ? points[k - 1].map((v) => v * w) : [bx, by];
    const [dx, dy] = [bx - ax, by - ay];
    const length = dx * dx + dy * dy || 1;
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - r)); y <= Math.min(h - 1, Math.ceil(Math.max(ay, by) + r)); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - r)); x <= Math.min(w - 1, Math.ceil(Math.max(ax, bx) + r)); x++) {
        const t = Math.min(1, Math.max(0, ((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / length));
        const cover = Math.min(1, r + 0.5 - Math.hypot(x + 0.5 - ax - t * dx, y + 0.5 - ay - t * dy));
        if (cover <= 0) continue;
        const i = (y * w + x) * 4;
        if (kind === 'erase') data[i + 3] = Math.min(data[i + 3], 255 * (1 - cover));
        else {
          const a = original.data[i + 3] * cover;
          if (a < data[i + 3] && cover < 1) continue;
          for (let c = 0; c < 3; c++) data[i + c] = original.data[i + c];
          data[i + 3] = Math.max(a, data[i + 3]);
        }
      }
    }
  }
}

export function apply(image: Picture, original: Picture, change: Change) {
  if (change.kind === 'colour') removeColour(image, change.colour, change.reach);
  else brush(image, original, change);
}

// The usual colour of a set of pixels, and how many of them are close to it.
export function usualColour(data: Uint8ClampedArray, pixels: number[]): { colour: Rgb; even: number } {
  const middle = (c: number) => {
    const count = new Uint32Array(256);
    for (const p of pixels) count[data[p * 4 + c]]++;
    let sum = 0;
    let v = 0;
    while (v < 255 && (sum += count[v]) < pixels.length / 2) v++;
    return v;
  };
  const colour: Rgb = [middle(0), middle(1), middle(2)];
  let near = 0;
  for (const p of pixels) if (distance(data, p * 4, colour) < 45) near++;
  return { colour, even: pixels.length ? near / pixels.length : 0 };
}

const REACH = 55;

// For logos and text: also takes out the paper, card or sign they are printed on.
// Works from the outside in: as long as what is left has an even colour all
// along its outline and holds something else, that colour goes too.
export function keepDrawing(image: Picture): boolean {
  const { width: w, height: h, data } = image;
  const n = w * h;
  let removed = false;
  for (let round = 0; round < 3; round++) {
    let [left, top, right, bottom, area] = [w, h, -1, -1, 0];
    for (let p = 0; p < n; p++) {
      if (data[p * 4 + 3] < 128) continue;
      const x = p % w;
      const y = (p / w) | 0;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
      area++;
    }
    if (!area) return removed;
    const whole = area > n * 0.98;
    if (!whole && area < (right - left + 1) * (bottom - top + 1) * 0.7) return removed;
    // Distance to the outside, only as far as needed.
    const rim = Math.max(2, Math.round(Math.min(right - left, bottom - top) * 0.03));
    const deep = new Uint16Array(n);
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : deep[y * w + x]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] >= 128) deep[y * w + x] = Math.min(at(x - 1, y), at(x, y - 1), at(x - 1, y - 1), at(x + 1, y - 1)) + 1;
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) if (deep[y * w + x]) deep[y * w + x] = Math.min(deep[y * w + x], Math.min(at(x + 1, y), at(x, y + 1), at(x + 1, y + 1), at(x - 1, y + 1)) + 1);
    const band: number[] = [];
    let inside = 0;
    for (let p = 0; p < n; p++) {
      if (deep[p] > rim) inside++;
      if (deep[p] > rim && deep[p] <= rim * 2) band.push(p);
    }
    const { colour, even } = usualColour(data, band);
    // Once the ground is gone, only pale paper goes: a coloured shape is often
    // part of the logo.
    const pale = Math.min(...colour) > 180 && Math.max(...colour) - Math.min(...colour) < 30;
    if (!whole && !pale) return removed;
    if (even < 0.8 || inside < area * 0.4) return removed;
    let other = 0;
    let same = 0;
    for (let p = 0; p < n; p++) if (deep[p] > rim) distance(data, p * 4, colour) > REACH * 1.6 ? other++ : same++;
    // A plain shape: that is the drawing itself.
    if (other < inside * 0.004 || same < inside * 0.25) return removed;
    for (let p = 0; p < n; p++) if (deep[p] && deep[p] <= rim) data[p * 4 + 3] = 0;
    removeColour(image, colour, REACH);
    removed = true;
  }
  return removed;
}
