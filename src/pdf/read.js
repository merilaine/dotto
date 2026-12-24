// Reads what is on a page: pieces of text with their look, straight lines, and
// the places of pictures and drawings.

const times = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const put = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const boxOf = (points) => ({ x0: Math.min(...points.map((p) => p[0])), y0: Math.min(...points.map((p) => p[1])), x1: Math.max(...points.map((p) => p[0])), y1: Math.max(...points.map((p) => p[1])) });

// Walks through the drawing commands of the page.
function follow({ fnArray, argsArray }, OPS, start) {
  let state = { m: start, fill: '#000000' };
  const stack = [];
  let [line, leading] = [null, 0];
  const out = { inks: [], across: [], down: [], shapes: [], images: [] };
  const unit = [[0, 0], [1, 0], [0, 1], [1, 1]];
  const segment = (a, b) => {
    const [dx, dy] = [Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
    if (dy < 1 && dx > 4) out.across.push({ y: (a[1] + b[1]) / 2, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]) });
    else if (dx < 1 && dy > 4) out.down.push({ x: (a[0] + b[0]) / 2, y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) });
    else if (dx > 1 || dy > 1) return false;
    return true;
  };
  const path = (paint, data) => {
    if (!data || paint === OPS.endPath || paint === OPS.clip || paint === OPS.eoClip) return;
    const stroke = [OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint);
    const parts = [];
    let curved = false;
    for (let i = 0; i < data.length; ) {
      const op = data[i++];
      if (op === 0) parts.push([put(state.m, data[i++], data[i++])]);
      else if (op === 1) parts.at(-1)?.push(put(state.m, data[i++], data[i++]));
      else if (op === 2 || op === 3) {
        i += op === 2 ? 4 : 2;
        parts.at(-1)?.push(put(state.m, data[i++], data[i++]));
        curved = true;
      } else if (op === 4 && parts.length) parts.at(-1).push(parts.at(-1)[0]);
      else if (op !== 4) return;
    }
    for (const points of parts) {
      if (points.length < 2) continue;
      const b = boxOf(points);
      const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
      if (!curved && Math.min(w, h) < 3 && Math.max(w, h) > 4) {
        // A thin box is a line as well.
        if (w > h) out.across.push({ y: (b.y0 + b.y1) / 2, x0: b.x0, x1: b.x1 });
        else out.down.push({ x: (b.x0 + b.x1) / 2, y0: b.y0, y1: b.y1 });
        continue;
      }
      const straight = stroke && !curved && points.slice(1).map((p, i) => segment(points[i], p)).every(Boolean);
      const filled = paint !== OPS.stroke && paint !== OPS.closeStroke;
      if ((!straight || filled) && w + h > 3) out.shapes.push({ ...b, plain: !curved && points.length <= 5, white: state.fill === '#ffffff' });
    }
  };
  fnArray.forEach((fn, i) => {
    const args = argsArray[i] ?? [];
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin || fn === OPS.beginGroup || fn === OPS.beginAnnotation) {
      stack.push(state);
      state = { ...state };
      if (fn === OPS.paintFormXObjectBegin && args[0]) state.m = times(state.m, args[0]);
    } else if ([OPS.restore, OPS.paintFormXObjectEnd, OPS.endGroup, OPS.endAnnotation].includes(fn)) state = stack.pop() ?? state;
    else if (fn === OPS.transform) state.m = times(state.m, args.length === 1 ? args[0] : args);
    else if (fn === OPS.setFillRGBColor) state.fill = args[0];
    else if (fn === OPS.beginText) line = [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.setTextMatrix) line = [...(args.length === 1 ? args[0] : args)];
    else if (fn === OPS.setLeading) leading = -args[0];
    else if (fn === OPS.moveText || fn === OPS.setLeadingMoveText) {
      line = times(line ?? [1, 0, 0, 1, 0, 0], [1, 0, 0, 1, args[0], args[1]]);
      if (fn === OPS.setLeadingMoveText) leading = -args[1];
    } else if (fn === OPS.nextLine) line = times(line ?? [1, 0, 0, 1, 0, 0], [1, 0, 0, 1, 0, -Math.abs(leading)]);
    else if (fn === OPS.showText && line) {
      const [x, y] = put(times(state.m, line), 0, 0);
      out.inks.push({ x, y, colour: state.fill });
    } else if (fn === OPS.constructPath) path(args[0], args[1]?.[0]);
    else if ([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].includes(fn)) out.images.push(boxOf(unit.map(([x, y]) => put(state.m, x, y))));
  });
  return out;
}

const area = (b) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);

// Shapes close to each other are one drawing, such as a chart or a logo.
function drawings(shapes, page) {
  const groups = [];
  for (const s of shapes) {
    if (area(s) > page.width * page.height * 0.5) continue;
    const joined = { ...s, n: s.white ? 0 : 1, rich: s.plain ? 0 : 1 };
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i];
      if (g.x0 > joined.x1 + 14 || joined.x0 > g.x1 + 14 || g.y0 > joined.y1 + 14 || joined.y0 > g.y1 + 14) continue;
      Object.assign(joined, { x0: Math.min(g.x0, joined.x0), y0: Math.min(g.y0, joined.y0), x1: Math.max(g.x1, joined.x1), y1: Math.max(g.y1, joined.y1), n: g.n + joined.n, rich: g.rich + joined.rich });
      groups.splice(i, 1);
    }
    groups.push(joined);
  }
  return groups.filter((g) => (g.n >= 5 || g.rich >= 3) && g.x1 - g.x0 > 24 && g.y1 - g.y0 > 24 && g.x1 - g.x0 < page.width * 0.95);
}

const KNOWN = [[/arial|helvetica|liberationsans|nimbussans/i, 'Arial'], [/timesnew|^times|liberationserif|nimbusroman/i, 'Times New Roman'], [/courier|liberationmono/i, 'Courier New'], [/calibri|carlito/i, 'Calibri'], [/cambria|caladea/i, 'Cambria'], [/verdana/i, 'Verdana'], [/tahoma/i, 'Tahoma'], [/georgia/i, 'Georgia'], [/trebuchet/i, 'Trebuchet MS'], [/segoe/i, 'Segoe UI'], [/garamond/i, 'Garamond'], [/consolas/i, 'Consolas']];
const GENERIC = { serif: 'Times New Roman', monospace: 'Courier New' };

export async function readPage(page, OPS) {
  const viewport = page.getViewport({ scale: 1 });
  const { width, height } = viewport;
  const list = await page.getOperatorList();
  const [content, notes] = await Promise.all([page.getTextContent(), page.getAnnotations()]);
  const seen = follow(list, OPS, viewport.transform);
  const links = notes.filter((n) => n.subtype === 'Link' && /^(https?|mailto):/i.test(n.url ?? '')).map((n) => ({ url: n.url, ...boxOf([put(viewport.transform, n.rect[0], n.rect[1]), put(viewport.transform, n.rect[2], n.rect[3])]) }));

  const looks = {};
  const look = (id) => (looks[id] ??= (() => {
    let font = null;
    try {
      font = page.commonObjs.get(id);
    } catch {
      // Not loaded, so only its kind is known.
    }
    const name = (font?.name ?? '').replace(/^[A-Z]{6}\+/, '');
    return {
      font: KNOWN.find(([test]) => test.test(name))?.[1] ?? GENERIC[content.styles[id]?.fontFamily] ?? 'Arial',
      bold: Boolean(font?.bold || font?.black) || /bold|black|heavy|semibold|demi/i.test(name),
      italic: Boolean(font?.italic) || /ital|obli/i.test(name),
    };
  })());

  const items = [];
  for (const t of content.items) {
    if (!t.str?.trim()) continue;
    const m = times(viewport.transform, t.transform);
    const size = Math.hypot(m[2], m[3]);
    if (Math.abs(m[1]) > Math.abs(m[0]) * 0.1 || !size) continue; // sideways
    const item = { text: t.str.replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, ''), x: m[4], y: m[5], w: t.width, size: Math.round(size * 2) / 2, rtl: t.dir === 'rtl', ...look(t.fontName) };
    const ink = seen.inks.filter((i) => Math.abs(i.y - item.y) < 1 && i.x <= item.x + 1).sort((a, b) => b.x - a.x)[0];
    item.colour = ink?.colour ?? '#000000';
    const middle = [item.x + item.w / 2, item.y - size * 0.3];
    item.link = links.find((l) => middle[0] > l.x0 - 1 && middle[0] < l.x1 + 1 && middle[1] > l.y0 - 1 && middle[1] < l.y1 + 1)?.url;
    items.push(item);
  }

  // What someone filled in on a form
  for (const n of notes.filter((a) => a.subtype === 'Widget' && !a.hidden)) {
    const b = boxOf([put(viewport.transform, n.rect[0], n.rect[1]), put(viewport.transform, n.rect[2], n.rect[3])]);
    const value = n.checkBox || n.radioButton ? (n.fieldValue && n.fieldValue !== 'Off' ? '☒' : '☐') : [n.fieldValue ?? ''].flat().join(', ');
    const size = Math.min(12, Math.max(7, Math.round((b.y1 - b.y0) * 0.55)));
    if (n.pushButton || !String(value).trim()) continue;
    String(value).split(/\r?\n/).forEach((text, i) => items.push({ text, x: b.x0 + 2, y: Math.min(b.y1, b.y0 + (b.y1 - b.y0) / 2 + size * 0.35) + i * size * 1.2, w: Math.min(b.x1 - b.x0 - 4, text.length * size * 0.5), size, colour: '#000000', font: 'Arial', bold: false, italic: false, rtl: false }));
  }

  const letters = items.reduce((n, i) => n + i.text.length, 0);
  const pageBox = { x0: 0, y0: 0, x1: width, y1: height };
  const clip = (b) => ({ ...b, x0: Math.max(0, b.x0), y0: Math.max(0, b.y0), x1: Math.min(width, b.x1), y1: Math.min(height, b.y1) });
  const images = seen.images.map(clip).filter((b) => b.x1 - b.x0 > 12 && b.y1 - b.y0 > 12);
  const covered = images.reduce((n, b) => n + area(b), 0) / (width * height);
  // A scan is one large picture. If there is text over it, the text is used.
  if (letters < 40 && covered > 0.55) return { width, height, items: [], across: [], down: [], pictures: [{ ...pageBox, photo: true }] };
  const pictures = [];
  for (const b of images) {
    if (area(b) > width * height * 0.6 && letters >= 40) continue;
    if (pictures.some((p) => b.x0 >= p.x0 - 2 && b.x1 <= p.x1 + 2 && b.y0 >= p.y0 - 2 && b.y1 <= p.y1 + 2)) continue;
    pictures.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, photo: true });
  }
  for (const d of drawings(seen.shapes, { width, height }).map(clip)) {
    const words = items.filter((i) => i.x + i.w / 2 > d.x0 && i.x + i.w / 2 < d.x1 && i.y > d.y0 && i.y < d.y1 + 2).reduce((n, i) => n + i.text.length, 0);
    // Coloured boxes behind ordinary text are not a drawing.
    if (words > 120 || words > letters * 0.4) continue;
    pictures.push({ x0: d.x0 - 2, y0: d.y0 - 2, x1: d.x1 + 2, y1: d.y1 + 2, words: true });
  }
  return { width, height, items, across: seen.across, down: seen.down, pictures };
}
