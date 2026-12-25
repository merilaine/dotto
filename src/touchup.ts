// The window for touching up a cut out picture by hand.
import { apply, brush, type Line } from './image/touch.ts';
import type { Change } from './types.ts';

type Tool = Change['kind'];
const TOOLS: [id: Tool, name: string, help: string][] = [
  ['colour', 'Remove a colour', 'Click a colour in the picture. It goes away everywhere.'],
  ['erase', 'Erase', 'Draw over what should go.'],
  ['back', 'Bring back', 'Draw over the pale parts that should stay.'],
];

const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;

const read = async (blob: Blob) => {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
};

// Shows the window. Gives the list of changes, or null when cancelled.
interface Options {
  name: string;
  before: Blob;
  after: Blob;
  changes: Change[];
}

export async function touchUp({ name, before, after, changes: start }: Options): Promise<Change[] | null> {
  const [original, base] = await Promise.all([read(before), read(after)]);
  const { width: w, height: h } = base;
  const dialog = $<HTMLDialogElement>('touch');
  const canvas = $<HTMLCanvasElement>('touch-canvas');
  const view = $('touch-view');
  const slider = $<HTMLInputElement>('touch-size');
  const ctx = canvas.getContext('2d')!;
  const ghost = await createImageBitmap(original);
  const layer = new OffscreenCanvas(w, h);
  const layerCtx = layer.getContext('2d')!;
  let changes = [...start];
  let tool: Tool = 'colour';
  let zoom = 1;
  let image = base;
  let line: Line | null = null;
  const sizes = { brush: 25, reach: 35 };
  [canvas.width, canvas.height] = [w, h];
  $('touch-name').textContent = name;

  const draw = () => {
    ctx.clearRect(0, 0, w, h);
    if (tool === 'back') {
      ctx.globalAlpha = 0.35;
      ctx.drawImage(ghost, 0, 0);
      ctx.globalAlpha = 1;
    }
    layerCtx.putImageData(image, 0, 0);
    ctx.drawImage(layer, 0, 0);
  };
  const rebuild = () => {
    image = new ImageData(new Uint8ClampedArray(base.data), w, h);
    for (const c of changes) apply(image, original, c);
    draw();
    $('touch-undo').disabled = !changes.length;
  };
  const fit = () => {
    const k = Math.min((view.clientWidth - 4) / w, (view.clientHeight - 4) / h, 3);
    canvas.style.width = `${Math.max(1, Math.floor(w * k * zoom))}px`;
    $('touch-out').disabled = zoom <= 1;
    $('touch-in').disabled = zoom >= 8;
  };
  const setZoom = (next: number) => {
    const [x, y] = [(view.scrollLeft + view.clientWidth / 2) / view.scrollWidth, (view.scrollTop + view.clientHeight / 2) / view.scrollHeight];
    zoom = Math.min(8, Math.max(1, next));
    fit();
    view.scrollLeft = x * view.scrollWidth - view.clientWidth / 2;
    view.scrollTop = y * view.scrollHeight - view.clientHeight / 2;
  };
  const pick = (id: Tool) => {
    tool = id;
    for (const b of $('touch-tools').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.tool === id));
    $('touch-help').textContent = TOOLS.find(([t]) => t === id)![2];
    $('touch-size-label').textContent = id === 'colour' ? 'Similar colours' : 'Brush size';
    slider.value = String(id === 'colour' ? sizes.reach : sizes.brush);
    draw();
  };
  const place = (e: PointerEvent): [number, number] => {
    const box = canvas.getBoundingClientRect();
    return [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.width];
  };
  // Slider 1 to 100: how far from the clicked colour, or how wide the brush.
  const reach = () => 10 + sizes.reach * 1.3;
  const width = () => 0.004 + (sizes.brush / 100) ** 2 * 0.3;

  $('touch-tools').replaceChildren(...TOOLS.map(([id, text]) => {
    const b = document.createElement('button');
    Object.assign(b, { type: 'button', textContent: text, onclick: () => pick(id) });
    b.dataset.tool = id;
    return b;
  }));
  slider.oninput = () => {
    if (tool !== 'colour') {
      sizes.brush = Number(slider.value);
      return;
    }
    sizes.reach = Number(slider.value);
    // Straight after a click it still adjusts that colour.
    const last = changes.at(-1);
    if (last?.kind === 'colour') {
      changes = [...changes.slice(0, -1), { ...last, reach: reach() }];
      rebuild();
    }
  };
  canvas.onpointerdown = (e) => {
    if (e.button || !e.isPrimary) return;
    e.preventDefault();
    const [x, y] = place(e);
    if (tool === 'colour') {
      const i = (Math.min(h - 1, Math.floor(y * w)) * w + Math.min(w - 1, Math.floor(x * w))) * 4;
      if (image.data[i + 3] < 30) return;
      const [r, g, b] = image.data.slice(i, i + 3);
      changes = [...changes, { kind: 'colour', colour: [r, g, b], reach: reach() }];
      rebuild();
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    line = { kind: tool, size: width() / zoom, points: [[x, y]] };
    brush(image, original, line);
    draw();
  };
  canvas.onpointermove = (e) => {
    if (!line || !e.isPrimary) return;
    const from = line.points.length;
    for (const step of e.getCoalescedEvents?.() ?? [e]) line.points.push(place(step));
    if (line.points.length === from) line.points.push(place(e));
    brush(image, original, line, from);
    draw();
  };
  canvas.onpointerup = () => {
    if (!line) return;
    changes = [...changes, line];
    line = null;
    $('touch-undo').disabled = false;
  };
  // Two fingers took over to zoom the page: that was not a line.
  canvas.onpointercancel = () => {
    if (!line) return;
    line = null;
    rebuild();
  };
  $('touch-undo').onclick = () => {
    changes = changes.slice(0, -1);
    rebuild();
  };
  $('touch-in').onclick = () => setZoom(zoom * 1.6);
  $('touch-out').onclick = () => setZoom(zoom / 1.6);

  rebuild();
  pick('colour');
  return new Promise((resolve) => {
    const keys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === 'KeyZ' && changes.length && !line) {
        e.preventDefault();
        $('touch-undo').click();
      }
    };
    dialog.returnValue = '';
    dialog.onclose = () => {
      removeEventListener('resize', fit);
      removeEventListener('keydown', keys);
      ghost.close();
      resolve(dialog.returnValue === 'done' ? changes : null);
    };
    $('touch-cancel').onclick = () => dialog.close('');
    $('touch-done').onclick = () => dialog.close('done');
    addEventListener('resize', fit);
    addEventListener('keydown', keys);
    dialog.showModal();
    fit();
  });
}
