import '@fontsource-variable/inter-tight';
import '@fontsource-variable/roboto-mono';
import { FAMILIES, FORMATS, SIZES, canSqueeze, isAnimation, noteFor, plannedFamily, readable, targetsFor, why } from './formats.js';
import { detect } from './detect.js';
import { convert, zip } from './convert.js';

const $ = (s) => document.querySelector(s);

// h('button', { class: 'x', onclick }, 'text', child): text is always escaped.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

function icon(path) {
  const t = document.createElement('template');
  t.innerHTML = `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  return t.content.firstChild;
}
const arrow = () => icon('M3 9h12M10 4l5 5-5 5');
const chevron = () => icon('M4 7l5 5 5-5');
const art = (family) => h('img', { src: `./${family}.webp`, alt: '', width: 400, height: 400, class: 'art' });
const label = (id) => FORMATS[id].label;
const plural = (n) => `${n} ${n === 1 ? 'file' : 'files'}`;

/* ---------- State ---------- */

let items = []; // { id, file, from, to, status, error, result, plannedAs }
let openId = 0;
let nextId = 1;
let wanted = null; // a target chosen on the home page, e.g. "HEIC to JPG"
let busy = false;
let stopper = null; // stops the file that is being converted

/* ---------- Adding files ---------- */

const picker = $('#picker');

function pick(from = null, to = null, { cut = false, squeeze = false } = {}) {
  wanted = to || squeeze ? { from, to, cut, squeeze } : null;
  const ids = from ? [from] : cut ? readable.filter((id) => FORMATS[id].family === 'images') : squeeze ? readable.filter((id) => FORMATS[id].family !== 'data') : [];
  picker.accept = ids.flatMap((id) => (FORMATS[id].accept ?? FORMATS[id].ext).map((e) => `.${e}`)).join(',');
  picker.value = '';
  picker.click();
}

picker.addEventListener('change', () => addFiles([...picker.files]));

async function addFiles(files) {
  if (!files.length) return;
  const choice = wanted;
  wanted = null;
  const added = await Promise.all(
    files.map(async (file) => {
      const from = await detect(file).catch(() => null);
      const item = { id: nextId++, file, from, to: null, status: 'ready' };
      if (!from) {
        item.status = 'unsupported';
        item.plannedAs = plannedFamily(file.name)?.label;
        return item;
      }
      item.cut = Boolean(choice?.cut) && FORMATS[from].family === 'images';
      item.squeeze = Boolean(choice?.squeeze);
      item.clip = { start: 0, length: 6 };
      const { all, best } = targetsFor(from, item.cut, item.squeeze);
      item.size = item.squeeze ? 'small' : 'best';
      if (choice?.to === from && !item.cut) item.hint = `This file is already in ${label(from)} format, so there is no need to convert it.`;
      item.to = choice && choice.to !== from && all.includes(choice.to) ? choice.to : best[0];
      settle(item);
      return item;
    }),
  );
  items.push(...added);
  if (location.hash !== '#convert') location.hash = '#convert';
  else render();
}

let depth = 0;
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth++;
  $('#overlay').hidden = false;
});
addEventListener('dragover', (e) => hasFiles(e) && e.preventDefault());
addEventListener('dragleave', (e) => {
  if (hasFiles(e) && --depth <= 0) {
    depth = 0;
    $('#overlay').hidden = true;
  }
});
addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth = 0;
  $('#overlay').hidden = true;
  // Folders arrive as entries without content, so leave them out.
  const files = [...e.dataTransfer.items].filter((i) => i.kind === 'file' && !i.webkitGetAsEntry?.()?.isDirectory).map((i) => i.getAsFile());
  addFiles(files.filter(Boolean));
});
addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files ?? [])];
  if (files.length) addFiles(files);
});

/* ---------- Converting ---------- */

// Keeps the choices of one file in line with each other.
function settle(item) {
  if (!canSqueeze(item.from, item.to, item.cut)) item.size = 'best';
  else if (item.size === 'best' && ((item.to === item.from && !item.cut) || (item.to === 'gif' && FORMATS[item.from].family === 'video'))) item.size = 'small';
}

function change(item, changes, focus) {
  Object.assign(item, changes, { status: 'ready', error: undefined, hint: undefined });
  forget(item);
  render(focus);
}

function forget(item) {
  if (item.result?.previewUrl) URL.revokeObjectURL(item.result.previewUrl);
  item.result = undefined;
}

async function run(item) {
  item.status = 'working';
  item.error = undefined;
  forget(item);
  item.progress = item.cut ? 'Removing the background…' : 'Converting…';
  render();
  const { to, cut, size } = item;
  const clip = isAnimation(item.from, to) && item.from !== 'gif' ? item.clip : null;
  const report = (text) => {
    item.progress = text;
    const line = document.querySelector(`#detail-${item.id}`);
    if (line) line.textContent = text;
  };
  try {
    item.result = await convert(item.file, item.from, to, { cut, size, clip, report, signal: stopper.signal });
    if (item.result.preview) item.result.previewUrl = URL.createObjectURL(item.result.preview);
    item.status = 'done';
  } catch (e) {
    item.status = stopper.signal.aborted ? 'ready' : 'failed';
    item.error = e.message;
  }
  render();
}

async function convertAll() {
  if (busy) return;
  busy = true;
  stopper = new AbortController();
  openId = 0;
  while (!stopper.signal.aborted) {
    const next = items.find((i) => i.status === 'ready');
    if (!next) break;
    await run(next);
  }
  busy = false;
  render();
}

function save({ name, blob }) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function downloadAll() {
  const done = items.filter((i) => i.status === 'done').map((i) => i.result);
  save(done.length === 1 ? done[0] : { name: 'dotto-files.zip', blob: await zip(done) });
}

/* ---------- Convert screen ---------- */

function size(bytes) {
  if (bytes < 1000) return `${bytes} bytes`;
  const units = ['KB', 'MB', 'GB'];
  let n = bytes;
  let u = -1;
  while (n >= 999.5 && u < 2) {
    n /= 1000;
    u++;
  }
  return `${n >= 10 ? Math.round(n) : n.toFixed(1)} ${units[u]}`;
}

function choose(item, to, everyone = false) {
  for (const i of everyone ? items.filter((x) => x.from === item.from && x.cut === item.cut) : [item]) {
    if (i.status === 'working') continue;
    if (i.to !== to || i.status === 'failed') {
      i.to = to;
      i.hint = undefined;
      if (everyone) i.size = item.size;
      settle(i);
      i.status = 'ready';
      i.error = undefined;
      forget(i);
    }
  }
  openId = 0;
  render(`to-${item.id}`);
}

function toggleCut(item) {
  item.cut = !item.cut;
  const { all, best } = targetsFor(item.from, item.cut, item.squeeze);
  if (item.cut || !all.includes(item.to) || item.to === item.from) item.to = best[0];
  settle(item);
  change(item, {}, `cut-${item.id}`);
}

function sizeChoice(item) {
  if (!canSqueeze(item.from, item.to, item.cut)) return null;
  // Saving in the same format only makes sense when it gets smaller.
  const sizes = item.to === item.from && !item.cut ? SIZES.slice(1) : SIZES;
  return h('div', { class: 'sizes', role: 'group', 'aria-label': 'File size' }, sizes.map(([id, text]) =>
    h('button', {
      type: 'button', 'aria-pressed': String(item.size === id), disabled: item.status === 'working', 'data-key': `${id}-size-${item.id}`,
      onclick: () => item.size !== id && change(item, { size: id }, `${id}-size-${item.id}`),
    }, text)));
}

function clipChoice(item) {
  if (item.from === 'gif' || !isAnimation(item.from, item.to)) return null;
  const field = (key, text, min, max) =>
    h('label', {}, text, h('input', {
      type: 'number', min, max, step: 'any', value: item.clip[key], disabled: item.status === 'working', 'data-key': `${key}-${item.id}`,
      onchange: (e) => {
        const n = Math.min(max, Math.max(min, Number(e.target.value) || min));
        item.clip = { ...item.clip, [key]: n };
        e.target.value = n;
        // Draw the row again only after the next field has the focus.
        if (item.status !== 'ready') setTimeout(() => change(item, {}));
      },
    }));
  return h('div', { class: 'clip' }, field('start', 'Start at second', 0, 86400), field('length', 'Length in seconds', 0.5, 30));
}

function pickerPanel(item) {
  const { best, more } = targetsFor(item.from, item.cut, item.squeeze);
  const same = items.filter((i) => i.from === item.from && i.cut === item.cut && i.status !== 'working');
  const mixed = same.some((i) => i.to !== item.to);
  return h('div', { class: 'panel', id: `panel-${item.id}` },
    h('div', { class: 'best' }, best.map((id) =>
      h('button', { type: 'button', 'aria-pressed': String(id === item.to), 'data-key': `${id}-${item.id}`, onclick: () => choose(item, id) },
        h('strong', {}, label(id)), why(item.from, id, item.cut)))),
    h('div', { class: 'more' }, h('span', { class: 'mono' }, 'More'), more.map((id) =>
      h('button', { type: 'button', class: 'chip', 'aria-pressed': String(id === item.to), 'data-key': `${id}-${item.id}`, onclick: () => choose(item, id) }, label(id)))),
    same.length > 1 && mixed && h('button', { type: 'button', class: 'outline all-same', onclick: () => choose(item, item.to, true) },
      `Use ${label(item.to)} for all ${same.length} ${label(item.from)} files`));
}

function row(item) {
  const { file, status } = item;
  const known = item.from !== null;
  const open = openId === item.id;
  let detail = size(file.size);
  if (status === 'working') detail = item.progress;
  if (status === 'done') {
    const [before, after] = [file.size, item.result.blob.size];
    detail = `${size(before)} → ${size(after)}`;
    if (item.result.same) detail = `${size(before)}. Already as small as it gets, so nothing was changed.`;
    else if (after < before * 0.95) detail += `, ${Math.round((1 - after / before) * 100)}% smaller`;
  }
  const note = known && status !== 'failed' ? (item.hint ?? noteFor(item.from, item.to, item.cut)) : '';
  let problem = '';
  if (status === 'failed') problem = item.error;
  if (status === 'unsupported') problem = item.plannedAs ? `${item.plannedAs} files are not supported yet. They are planned.` : 'Dotto does not know this kind of file yet.';

  return h('li', { class: status },
    h('div', { class: 'line' },
      h('div', { class: 'who' },
        known ? art(FORMATS[item.from].family) : art(item.plannedAs?.toLowerCase() ?? 'documents'),
        h('div', { class: 'names' }, h('div', { class: 'name' }, file.name), h('div', { class: 'mono small', id: `detail-${item.id}` }, detail))),
      known && h('div', { class: 'to' },
        h('span', { class: 'mono' }, 'Convert to'),
        h('button', {
          type: 'button', class: 'select', disabled: status === 'working', 'data-key': `to-${item.id}`,
          'aria-expanded': String(open), 'aria-controls': `panel-${item.id}`, 'aria-label': `${file.name}: convert to ${label(item.to)}. Change format`,
          onclick: () => { openId = open ? 0 : item.id; render(`to-${item.id}`); },
        }, label(item.to), chevron())),
      status === 'done' && h('button', { type: 'button', class: 'dark', 'aria-label': `Download ${item.result.name}`, 'data-key': `act-${item.id}`, onclick: () => save(item.result) }, 'Download'),
      status !== 'done' && h('button', {
        type: 'button', class: 'outline', disabled: status === 'working', 'aria-label': `Remove ${file.name}`,
        onclick: () => { forget(item); items = items.filter((i) => i !== item); items.length ? render() : goHome(); },
      }, 'Remove')),
    known && FORMATS[item.from].family === 'images' && h('button', {
      type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(item.cut), disabled: status === 'working',
      'data-key': `cut-${item.id}`, onclick: () => toggleCut(item),
    }, h('span', { class: 'track', 'aria-hidden': 'true' }), 'Remove background'),
    known && h('div', { class: 'options' }, sizeChoice(item), clipChoice(item)),
    problem && h('p', { class: 'problem' }, problem),
    !problem && note && h('p', { class: 'note' }, note),
    open && known && status !== 'working' && pickerPanel(item),
    status === 'done' && item.result.previewUrl && h('div', { class: ['jpg', 'pdf'].includes(item.to) ? 'preview white' : 'preview' }, h('img', { src: item.result.previewUrl, alt: `${file.name} without its background` })));
}

function render(focusKey) {
  if (!items.length) return;
  const key = focusKey ?? document.activeElement?.dataset?.key;
  const count = (s) => items.filter((i) => i.status === s).length;
  const ready = count('ready');
  const done = count('done');
  const failed = count('failed');
  const usable = items.length - count('unsupported');
  const main = $('#main-action');
  let heading;
  let sub;
  main.hidden = false;
  if (busy) {
    heading = usable === 1 ? 'Converting' : `Converting ${Math.min(usable, done + failed + 1)} of ${usable}`;
    const left = items.filter((i) => ['ready', 'working'].includes(i.status));
    if (left.some((i) => FORMATS[i.from].family === 'video')) sub = 'Long videos take a while. Keep this page open.';
    else if (left.some((i) => i.cut)) sub = 'Removing a background can take up to half a minute.';
    else sub = 'Big files can take a few seconds.';
    main.textContent = 'Stop';
  } else if (ready) {
    heading = `${plural(ready)} ready`;
    sub = ready === 1 ? 'We picked a format. Change it if you like.' : 'We picked a format for each file. Change it if you like.';
    main.textContent = ready === 1 ? 'Convert' : 'Convert all';
  } else if (done) {
    heading = `${plural(done)} converted`;
    sub = failed ? `${plural(failed)} could not be converted.` : done === 1 ? 'Your file is ready to download.' : 'Save them one by one or all together.';
    main.textContent = done === 1 ? 'Download' : 'Download all';
  } else {
    heading = usable ? 'That did not work' : 'Not supported yet';
    sub = 'Try another format or another file.';
    main.hidden = true;
  }
  if ($('#heading').textContent !== heading) $('#heading').textContent = heading;
  if ($('#sub').textContent !== sub) $('#sub').textContent = sub;
  $('#files').replaceChildren(...items.map(row));
  if (key) document.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
}

$('#main-action').addEventListener('click', () => {
  if (busy) stopper.abort(new Error('Stopped'));
  else if (items.some((i) => i.status === 'ready')) convertAll();
  else downloadAll();
});
$('#add').addEventListener('click', () => pick());
$('#choose').addEventListener('click', () => pick());
$('#choose-cut').addEventListener('click', () => pick(null, 'png', { cut: true }));
$('#choose-small').addEventListener('click', () => pick(null, null, { squeeze: true }));

/* ---------- Home screen ---------- */

const openCards = new Set();

function renderCards() {
  $('#cards').replaceChildren(
    ...FAMILIES.map((f) => {
      const ids = readable.filter((id) => FORMATS[id].family === f.id);
      const names = f.ready ? ids.map(label) : f.planned;
      const open = openCards.has(f.id);
      return h('article', { class: f.ready ? 'card' : 'card soon' },
        h('div', { class: 'card-top' },
          h('div', {}, h('h3', {}, f.label), h('div', { class: 'mono small' }, f.ready ? `${ids.length} formats` : 'Coming later')),
          art(f.id)),
        f.ready
          ? h('div', { class: 'popular' }, f.popular.map(([from, to]) =>
              h('button', { type: 'button', onclick: () => pick(from, to) }, `${label(from)} to ${label(to)}`, arrow())))
          : h('p', { class: 'planned' }, `${f.planned.slice(0, 4).join(', ')} and ${f.planned.length - 4} more formats are planned.`),
        f.ready && open && h('div', { class: 'chips' }, ids.map((id) =>
          h('button', { type: 'button', class: 'chip', onclick: () => search(label(id)) }, label(id)))),
        f.ready && h('button', {
          type: 'button', class: 'outline', 'aria-expanded': String(open), 'data-key': `card-${f.id}`,
          onclick: () => {
            open ? openCards.delete(f.id) : openCards.add(f.id);
            renderCards();
            document.querySelector(`[data-key="card-${f.id}"]`).focus({ preventScroll: true });
          },
        }, open ? 'Show less' : `Show all ${names.length}`));
    }),
    h('article', { class: 'card windows', id: 'windows' },
      h('div', {}, h('h3', {}, 'Windows app is planned'), h('p', {}, 'It will handle long videos and heavy documents that are too much for a browser.')),
      githubUrl && h('a', { class: 'dark', href: githubUrl }, 'Follow on GitHub')),
  );
}

function search(text) {
  $('#q').value = text;
  renderResults();
  $('#q').focus();
}

function renderResults() {
  const words = $('#q').value.toLowerCase().replace(/[.,>→]/g, ' ').split(/\s+/).filter((w) => w && w !== 'to');
  $('#cards').hidden = words.length > 0;
  $('#results').hidden = !words.length;
  if (!words.length) return;
  const [first, second] = words;
  if (first.length > 2 && ['background', 'remove', 'cutout', 'transparent'].some((w) => w.startsWith(first))) {
    $('#results').replaceChildren(h('div', { class: 'result' },
      h('div', { class: 'who' }, art('images'), h('div', { class: 'result-name' }, 'Remove background')),
      h('button', { type: 'button', class: 'outline', onclick: () => pick(null, 'png', { cut: true }) }, 'Choose photos')));
    return;
  }
  if (first.length > 2 && ['compress', 'smaller', 'shrink', 'reduce', 'resize'].some((w) => w.startsWith(first))) {
    $('#results').replaceChildren(h('div', { class: 'result' },
      h('div', { class: 'who' }, art('images'), h('div', { class: 'result-name' }, 'Make files smaller')),
      h('button', { type: 'button', class: 'outline', onclick: () => pick(null, null, { squeeze: true }) }, 'Choose files')));
    return;
  }
  const found = readable
    .map((id) => {
      const f = FORMATS[id];
      const hit = f.ext.some((e) => e.startsWith(first)) ? 2 : f.family.startsWith(first) ? 1 : 0;
      const to = targetsFor(id).all.filter((t) => t !== id && (!second || FORMATS[t].ext.some((e) => e.startsWith(second))));
      return { id, hit: f.ext.includes(first) ? 3 : hit, to };
    })
    .filter((r) => r.hit && r.to.length)
    .sort((a, b) => b.hit - a.hit);
  const exact = found.filter((r) => r.hit === 3);
  const list = exact.length ? exact : found;
  const planned = FAMILIES.find((f) => !f.ready && (f.id.startsWith(first) || f.planned.some((p) => p.toLowerCase() === first)));
  $('#results').replaceChildren(
    ...list.map(({ id, to }) =>
      h('div', { class: 'result' },
        h('div', { class: 'who' }, art(FORMATS[id].family), h('div', {}, h('div', { class: 'result-name' }, label(id)), h('div', { class: 'mono small' }, FAMILIES.find((f) => f.id === FORMATS[id].family).label))),
        h('div', { class: 'chips' }, h('span', { class: 'mono' }, 'to'), to.map((t) =>
          h('button', { type: 'button', class: 'chip', 'aria-label': `Convert ${label(id)} to ${label(t)}`, onclick: () => pick(id, t) }, label(t)))))),
    ...(list.length ? [] : [h('p', {}, planned ? `${planned.label} formats are planned but not ready yet.` : 'Dotto cannot do that conversion yet. Check the spelling or try another format.')]),
  );
}

$('#q').addEventListener('input', renderResults);

/* ---------- Pages and links ---------- */

function goHome() {
  items.forEach(forget);
  items = [];
  openId = 0;
  location.hash = '';
  route();
}

function route() {
  const converting = location.hash === '#convert' && items.length > 0;
  const changed = $('#convert').hidden === converting;
  $('#home').hidden = $('#home-nav').hidden = converting;
  $('#convert').hidden = $('#start-over').hidden = !converting;
  if (converting) {
    render();
    if (changed) $('#heading').focus({ preventScroll: true });
  }
  if (changed && (converting || !location.hash)) scrollTo(0, 0);
}

$('#start-over').addEventListener('click', goHome);
addEventListener('hashchange', route);

// On GitHub Pages (name.github.io/dotto) the link to the code works itself out.
// On your own domain, put the address of the repository here.
const GITHUB = '';
const owner = /^([\w-]+)\.github\.io$/.exec(location.hostname)?.[1];
const repo = location.pathname.split('/')[1];
const githubUrl = GITHUB || (owner ? `https://github.com/${owner}/${repo || `${owner}.github.io`}` : '');
if (githubUrl) {
  document.querySelectorAll('[data-github]').forEach((a) => {
    a.href = githubUrl;
    a.hidden = false;
  });
  $('[data-github-text]').hidden = false;
}

$('#q-label').textContent = `Search ${readable.length} formats`;
renderCards();
route();
