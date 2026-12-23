import '@fontsource-variable/inter-tight';
import '@fontsource-variable/roboto-mono';
import { FAMILIES, FORMATS, SIZES, hasSizes, noteFor, plannedFamily, readable, smallerFormat, targetsFor, why } from './formats.js';
import { detect } from './detect.js';
import { convert, zip } from './convert.js';
import { SETTINGS, changed, loadSettings, normal, saveSettings } from './settings.js';

const $ = (s) => document.querySelector(s);

// h('button', { class: 'x', onclick }, 'text', child): text is always escaped.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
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
const plural = (n, word = 'file') => `${n} ${word}${n === 1 ? '' : 's'}`;

/* ---------- The three tools ---------- */

// Each tool has its own page and its own list of files.
// auto: starts at once, because there is nothing to choose first.
const TOOLS = {
  convert: {
    title: 'Convert files',
    intro: 'Photos, videos, music and spreadsheets.',
    empty: 'Dotto recognises the file and suggests the best format for it.',
    choose: 'Choose files',
    art: './hero.webp',
    drop: 'Drop to convert',
    families: ['images', 'video', 'audio', 'data'],
  },
  background: {
    title: 'Remove the background',
    intro: 'Works best when the person or object is easy to see.',
    empty: 'Dotto finds the person or object in a photo and cuts it out. It starts right away.',
    choose: 'Choose photos',
    art: './cutout.webp',
    drop: 'Drop to remove the background',
    families: ['images'],
    auto: true,
  },
  smaller: {
    title: 'Make files smaller',
    intro: 'Photos, GIFs, videos and music.',
    empty: 'Dotto saves the file again so that it weighs less and still looks good. It starts right away.',
    choose: 'Choose files',
    art: './smaller.webp',
    drop: 'Drop to make smaller',
    families: ['images', 'video', 'audio'],
    auto: true,
  },
};
for (const tool of Object.values(TOOLS)) Object.assign(tool, { items: [], openId: 0, busy: false, stopper: null });

const settings = loadSettings();
let settingsOpen = false;

let current = null; // the name of the open tool, or null on the home page
let nextId = 1;
let wanted = null; // chosen on the home page, e.g. "HEIC to JPG"

/* ---------- Adding files ---------- */

const picker = $('#picker');
let pickFor = 'convert';

function pick(name, choice = null) {
  pickFor = name;
  wanted = choice;
  const ids = choice ? [choice.from] : name === 'convert' ? [] : readable.filter((id) => TOOLS[name].families.includes(FORMATS[id].family));
  picker.accept = ids.flatMap((id) => (FORMATS[id].accept ?? FORMATS[id].ext).map((e) => `.${e}`)).join(',');
  picker.value = '';
  picker.click();
}

picker.addEventListener('change', () => addFiles(pickFor, [...picker.files]));

// In "Make smaller" photos can be saved in another format, chosen in the settings.
function shrinkTo(from) {
  const { format } = settings.smaller;
  return format !== 'same' && FORMATS[from].family === 'images' && from !== 'gif' ? format : smallerFormat(from);
}

function refusal(name, file, from) {
  if (!from) {
    const planned = plannedFamily(file.name)?.label;
    return planned ? `${planned} are not supported yet. They are planned.` : 'Dotto does not know this kind of file yet.';
  }
  if (name === 'background' && FORMATS[from].family !== 'images') return 'Only photos and pictures can be used here.';
  if (name === 'smaller' && !smallerFormat(from)) return `${label(from)} files cannot be made smaller here.`;
  return '';
}

async function addFiles(name, files) {
  if (!files.length) return;
  const tool = TOOLS[name];
  const choice = wanted;
  wanted = null;
  const added = await Promise.all(
    files.map(async (file) => {
      const from = await detect(file).catch(() => null);
      const item = { id: nextId++, file, from, to: null, size: 'best', status: 'ready' };
      item.error = refusal(name, file, from);
      if (item.error) {
        item.status = 'unsupported';
        item.family = from ? FORMATS[from].family : (plannedFamily(file.name)?.id ?? 'documents');
        return item;
      }
      item.family = FORMATS[from].family;
      if (name === 'background') item.to = 'png';
      else if (name === 'smaller') {
        item.to = shrinkTo(from);
        item.size = 'small';
      } else {
        const { all, best } = targetsFor(from);
        item.to = choice && all.includes(choice.to) ? choice.to : best[0];
        if (choice?.to === from) item.hint = `This file is already in ${label(from)} format, so there is no need to convert it.`;
        item.clip = { start: 0, length: 6 };
        settle(item);
      }
      return item;
    }),
  );
  tool.items.push(...added);
  if (current !== name) location.hash = `#${name}`;
  else render();
  if (tool.auto) runAll(name);
}

let depth = 0;
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
const toolUnder = (e) => e.target.closest?.('[data-tool]')?.dataset.tool ?? current ?? 'convert';
addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth++;
  $('#overlay-text').textContent = TOOLS[toolUnder(e)].drop;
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
  wanted = null;
  // Folders arrive as entries without content, so leave them out.
  const files = [...e.dataTransfer.items].filter((i) => i.kind === 'file' && !i.webkitGetAsEntry?.()?.isDirectory).map((i) => i.getAsFile());
  addFiles(toolUnder(e), files.filter(Boolean));
});
addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files ?? [])];
  wanted = null;
  if (files.length) addFiles(current ?? 'convert', files);
});

/* ---------- Working through the list ---------- */

// GIFs start out smaller, because they get heavy quickly.
function settle(item) {
  item.size = !hasSizes(item.from, item.to) ? 'best' : item.to === 'gif' && item.size === 'best' ? 'small' : item.size;
}

// A video quality from the settings takes the place of Smaller and Smallest.
const chosenLook = (name, item) => name === 'smaller' && item.family === 'video' && !settings.smaller.limit && settings.smaller.look !== 'auto';

const megabytes = (n) => `${n} MB`;

function forget(item) {
  if (item.result?.previewUrl) URL.revokeObjectURL(item.result.previewUrl);
  item.result = undefined;
}

function change(item, changes, focus) {
  Object.assign(item, changes, { status: 'ready', error: '', hint: undefined });
  forget(item);
  render(focus);
}

async function run(name, item) {
  const { signal } = TOOLS[name].stopper;
  const cut = name === 'background';
  item.status = 'working';
  item.error = '';
  forget(item);
  item.progress = cut ? 'Removing the background…' : name === 'smaller' ? 'Making it smaller…' : 'Converting…';
  render();
  const { from, to } = item;
  const own = { ...settings[name] };
  let { size } = item;
  if (name === 'convert' && FORMATS[from].family === 'video' && FORMATS[to].family === 'video') size = own.video;
  if (own.limit) {
    own.limit = own.limit * 1_000_000;
    own.look = 'auto';
  } else if (chosenLook(name, item)) size = 'small';
  const report = (text) => {
    item.progress = text;
    const line = document.querySelector(`#detail-${item.id}`);
    if (line) line.textContent = text;
    moveMeter(item);
  };
  try {
    const clip = name === 'convert' && hasSizes(from, to) ? item.clip : null;
    if (own.limit && from === to && item.file.size <= own.limit) item.result = { name: item.file.name, blob: item.file, same: true, under: true };
    else item.result = await convert(item.file, from, to, { cut, mask: item.mask, logo: item.logo, changes: item.changes, size, clip, settings: own, onlySmaller: name === 'smaller', report, signal });
    if (item.result.same && own.limit && item.file.size <= own.limit) item.result.under = true;
    item.mask = item.result.mask;
    if (item.result.preview) item.result.previewUrl = URL.createObjectURL(item.result.preview);
    item.status = 'done';
  } catch (e) {
    item.status = signal.aborted ? 'ready' : 'failed';
    item.error = signal.aborted ? '' : e.message;
  }
  render();
}

async function runAll(name) {
  const tool = TOOLS[name];
  if (tool.busy) return;
  tool.busy = true;
  tool.changed = false;
  tool.stopper = new AbortController();
  tool.openId = 0;
  while (!tool.stopper.signal.aborted) {
    const next = tool.items.find((i) => i.status === 'ready');
    if (!next) break;
    await run(name, next);
  }
  tool.busy = false;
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

const useful = (item) => item.status === 'done' && !item.result.same;

async function downloadAll(tool) {
  const done = tool.items.filter(useful).map((i) => i.result);
  save(done.length === 1 ? done[0] : { name: 'dotto-files.zip', blob: await zip(done) });
}

// The cut out picture on white, made from the finished PNG.
async function saveOnWhite(item) {
  const { name, blob } = item.result;
  save(await convert(new File([blob], name), 'png', 'jpg'));
}

/* ---------- One row for each file ---------- */

function weight(bytes) {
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

const less = (before, after) => `${Math.round((1 - after / before) * 100)}% smaller`;

function segments(item, options, value, onpick, label = 'File size') {
  return h('div', { class: 'sizes', role: 'group', 'aria-label': label }, options.map(([id, text]) =>
    h('button', {
      type: 'button', 'aria-pressed': String(value === id), disabled: item.status === 'working', 'data-key': `${id}-size-${item.id}`,
      onclick: () => value !== id && onpick(id),
    }, text)));
}

function clipChoice(item) {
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

function chooseFormat(item, to, everyone = false) {
  const tool = TOOLS.convert;
  for (const i of everyone ? tool.items.filter((x) => x.from === item.from) : [item]) {
    if (i.status === 'working' || (i.to === to && i.status !== 'failed')) continue;
    Object.assign(i, { to, status: 'ready', error: '', hint: undefined });
    settle(i);
    forget(i);
  }
  tool.openId = 0;
  render(`to-${item.id}`);
}

function formatPanel(item) {
  const { best, more } = targetsFor(item.from);
  const same = TOOLS.convert.items.filter((i) => i.from === item.from && i.status !== 'working');
  const option = (id, cls, ...content) =>
    h('button', { type: 'button', class: cls, 'aria-pressed': String(id === item.to), 'data-key': `${id}-${item.id}`, onclick: () => chooseFormat(item, id) }, content);
  return h('div', { class: 'panel', id: `panel-${item.id}` },
    h('div', { class: 'best' }, best.map((id) => option(id, undefined, h('strong', {}, label(id)), why(item.from, id)))),
    h('div', { class: 'more' }, h('span', { class: 'mono' }, 'More'), more.map((id) => option(id, 'chip', label(id)))),
    same.some((i) => i.to !== item.to) && h('button', { type: 'button', class: 'outline all-same', onclick: () => chooseFormat(item, item.to, true) },
      `Use ${label(item.to)} for all ${same.length} ${label(item.from)} files`));
}

function formatButton(item) {
  const open = TOOLS.convert.openId === item.id;
  return h('div', { class: 'to' },
    h('span', { class: 'mono' }, 'Convert to'),
    h('button', {
      type: 'button', class: 'select', disabled: item.status === 'working', 'data-key': `to-${item.id}`,
      'aria-expanded': String(open), 'aria-controls': `panel-${item.id}`, 'aria-label': `${item.file.name}: convert to ${label(item.to)}. Change format`,
      onclick: () => { TOOLS.convert.openId = open ? 0 : item.id; render(`to-${item.id}`); },
    }, label(item.to), chevron()));
}

function detailOf(name, item) {
  const before = item.file.size;
  if (item.status === 'working') return item.progress;
  if (item.status !== 'done') return weight(before);
  if (item.result.under) return `${weight(before)}. Already under ${megabytes(settings.smaller.limit)}.`;
  if (item.result.same) return `${weight(before)}. It cannot get smaller this way, so nothing was changed.`;
  const after = item.result.blob.size;
  if (name === 'background') return `PNG, ${weight(after)}`;
  if (name === 'smaller' && settings.smaller.limit && after > settings.smaller.limit * 1_000_000) return `${weight(before)} → ${weight(after)}. It cannot get under ${megabytes(settings.smaller.limit)}.`;
  return `${weight(before)} → ${weight(after)}${after < before * 0.95 ? `, ${less(before, after)}` : ''}`;
}

function noteOf(name, item) {
  if (['failed', 'unsupported'].includes(item.status) || item.result?.same) return '';
  if (name === 'convert') return item.hint ?? noteFor(item.from, item.to);
  if (name === 'background') return item.from === 'gif' ? 'Only the first frame of an animated GIF is used.' : '';
  if (item.from !== item.to) return `The new file is ${['mp3', 'mp4'].includes(item.to) ? 'an' : 'a'} ${label(item.to)}.`;
  if (item.from === 'gif') return 'For a much smaller file, convert the GIF to MP4 instead.';
  if (item.size === 'tiny' && !settings.smaller.limit && !chosenLook('smaller', item)) return { images: 'Also limits the picture to 2048 pixels.', video: 'Also limits the video to 720p.' }[item.family] ?? '';
  return '';
}

async function openTouchUp(item) {
  const tool = TOOLS.background;
  if (tool.busy) return;
  tool.busy = true;
  render();
  let changes = null;
  try {
    const { mask, logo } = item;
    const pictures = await convert(item.file, item.from, 'png', { cut: true, mask, logo, touch: true });
    const { touchUp } = await import('./touchup.js');
    changes = await touchUp({ name: item.file.name, before: pictures.preview, after: pictures.blob, changes: item.changes ?? [] });
  } catch (e) {
    item.error = e.message;
  }
  tool.busy = false;
  if (changes) await redo(item, { changes });
  else render();
  document.querySelector(`[data-key="touch-${item.id}"]`)?.focus();
}

async function redo(item, more) {
  Object.assign(item, more, { status: 'ready' });
  forget(item);
  await runAll('background');
}

// The bar under a file at work. Without a percentage it just keeps moving, so
// that everyone can see that something is happening.
function meter(item) {
  const percent = /(\d+)%/.exec(item.progress)?.[1];
  const bar = h('div', { class: 'meter', id: `meter-${item.id}`, 'aria-hidden': 'true' }, h('span'));
  setMeter(bar, percent);
  return bar;
}

function setMeter(bar, percent) {
  const known = Number(percent) > 0;
  bar.classList.toggle('waiting', !known);
  bar.firstChild.style.width = known ? `${percent}%` : '';
}

function moveMeter(item) {
  const bar = document.querySelector(`#meter-${item.id}`);
  if (bar) setMeter(bar, /(\d+)%/.exec(item.progress)?.[1]);
}

function row(name, item) {
  const { file, status } = item;
  const ok = status !== 'unsupported';
  const remove = () => {
    forget(item);
    TOOLS[name].items = TOOLS[name].items.filter((i) => i !== item);
    render();
  };
  const button = (text, cls, onclick, more = {}) => h('button', { type: 'button', class: cls, onclick, ...more }, text);
  let action;
  if (useful(item) && name === 'background') {
    action = h('div', { class: 'save' },
      button(settings.background.background === 'none' ? 'PNG, see-through' : 'PNG', 'dark', () => save(item.result), { 'data-key': `act-${item.id}` }),
      button(settings.background.background === 'none' ? 'JPG, white' : 'JPG', 'outline', () => saveOnWhite(item)));
  } else if (useful(item)) action = button('Download', 'dark', () => save(item.result), { 'aria-label': `Download ${item.result.name}`, 'data-key': `act-${item.id}` });
  else action = button('Remove', 'outline', remove, { disabled: status === 'working', 'aria-label': `Remove ${file.name} from the list` });

  const pickSize = (size) => {
    change(item, { size }, `${size}-size-${item.id}`);
    if (TOOLS[name].auto) runAll(name);
  };
  const note = noteOf(name, item);
  return h('li', { class: status },
    h('div', { class: 'line' },
      h('div', { class: 'who' }, art(item.family),
        h('div', { class: 'names' }, h('div', { class: 'name' }, file.name), h('div', { class: 'mono small', id: `detail-${item.id}` }, detailOf(name, item)))),
      ok && name === 'convert' && formatButton(item),
      ok && name === 'smaller' && !settings.smaller.limit && !chosenLook(name, item) && segments(item, SIZES.slice(1), item.size, pickSize),
      action),
    ok && name === 'convert' && hasSizes(item.from, item.to) && h('div', { class: 'options' }, segments(item, SIZES, item.size, pickSize), clipChoice(item)),
    status === 'working' && meter(item),
    item.error && h('p', { class: 'problem' }, item.error),
    status === 'done' && name === 'background' && h('div', { class: 'options' },
      segments(item, [['object', 'Photo'], ['logo', 'Logo or text']], item.logo ? 'logo' : 'object', (v) => redo(item, { logo: v === 'logo', changes: [] }), 'What to keep'),
      h('button', { type: 'button', class: 'outline', 'data-key': `touch-${item.id}`, disabled: TOOLS.background.busy, onclick: () => openTouchUp(item) }, 'Touch up')),
    note && h('p', { class: 'note' }, note),
    ok && name === 'convert' && TOOLS.convert.openId === item.id && status !== 'working' && formatPanel(item),
    status === 'done' && item.result.previewUrl && h('div', { class: 'preview' }, h('img', { src: item.result.previewUrl, alt: `${file.name} without its background` })));
}

/* ---------- Settings ---------- */

function setSetting(name, id, value) {
  const tool = TOOLS[name];
  settings[name] = id ? { ...settings[name], [id]: value } : normal(name);
  saveSettings(settings);
  const fields = SETTINGS[name].filter((f) => !id || f.id === id);
  let again = false;
  for (const item of tool.items) {
    if (item.status === 'unsupported' || !fields.some((f) => f.for.includes(item.family))) continue;
    if (name === 'smaller') item.to = shrinkTo(item.from);
    if (item.status !== 'ready') {
      again = true;
      Object.assign(item, { status: 'ready', error: '' });
      forget(item);
    }
  }
  tool.changed = again;
  // A cut out photo only has to be painted again, which is quick.
  if (again && name === 'background') runAll(name);
  render(id ? `set-${id}` : 'set-reset');
}

function control(name, field) {
  const value = settings[name][field.id];
  const props = { id: `set-${field.id}`, 'data-key': `set-${field.id}`, disabled: TOOLS[name].busy, 'aria-describedby': field.hint && `hint-${field.id}` };
  const set = (v) => setSetting(name, field.id, v);
  if (field.kind === 'choice') {
    return h('select', { ...props, onchange: (e) => set(e.target.value) }, field.options.map(([id, text]) => h('option', { value: id, selected: id === value }, text)));
  }
  if (field.kind === 'range') {
    const show = h('output', { for: props.id }, String(value));
    return h('div', { class: 'range' }, h('input', { ...props, type: 'range', min: field.min, max: field.max, step: field.step, value, oninput: (e) => { show.textContent = e.target.value; }, onchange: (e) => set(Number(e.target.value)) }), show);
  }
  if (field.kind === 'number') {
    return h('input', {
      ...props, type: 'number', min: field.min, max: field.max, step: 'any', value, placeholder: field.placeholder, inputmode: 'decimal',
      onchange: (e) => {
        const n = Number(e.target.value);
        const next = e.target.value.trim() && n > 0 ? Math.min(field.max, Math.max(field.min, n)) : '';
        if (next !== value) set(next);
        else e.target.value = value;
      },
    });
  }
  if (field.kind === 'colour') return h('input', { ...props, type: 'color', value, onchange: (e) => set(e.target.value) });
  return h('input', { ...props, type: 'checkbox', checked: value, onchange: (e) => set(e.target.checked) });
}

let settingsShown = '';

function renderSettings() {
  const name = current;
  const tool = TOOLS[name];
  const families = new Set(tool.items.filter((i) => i.status !== 'unsupported').map((i) => i.family));
  // Only what matters for the files in the list. With an empty list: everything.
  const fields = SETTINGS[name].filter((f) => (!families.size || f.for.some((x) => families.has(x))) && (!f.when || f.when(settings[name])));
  const count = changed(name, settings[name]);
  // Leave the controls alone while someone may be using them.
  const state = JSON.stringify([name, settingsOpen, tool.busy, settings[name], fields.map((f) => f.id)]);
  if (state === settingsShown) return;
  settingsShown = state;
  const button = $('#settings-button');
  button.setAttribute('aria-expanded', String(settingsOpen));
  button.replaceChildren(icon('M2 5h7M13 5h3M2 13h3M9 13h7M11 3v4M7 11v4'), 'Settings', count ? h('span', { class: 'count' }, `${count} changed`) : '');
  $('#settings').hidden = !settingsOpen;
  $('#settings').replaceChildren(
    ...fields.map((f) => h('div', { class: `field is-${f.kind}` },
      f.kind === 'switch' ? h('label', {}, control(name, f), f.label) : [h('label', { for: `set-${f.id}` }, f.label), control(name, f)],
      f.hint && h('p', { class: 'hint', id: `hint-${f.id}` }, f.hint))),
    ...(count ? [h('button', { type: 'button', class: 'outline', 'data-key': 'set-reset', disabled: tool.busy, onclick: () => setSetting(name) }, 'Back to normal')] : []),
  );
}

$('#settings-button').addEventListener('click', () => {
  settingsOpen = !settingsOpen;
  renderSettings();
});

/* ---------- The tool page ---------- */

function summary(name, tool) {
  const count = (s) => tool.items.filter((i) => i.status === s).length;
  const [ready, done, failed] = ['ready', 'done', 'failed'].map(count);
  const total = tool.items.length - count('unsupported');
  const good = tool.items.filter(useful).length;
  const word = name === 'background' ? 'photo' : 'file';
  const lost = failed ? `${plural(failed, word)} did not work.` : '';

  if (tool.busy) {
    const at = Math.min(total, done + failed + 1);
    const verb = { convert: 'Converting', background: 'Removing background', smaller: 'Making smaller' }[name];
    const left = tool.items.filter((i) => ['ready', 'working'].includes(i.status));
    let sub = 'Big files can take a few seconds.';
    if (name === 'background') sub = 'This takes around 10 seconds for each photo.';
    if (left.some((i) => i.family === 'video')) sub = 'Long videos take a while. Keep this page open.';
    return { heading: total === 1 ? verb : `${verb}, ${at} of ${total}`, sub, button: 'Stop', act: () => tool.stopper.abort(new Error('Stopped')) };
  }
  if (ready) {
    const start = { convert: ready === 1 ? 'Convert' : 'Convert all', background: 'Remove background', smaller: 'Make smaller' }[name];
    const sub = tool.changed ? 'The settings have changed. Start again to use them.' : name !== 'convert' ? 'Stopped. You can go on whenever you like.' : ready === 1 ? 'We picked a format. Change it if you like.' : 'We picked a format for each file. Change it if you like.';
    return { heading: `${plural(ready, word)} ready`, sub, button: start, act: () => runAll(name) };
  }
  if (good) {
    let heading = { convert: `${plural(good)} converted`, background: good === 1 ? 'Background removed' : `${good} backgrounds removed`, smaller: `${plural(good)} made smaller` }[name];
    let sub = lost || (good === 1 ? 'Your file is ready to download.' : 'Save them one by one or all together.');
    if (name === 'smaller') {
      const before = tool.items.filter(useful).reduce((n, i) => n + i.file.size, 0);
      const after = tool.items.filter(useful).reduce((n, i) => n + i.result.blob.size, 0);
      sub = `${weight(before)} became ${weight(after)}. ${lost}`;
      if (after < before) heading = less(before, after);
    }
    return { heading, sub, button: good === 1 ? 'Download' : 'Download all', act: () => downloadAll(tool) };
  }
  if (done) return { heading: 'Nothing to gain', sub: 'These files are already as small as Dotto can make them.' };
  return { heading: total ? 'That did not work' : 'Not possible here', sub: 'Try another file.' };
}

let act = null;

function render(focusKey) {
  if (!current) return;
  const tool = TOOLS[current];
  const has = tool.items.length > 0;
  const key = focusKey ?? document.activeElement?.dataset?.key;
  const info = has ? summary(current, tool) : { heading: tool.title, sub: tool.intro };
  act = info.act;
  $('#main-action').hidden = !info.button;
  if (info.button) $('#main-action').textContent = info.button;
  if ($('#heading').textContent !== info.heading) $('#heading').textContent = info.heading;
  if ($('#sub').textContent !== info.sub) $('#sub').textContent = info.sub;
  $('#empty').hidden = has;
  $('#after').hidden = !has;
  $('#clear').disabled = tool.busy;
  $('#add').textContent = current === 'background' ? 'Add more photos' : 'Add more files';
  if (!has) {
    $('#empty-text').textContent = tool.empty;
    $('#empty-choose').textContent = tool.choose;
    $('#empty-art').src = tool.art;
  }
  renderSettings();
  $('#files').replaceChildren(...tool.items.map((i) => row(current, i)));
  if (key) document.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
}

$('#main-action').addEventListener('click', () => act?.());
$('#add').addEventListener('click', () => pick(current));
$('#empty-choose').addEventListener('click', () => pick(current));
$('#clear').addEventListener('click', () => {
  TOOLS[current].items.forEach(forget);
  TOOLS[current].items = [];
  render();
  $('#heading').focus({ preventScroll: true });
});
document.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => pick(b.dataset.pick)));

/* ---------- Home page ---------- */

const openCards = new Set();

function renderCards() {
  $('#cards').replaceChildren(
    ...FAMILIES.map((f) => {
      const ids = readable.filter((id) => FORMATS[id].family === f.id);
      const open = openCards.has(f.id);
      return h('article', { class: f.ready ? 'card' : 'card soon' },
        h('div', { class: 'card-top' },
          h('div', {}, h('h3', {}, f.label), h('div', { class: 'mono small' }, f.ready ? `${ids.length} formats` : 'Coming later')),
          art(f.id)),
        f.ready
          ? h('div', { class: 'popular' }, f.popular.map(([from, to]) =>
              h('button', { type: 'button', onclick: () => pick('convert', { from, to }) }, `${label(from)} to ${label(to)}`, arrow())))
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
        }, open ? 'Show less' : `Show all ${ids.length}`));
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
  const starts = (list) => first.length > 2 && list.some((w) => w.startsWith(first));
  const tool = starts(['background', 'remove', 'cutout', 'transparent']) ? 'background' : starts(['compress', 'smaller', 'shrink', 'reduce']) ? 'smaller' : null;
  if (tool) {
    $('#results').replaceChildren(h('div', { class: 'result' },
      h('div', { class: 'who' }, art('images'), h('div', { class: 'result-name' }, TOOLS[tool].title)),
      h('button', { type: 'button', class: 'outline', onclick: () => pick(tool) }, TOOLS[tool].choose)));
    return;
  }
  const found = readable
    .map((id) => {
      const f = FORMATS[id];
      const hit = f.ext.includes(first) ? 3 : f.ext.some((e) => e.startsWith(first)) ? 2 : f.family.startsWith(first) ? 1 : 0;
      return { id, hit, to: targetsFor(id).all.filter((t) => !second || FORMATS[t].ext.some((e) => e.startsWith(second))) };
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
          h('button', { type: 'button', class: 'chip', 'aria-label': `Convert ${label(id)} to ${label(t)}`, onclick: () => pick('convert', { from: id, to: t }) }, label(t)))))),
    ...(list.length ? [] : [h('p', {}, planned ? `${planned.label} are planned but not ready yet.` : 'Dotto cannot do that conversion yet. Check the spelling or try another format.')]),
  );
}

$('#q').addEventListener('input', renderResults);

/* ---------- Pages and links ---------- */

function route() {
  const name = location.hash.slice(1);
  const before = current;
  current = name in TOOLS ? name : null;
  $('#home').hidden = current !== null;
  $('#tool').hidden = current === null;
  document.title = current ? `${TOOLS[current].title} | Dotto` : 'Dotto: free file converter';
  document.querySelectorAll('.top nav a').forEach((a) => {
    if (current && a.hash === `#${current}`) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  render();
  if (before !== current) {
    if (current) $('#heading').focus({ preventScroll: true });
    if (current || !name) scrollTo({ top: 0, behavior: 'instant' });
  }
}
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
