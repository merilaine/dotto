import '@fontsource-variable/inter-tight';
import '@fontsource-variable/roboto-mono';
import { FAMILIES, FORMATS, SIZES, hasSizes, noteFor, plannedFamily, readable, smallerFormat, targetsFor, why, type FormatId } from './formats.ts';
import { detect } from './detect.ts';
import { fromDrop, fromPicker, inOrder, type Found } from './folders.ts';
import { LANES, convert, rest, zip } from './convert.ts';
import { timeLeft } from './media/time.ts';
import * as pdf from './pdf/tool.ts';
import { ROOT } from './root.ts';
import { SETTINGS, changed, loadSettings, normal, plainValues, saveSettings, type Field } from './settings.ts';
import type { Change, Clip, FamilyId, JobSettings, Result, Size, ToolName } from './types.ts';
import { $, art, h, icon, plural, save, weight } from './ui.ts';

const arrow = () => icon('M3 9h12M10 4l5 5-5 5');
const chevron = () => icon('M4 7l5 5 5-5');
const label = (id: FormatId) => FORMATS[id].label;

/* ---------- The tools ---------- */

// Each tool has its own page and its own list of files.
// auto: starts at once, because there is nothing to choose first.
interface About {
  title: string;
  intro: string;
  empty: string;
  choose: string;
  art: string;
  drop: string;
  families: FamilyId[];
  auto?: boolean;
}
interface Tool extends About {
  items: Item[];
  openId: number; // the file whose formats are shown
  busy: boolean;
  stopper: AbortController;
  left: string; // a note about files that were left out
  packing: boolean;
  changed: boolean; // the settings, after files were finished
  started: number;
  finished: number;
}
type ListName = Exclude<ToolName, 'pdf'>; // the tools with a list of files

// One file in the list of a tool. from is null when Dotto does not know it.
interface Item {
  id: number;
  file: File;
  folder: string;
  from: FormatId | null;
  to: FormatId;
  size: Size;
  status: 'ready' | 'working' | 'done' | 'failed' | 'unsupported';
  error: string;
  family: FamilyId;
  clip: Clip;
  progress: string;
  hint?: string;
  result?: Result;
  mask?: Result['mask'];
  logo?: boolean;
  changes?: Change[];
}
type Known = Item & { from: FormatId };
const isKnown = (item: Item): item is Known => item.from !== null;
interface Choice {
  from: FormatId[];
  to: FormatId;
}

const ABOUT: Record<ToolName, About> = {
  convert: {
    title: 'Convert files',
    intro: 'Photos, videos, music and spreadsheets.',
    empty: 'One file or hundreds of photos at once. Dotto recognises each one and suggests the best format.',
    choose: 'Choose files',
    art: 'hero',
    drop: 'Drop to convert',
    families: ['images', 'video', 'audio', 'data'],
  },
  background: {
    title: 'Remove the background',
    intro: 'Works best when the person or object is easy to see.',
    empty: 'Dotto finds the person or object in each photo and cuts it out. It starts right away.',
    choose: 'Choose photos',
    art: 'cutout',
    drop: 'Drop to remove the background',
    families: ['images'],
    auto: true,
  },
  smaller: {
    title: 'Make files smaller',
    intro: 'Photos, PDFs, GIFs, videos and music.',
    empty: 'Dotto saves your files again so that they weigh less and still look good. It starts right away.',
    choose: 'Choose files',
    art: 'smaller',
    drop: 'Drop to make smaller',
    families: ['images', 'video', 'audio', 'documents'],
    auto: true,
  },
  // This one works with pages instead of files, see src/pdf/tool.ts.
  pdf: {
    title: 'Put PDFs together',
    intro: 'Merge files, and move, turn or delete pages.',
    empty: 'Drop two or more PDFs to get one, or just one to change its pages. Photos can become pages too, as many as you like.',
    choose: 'Choose PDFs or photos',
    art: 'pdf',
    drop: 'Drop to add pages',
    families: ['images'],
  },
};
const newTool = (name: ListName): Tool => ({ ...ABOUT[name], items: [], openId: 0, busy: false, stopper: new AbortController(), left: '', packing: false, changed: false, started: 0, finished: 0 });
const TOOLS: Record<ListName, Tool> = { convert: newTool('convert'), background: newTool('background'), smaller: newTool('smaller') };
const isTool = (name: string): name is ToolName => Object.hasOwn(ABOUT, name);
let pdfLeft = '';

const settings = loadSettings();
let settingsOpen = false;

let current: ToolName | null = null; // the name of the open tool, or null on the home page
let nextId = 1;
let wanted: Choice | null = null; // chosen on the home page, e.g. "HEIC to JPG"

// A page such as heic-to-jpg/ says in <html> what it is for, see pages/make.ts.
const { tool: pageTool = 'convert', from: pageFrom, to: pageTo } = document.documentElement.dataset;
const home = isTool(pageTool) ? pageTool : 'convert';
const usual: Choice | null = pageFrom && pageTo ? { from: pageFrom.split(' ') as FormatId[], to: pageTo as FormatId } : null;
const homeTitle = document.title;

/* ---------- Adding files ---------- */

const picker = $<HTMLInputElement>('#picker');
const folderPicker = $<HTMLInputElement>('#folder-picker');
let pickFor: ToolName = 'convert';

function pick(name: ToolName, choice: Choice | null = null) {
  pickFor = name;
  wanted = choice;
  const ids: FormatId[] = choice ? choice.from : name === 'convert' ? [] : readable.filter((id) => ABOUT[name].families.includes(FORMATS[id].family));
  if (name === 'pdf') ids.unshift('pdf');
  picker.accept = ids.flatMap((id) => (FORMATS[id].accept ?? FORMATS[id].ext).map((e) => `.${e}`)).join(',');
  picker.value = '';
  picker.click();
}

function pickFolder(name: ToolName) {
  pickFor = name;
  folderPicker.value = '';
  folderPicker.click();
}

picker.addEventListener('change', () => addFiles(pickFor, fromPicker(picker.files)));
folderPicker.addEventListener('change', () => {
  wanted = null;
  addFiles(pickFor, fromPicker(folderPicker.files), true);
});

// In "Make smaller" photos can be saved in another format, chosen in the settings.
function shrinkTo(from: FormatId): FormatId | null {
  const { format } = settings.smaller;
  return format !== 'same' && FORMATS[from].family === 'images' && from !== 'gif' ? format : smallerFormat(from);
}

function refusal(name: ListName, file: File, from: FormatId | null): string {
  if (!from) {
    return plannedFamily(file.name) ? 'Dotto cannot open this kind of document yet, but it is planned.' : 'Dotto does not know this kind of file yet.';
  }
  if (name === 'background' && FORMATS[from].family !== 'images') return 'Only photos and pictures can be used here.';
  if (name === 'smaller' && !smallerFormat(from)) return `${label(from)} files cannot be made smaller here.`;
  return '';
}

function newItem(name: ListName, { file, folder, from }: Found & { from: FormatId | null }, choice: Choice | null): Item {
  const family = from ? FORMATS[from].family : (plannedFamily(file.name)?.id ?? 'documents');
  const item: Item = { id: nextId++, file, folder, from, to: 'png', size: 'best', status: 'ready', error: refusal(name, file, from), family, clip: { start: 0, length: 6 }, progress: '' };
  if (item.error || !from) return { ...item, status: 'unsupported' };
  if (name === 'smaller') {
    item.to = shrinkTo(from) ?? from;
    item.size = 'small';
  } else if (name === 'convert') {
    const { all, best } = targetsFor(from);
    item.to = choice && all.includes(choice.to) ? choice.to : best[0];
    if (choice?.to === from) item.hint = `This file is already in ${label(from)} format, so there is no need to convert it.`;
    settle(item);
  }
  return item;
}

// In a folder there is often something else as well. That is left out with a
// short note, instead of an error for every file.
async function addFiles(name: ToolName, found: Found[], asked = false) {
  const choice = wanted ?? usual;
  wanted = null;
  const folders = asked || found.some((f) => f.folder);
  if (!found.length && !folders) return;
  const all = await Promise.all(inOrder(found).map(async (f) => ({ ...f, from: await detect(f.file).catch(() => null) })));
  let good = 0;
  let left = '';
  if (name === 'pdf') {
    const pages = folders ? all.filter((f) => f.from && (f.from === 'pdf' || FORMATS[f.from].family === 'images')) : all;
    good = pages.length;
    if (good) pdf.add(pages);
  } else {
    const items = all.map((f) => newItem(name, f, choice));
    const added = folders ? items.filter((i) => i.status !== 'unsupported') : items;
    good = added.length;
    TOOLS[name].items.push(...added);
  }
  if (good < all.length) {
    const lost = all.length - good;
    left = good ? `${plural(lost)} in the folder ${lost === 1 ? 'was' : 'were'} left out, because Dotto cannot use ${lost === 1 ? 'it' : 'them'} here.` : 'Dotto cannot use the files in this folder here.';
  } else if (!all.length) left = 'This folder is empty.';
  note(name, left);
  if (current !== name) location.hash = `#${name}`;
  else render();
  if (name !== 'pdf' && TOOLS[name].auto) runAll(name);
}

function note(name: ToolName, text: string) {
  if (name === 'pdf') pdfLeft = text;
  else TOOLS[name].left = text;
}

let depth = 0;
const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
function toolUnder({ target }: DragEvent): ToolName {
  const name = target instanceof Element ? target.closest<HTMLElement>('[data-tool]')?.dataset.tool : undefined;
  return name && isTool(name) ? name : (current ?? home);
}
addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth++;
  $('#overlay-text').textContent = ABOUT[toolUnder(e)].drop;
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
  if (!hasFiles(e) || !e.dataTransfer) return;
  e.preventDefault();
  depth = 0;
  $('#overlay').hidden = true;
  wanted = null;
  const name = toolUnder(e);
  const whole = [...e.dataTransfer.items].some((i) => i.webkitGetAsEntry?.()?.isDirectory);
  fromDrop(e.dataTransfer).then((found) => addFiles(name, found, whole));
});
addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files ?? [])];
  wanted = null;
  if (files.length) addFiles(current ?? home, fromPicker(files));
});

/* ---------- Working through the list ---------- */

// GIFs start out smaller, because they get heavy quickly.
function settle(item: Item) {
  item.size = !item.from || !hasSizes(item.from, item.to) ? 'best' : item.to === 'gif' && item.size === 'best' ? 'small' : item.size;
}

// A video quality from the settings takes the place of Smaller and Smallest.
const chosenLook = (name: ListName, item: Item) => name === 'smaller' && item.family === 'video' && !settings.smaller.limit && settings.smaller.look !== 'auto';

const megabytes = (n: number | string) => `${n} MB`;

function forget(item: Item) {
  if (item.result?.previewUrl) URL.revokeObjectURL(item.result.previewUrl);
  item.result = undefined;
}

function change(item: Item, changes: Partial<Item>, focus?: string) {
  Object.assign(item, changes, { status: 'ready', error: '', hint: undefined });
  forget(item);
  render(focus);
}

async function run(name: ListName, item: Known) {
  const tool = TOOLS[name];
  const { signal } = tool.stopper;
  const cut = name === 'background';
  item.status = 'working';
  item.error = '';
  forget(item);
  item.progress = cut ? 'Removing the background…' : name === 'smaller' ? 'Making it smaller…' : 'Converting…';
  refresh(name);
  const { from, to } = item;
  const own: JobSettings = { ...settings[name] };
  let { size } = item;
  if (name === 'convert' && FORMATS[from].family === 'video' && FORMATS[to].family === 'video') size = own.video ?? size;
  if (own.limit) {
    own.limit = own.limit * 1_000_000;
    own.look = 'auto';
  } else if (chosenLook(name, item)) size = 'small';
  const report = (text: string) => {
    item.progress = text;
    const line = document.querySelector(`#detail-${item.id}`);
    if (line) line.textContent = text;
    moveMeter(item);
  };
  try {
    const clip = name === 'convert' && hasSizes(from, to) ? item.clip : null;
    if (name === 'convert' && from === to && !changed('convert', { ...normal('convert'), quality: settings.convert.quality, side: settings.convert.side })) item.result = { name: item.file.name, blob: item.file, same: true, kept: true };
    else if (own.limit && from === to && item.file.size <= own.limit) item.result = { name: item.file.name, blob: item.file, same: true, under: true };
    else item.result = await convert(item.file, from, to, { cut, mask: item.mask, logo: item.logo, changes: item.changes, size, clip, settings: own, onlySmaller: name === 'smaller', report, signal });
    if (item.result.same && own.limit && item.file.size <= own.limit) item.result.under = true;
    item.mask = item.result.mask;
    if (item.result.preview) item.result.previewUrl = URL.createObjectURL(item.result.preview);
    item.status = 'done';
  } catch (e) {
    item.status = signal.aborted ? 'ready' : 'failed';
    item.error = signal.aborted ? '' : messageOf(e);
  }
  tool.finished++;
  refresh(name);
}

// Videos, music and moving GIFs are worked on one at a time.
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const heavy = (item: Item) => ['video', 'audio'].includes(item.family) || item.from === 'gif';

async function runAll(name: ListName) {
  const tool = TOOLS[name];
  if (tool.busy) return;
  tool.busy = true;
  tool.changed = false;
  tool.stopper = new AbortController();
  tool.openId = 0;
  tool.started = performance.now();
  tool.finished = 0;
  const next = () => tool.items.find((i): i is Known => isKnown(i) && i.status === 'ready' && !(heavy(i) && tool.items.some((x) => x.status === 'working' && heavy(x))));
  const work = async () => {
    for (let item = next(); item && !tool.stopper.signal.aborted; item = next()) await run(name, item);
  };
  // Photos and tables go a few at a time. Cutting out needs a lot of memory.
  await Promise.all(Array.from({ length: name === 'background' ? 1 : LANES }, work));
  tool.busy = false;
  if (tool.finished > 20) rest();
  refresh(name);
}

type Finished = Item & { result: Result };
const useful = (item: Item): item is Finished => item.status === 'done' && item.result !== undefined && (!item.result.same || item.result.kept === true);

async function downloadAll(tool: Tool) {
  const done = tool.items.filter(useful).map((i) => ({ ...i.result, folder: i.folder }));
  if (done.length === 1) return save(done[0]);
  // Browsers cannot handle a ZIP of any size, so a lot of files become several.
  const packs: (typeof done)[] = [[]];
  let size = 0;
  for (const file of done) {
    if (size && size + file.blob.size > 1_900_000_000) {
      packs.push([]);
      size = 0;
    }
    packs.at(-1)!.push(file);
    size += file.blob.size;
  }
  const tops = new Set(done.map((f) => f.folder.split('/')[0]));
  const base = tops.size === 1 && !tops.has('') ? `${[...tops][0]} - dotto` : 'dotto-files';
  tool.packing = true;
  render();
  try {
    for (const [i, pack] of packs.entries()) save({ name: `${base}${packs.length > 1 ? `-${i + 1}` : ''}.zip`, blob: await zip(pack) });
  } finally {
    tool.packing = false;
    render();
  }
}

// The cut out picture on white, made from the finished PNG.
async function saveOnWhite({ result: { name, blob } }: Finished) {
  save(await convert(new File([blob], name), 'png', 'jpg'));
}

/* ---------- One row for each file ---------- */

const less = (before: number, after: number) => `${Math.min(99, Math.round((1 - after / before) * 100))}% smaller`;

function segments<T extends string>(item: Item, options: [T, string][], value: T, onpick: (id: T) => void, label = 'File size') {
  return h('div', { class: 'sizes', role: 'group', 'aria-label': label }, options.map(([id, text]) =>
    h('button', {
      type: 'button', 'aria-pressed': String(value === id), disabled: item.status === 'working', 'data-key': `${id}-size-${item.id}`,
      onclick: () => value !== id && onpick(id),
    }, text)));
}

function clipChoice(item: Item) {
  const field = (key: keyof Clip, text: string, min: number, max: number) =>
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

function chooseFormat(item: Item, to: FormatId, everyone = false) {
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

// One format for the whole list. Files that already have it stay as they are,
// and files that cannot have it keep their own.
function chooseForAll(to: FormatId) {
  const tool = TOOLS.convert;
  for (const item of tool.items) {
    if (!item.from || ['unsupported', 'working'].includes(item.status) || item.to === to) continue;
    if (item.from !== to && !targetsFor(item.from).all.includes(to)) continue;
    Object.assign(item, { to, status: 'ready', error: '', hint: undefined });
    settle(item);
    forget(item);
  }
  tool.openId = 0;
  render('all-to');
}

const allTo = $<HTMLSelectElement>('#all-to');
let allShown = '';

function renderAll() {
  const items = current === 'convert' ? TOOLS.convert.items.filter((i): i is Known => isKnown(i) && i.status !== 'unsupported') : [];
  $('#all').hidden = items.length < 2;
  if (items.length < 2) return;
  const froms = [...new Set(items.map((i) => i.from))];
  const ids = [...new Set(froms.flatMap((from) => targetsFor(from).all))];
  const same = items.every((i) => i.to === items[0].to) ? items[0].to : '';
  const state = JSON.stringify([ids, same, TOOLS.convert.busy]);
  if (state === allShown) return;
  allShown = state;
  const best = [...new Set(froms.flatMap((from) => targetsFor(from).best))];
  const option = (id: FormatId) => h('option', { value: id, selected: id === same }, label(id));
  allTo.disabled = TOOLS.convert.busy;
  allTo.replaceChildren(
    ...(same ? [] : [h('option', { value: '', selected: true }, 'Different')]),
    h('optgroup', { label: 'Popular' }, best.map(option)),
    h('optgroup', { label: 'More' }, ids.filter((id) => !best.includes(id)).map(option)));
}

allTo.addEventListener('change', () => allTo.value && chooseForAll(allTo.value as FormatId));

function formatPanel(item: Known) {
  const { best, more } = targetsFor(item.from);
  const same = TOOLS.convert.items.filter((i) => i.from === item.from && i.status !== 'working');
  const option = (id: FormatId, cls: string | undefined, ...content: (Node | string)[]) =>
    h('button', { type: 'button', class: cls, 'aria-pressed': String(id === item.to), 'data-key': `${id}-${item.id}`, onclick: () => chooseFormat(item, id) }, content);
  return h('div', { class: 'panel', id: `panel-${item.id}` },
    h('div', { class: 'best' }, best.map((id) => option(id, undefined, h('strong', {}, label(id)), why(item.from, id)))),
    h('div', { class: 'more' }, h('span', { class: 'mono' }, 'More'), more.map((id) => option(id, 'chip', label(id)))),
    same.some((i) => i.to !== item.to) && h('button', { type: 'button', class: 'outline all-same', onclick: () => chooseFormat(item, item.to, true) },
      `Use ${label(item.to)} for all ${same.length} ${label(item.from)} files`));
}

function formatButton(item: Item) {
  const open = TOOLS.convert.openId === item.id;
  return h('div', { class: 'to' },
    h('span', { class: 'mono' }, 'Convert to'),
    h('button', {
      type: 'button', class: 'select', disabled: item.status === 'working', 'data-key': `to-${item.id}`,
      'aria-expanded': String(open), 'aria-controls': `panel-${item.id}`, 'aria-label': `${item.file.name}: convert to ${label(item.to)}. Change format`,
      onclick: () => { TOOLS.convert.openId = open ? 0 : item.id; render(`to-${item.id}`); },
    }, label(item.to), chevron()));
}

function detailOf(name: ListName, item: Item): string {
  const before = item.file.size;
  if (item.status === 'working') return item.progress;
  if (item.status !== 'done' || !item.result) return weight(before);
  if (item.result.kept) return weight(before);
  if (item.result.under) return `${weight(before)}. Already under ${megabytes(settings.smaller.limit)}.`;
  if (item.result.same) return `${weight(before)}. It cannot get smaller this way, so nothing was changed.`;
  const after = item.result.blob.size;
  if (name === 'background') return `PNG, ${weight(after)}`;
  if (name === 'smaller' && settings.smaller.limit && after > settings.smaller.limit * 1_000_000) return `${weight(before)} → ${weight(after)}. It cannot get under ${megabytes(settings.smaller.limit)}.`;
  return `${weight(before)} → ${weight(after)}${after < before * 0.95 ? `, ${less(before, after)}` : ''}`;
}

function noteOf(name: ListName, item: Item): string {
  if (!item.from) return '';
  if (name === 'convert' && item.from === item.to) return `It is already ${label(item.to)} and stays as it is.`;
  if (['failed', 'unsupported'].includes(item.status) || item.result?.same) return '';
  if (name === 'convert') return item.hint ?? noteFor(item.from, item.to);
  if (name === 'background') return item.from === 'gif' ? 'Only the first frame of an animated GIF is used.' : '';
  if (item.result?.note) return item.result.note;
  if (item.from !== item.to) return `The new file is ${['mp3', 'mp4'].includes(item.to) ? 'an' : 'a'} ${label(item.to)}.`;
  if (item.from === 'gif') return 'For a much smaller file, convert the GIF to MP4 instead.';
  if (item.size === 'tiny' && !settings.smaller.limit && !chosenLook('smaller', item)) {
    if (item.family === 'images') return 'Also limits the picture to 2048 pixels.';
    if (item.family === 'video') return 'Also limits the video to 720p.';
    if (item.from === 'pdf') return 'Good for reading on a screen. For printing, choose Smaller.';
  }
  return '';
}

async function openTouchUp(item: Item) {
  const tool = TOOLS.background;
  if (tool.busy || !item.from) return;
  tool.busy = true;
  render();
  let changes: Change[] | null = null;
  try {
    const { mask, logo } = item;
    const pictures = await convert(item.file, item.from, 'png', { cut: true, mask, logo, touch: true });
    const { touchUp } = await import('./touchup.ts');
    if (pictures.preview) changes = await touchUp({ name: item.file.name, before: pictures.preview, after: pictures.blob, changes: item.changes ?? [] });
  } catch (e) {
    item.error = messageOf(e);
  }
  tool.busy = false;
  if (changes) await redo(item, { changes });
  else render();
  focusOn(`touch-${item.id}`);
}

async function redo(item: Item, more: Partial<Item>) {
  Object.assign(item, more, { status: 'ready' });
  forget(item);
  await runAll('background');
}

// The bar under a file at work. Without a percentage it just keeps moving, so
// that everyone can see that something is happening.
const percentOf = (item: Item) => /(\d+)%/.exec(item.progress)?.[1];
function meter(item: Item) {
  const bar = h('div', { class: 'meter', id: `meter-${item.id}`, 'aria-hidden': 'true' }, h('span'));
  setMeter(bar, percentOf(item));
  return bar;
}

function setMeter(bar: HTMLElement, percent?: string) {
  const known = Number(percent) > 0;
  bar.classList.toggle('waiting', !known);
  (bar.firstElementChild as HTMLElement).style.width = known ? `${percent}%` : '';
}

function moveMeter(item: Item) {
  const bar = document.querySelector<HTMLElement>(`#meter-${item.id}`);
  if (bar) setMeter(bar, percentOf(item));
}

// With hundreds of files only the rows that changed are built again.
const rows = new Map<number, { state: string; open: boolean; el: HTMLElement }>();

function rowOf(name: ListName, item: Item): HTMLElement {
  const { result } = item;
  const open = name === 'convert' && TOOLS.convert.openId === item.id;
  const state = JSON.stringify([
    name, item.status, item.to, item.size, item.error, item.hint, item.clip, item.logo, settings[name],
    result && [result.name, result.blob.size, result.same, result.under, result.previewUrl],
    name === 'background' && TOOLS.background.busy,
  ]);
  const old = rows.get(item.id);
  if (old && old.state === state && !open && !old.open) return old.el;
  const el = row(name, item);
  if (old?.el.isConnected) old.el.replaceWith(el);
  rows.set(item.id, { state, open, el });
  return el;
}

// Moves as little as possible, so that the page does not jump.
function arrange(list: HTMLElement, wanted: HTMLElement[]) {
  const keep = new Set<Element>(wanted);
  for (const el of [...list.children]) if (!keep.has(el)) el.remove();
  wanted.forEach((el, i) => list.children[i] !== el && list.insertBefore(el, list.children[i] ?? null));
}

function row(name: ListName, item: Item): HTMLElement {
  const { file, status, from } = item;
  const ok = status !== 'unsupported';
  const remove = () => {
    forget(item);
    rows.delete(item.id);
    TOOLS[name].items = TOOLS[name].items.filter((i) => i !== item);
    render();
  };
  const button = (text: string, cls: string, onclick: () => void, more = {}) => h('button', { type: 'button', class: cls, onclick, ...more }, text);
  let action: HTMLElement;
  if (useful(item) && name === 'background') {
    action = h('div', { class: 'save' },
      button(settings.background.background === 'none' ? 'PNG, see-through' : 'PNG', 'dark', () => save(item.result), { 'data-key': `act-${item.id}` }),
      button(settings.background.background === 'none' ? 'JPG, white' : 'JPG', 'outline', () => saveOnWhite(item)));
  } else if (useful(item)) action = button('Download', 'dark', () => save(item.result), { 'aria-label': `Download ${item.result.name}`, 'data-key': `act-${item.id}` });
  else action = button('Remove', 'outline', remove, { disabled: status === 'working', 'aria-label': `Remove ${file.name} from the list` });

  const pickSize = (size: Size) => {
    change(item, { size }, `${size}-size-${item.id}`);
    if (TOOLS[name].auto) runAll(name);
  };
  const hint = noteOf(name, item);
  return h('li', { class: status },
    h('div', { class: 'line' },
      h('div', { class: 'who' }, art(item.family),
        h('div', { class: 'names' }, h('div', { class: 'name' }, file.name), h('div', { class: 'mono small', id: `detail-${item.id}` }, detailOf(name, item)))),
      ok && name === 'convert' && formatButton(item),
      ok && name === 'smaller' && !settings.smaller.limit && !chosenLook(name, item) && segments(item, SIZES.slice(1), item.size, pickSize),
      action),
    name === 'convert' && from === 'pdf' && h('div', { class: 'options' }, button('Merge or change pages instead', 'outline', () => {
      remove();
      addFiles('pdf', [{ file, folder: '' }]);
    }, { disabled: status === 'working' })),
    ok && name === 'convert' && from && hasSizes(from, item.to) && h('div', { class: 'options' }, segments(item, SIZES, item.size, pickSize), clipChoice(item)),
    status === 'working' && meter(item),
    item.error && h('p', { class: 'problem' }, item.error),
    status === 'done' && name === 'background' && h('div', { class: 'options' },
      segments(item, [['object', 'Photo'], ['logo', 'Logo or text']], item.logo ? 'logo' : 'object', (v) => redo(item, { logo: v === 'logo', changes: [] }), 'What to keep'),
      h('button', { type: 'button', class: 'outline', 'data-key': `touch-${item.id}`, disabled: TOOLS.background.busy, onclick: () => openTouchUp(item) }, 'Touch up')),
    hint && h('p', { class: 'note' }, hint),
    ok && name === 'convert' && isKnown(item) && TOOLS.convert.openId === item.id && status !== 'working' && formatPanel(item),
    status === 'done' && item.result?.previewUrl && h('div', { class: 'preview' }, h('img', { src: item.result.previewUrl, alt: `${file.name} without its background` })));
}

/* ---------- Settings ---------- */

// Without id all settings of the tool go back to normal.
function setSetting<T extends ToolName>(name: T, id?: string, value?: string | number | boolean) {
  settings[name] = id ? { ...settings[name], [id]: value } : normal(name);
  saveSettings(settings);
  if (name === 'pdf') {
    pdf.restyle();
    return render(id ? `set-${id}` : 'set-reset');
  }
  const list = name as ListName;
  const tool = TOOLS[list];
  const fields = SETTINGS[name].filter((f) => !id || f.id === id);
  let again = false;
  for (const item of tool.items) {
    if (!item.from || item.status === 'unsupported' || !fields.some((f) => f.for.includes(item.family))) continue;
    if (name === 'smaller') item.to = shrinkTo(item.from) ?? item.from;
    if (item.status !== 'ready') {
      again = true;
      Object.assign(item, { status: 'ready', error: '' });
      forget(item);
    }
  }
  tool.changed = again;
  // A cut out photo only has to be painted again, which is quick.
  if (again && name === 'background') runAll(list);
  render(id ? `set-${id}` : 'set-reset');
}

const isBusy = (name: ToolName) => (name === 'pdf' ? pdf.busy() : TOOLS[name].busy);

function control(name: ToolName, field: Field) {
  const value = plainValues(settings[name])[field.id];
  const props = { id: `set-${field.id}`, 'data-key': `set-${field.id}`, disabled: isBusy(name), 'aria-describedby': field.hint && `hint-${field.id}` };
  const set = (v: string | number | boolean) => setSetting(name, field.id, v);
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
        else e.target.value = String(value);
      },
    });
  }
  if (field.kind === 'colour') return h('input', { ...props, type: 'color', value, onchange: (e) => set(e.target.value) });
  return h('input', { ...props, type: 'checkbox', checked: value, onchange: (e) => set(e.target.checked) });
}

let settingsShown = '';

function renderSettings() {
  if (!current) return;
  const name = current;
  const busy = isBusy(name);
  const files = name === 'pdf' ? pdf.items() : TOOLS[name].items.filter((i) => i.status !== 'unsupported');
  const families = new Set(files.map((i) => i.family));
  // Only what matters for the files in the list. With an empty list: everything.
  const fields = SETTINGS[name].filter((f) => (!families.size || f.for.some((x) => families.has(x))) && (!f.when || f.when(plainValues(settings[name]))));
  const count = changed(name, settings[name]);
  $('#settings-button').hidden = !fields.length;
  // Leave the controls alone while someone may be using them.
  const state = JSON.stringify([name, settingsOpen, busy, settings[name], fields.map((f) => f.id)]);
  if (state === settingsShown) return;
  settingsShown = state;
  const button = $('#settings-button');
  button.setAttribute('aria-expanded', String(settingsOpen));
  button.replaceChildren(icon('M2 5h7M13 5h3M2 13h3M9 13h7M11 3v4M7 11v4'), 'Settings', count ? h('span', { class: 'count' }, `${count} changed`) : '');
  $('#settings').hidden = !settingsOpen || !fields.length;
  $('#settings').replaceChildren(
    ...fields.map((f) => h('div', { class: `field is-${f.kind}` },
      f.kind === 'switch' ? h('label', {}, control(name, f), f.label) : [h('label', { for: `set-${f.id}` }, f.label), control(name, f)],
      f.hint && h('p', { class: 'hint', id: `hint-${f.id}` }, f.hint))),
    ...(count ? [h('button', { type: 'button', class: 'outline', 'data-key': 'set-reset', disabled: busy, onclick: () => setSetting(name) }, 'Back to normal')] : []),
  );
}

$('#settings-button').addEventListener('click', () => {
  settingsOpen = !settingsOpen;
  renderSettings();
});

/* ---------- The tool page ---------- */

function summary(name: ListName, tool: Tool): pdf.Summary {
  const count = (s: Item['status']) => tool.items.filter((i) => i.status === s).length;
  const [ready, done, failed] = (['ready', 'done', 'failed'] as const).map(count);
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
    else if (tool.finished > 2 && left.length > 2) {
      const each = (performance.now() - tool.started) / 1000 / tool.finished;
      sub = `${timeLeft(each * left.length)}. Keep this page open.`;
    }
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
    if (tool.packing) return { heading, sub: 'Putting everything into one ZIP file.' };
    return { heading, sub, button: good === 1 ? 'Download' : 'Download all', act: () => downloadAll(tool) };
  }
  if (done) return { heading: 'Nothing to gain', sub: 'These files are already as small as Dotto can make them.' };
  return { heading: total ? 'That did not work' : 'Not possible here', sub: 'Try another file.' };
}

let act: (() => void) | undefined;

const refresh = (name: ToolName) => current === name && render();

const focused = () => (document.activeElement instanceof HTMLElement ? document.activeElement.dataset.key : undefined);
const focusOn = (key: string) => document.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus({ preventScroll: true });

function render(focusKey?: string) {
  if (!current) return;
  const name = current;
  const about = ABOUT[name];
  const has = (name === 'pdf' ? pdf.items() : TOOLS[name].items).length > 0;
  const key = focusKey ?? focused();
  const info: pdf.Summary = !has ? { heading: about.title, sub: about.intro } : name === 'pdf' ? pdf.summary() : summary(name, TOOLS[name]);
  const left = name === 'pdf' ? pdfLeft : TOOLS[name].left;
  act = info.act;
  $('#main-action').hidden = !info.button;
  if (info.button) $('#main-action').textContent = info.button;
  if ($('#heading').textContent !== info.heading) $('#heading').textContent = info.heading;
  if ($('#sub').textContent !== info.sub) $('#sub').textContent = info.sub;
  $('#left').hidden = !left;
  if ($('#left').textContent !== left) $('#left').textContent = left;
  $('#empty').hidden = has;
  $('#after').hidden = !has;
  $<HTMLButtonElement>('#clear').disabled = isBusy(name);
  $('#undo').hidden = name !== 'pdf' || !pdf.canUndo();
  $('#add').textContent = name === 'background' ? 'Add more photos' : name === 'pdf' ? 'Add PDFs or photos' : 'Add more files';
  if (!has) {
    $('#empty-text').textContent = about.empty;
    $('#empty-choose').textContent = about.choose;
    $<HTMLImageElement>('#empty-art').src = `${ROOT}${about.art}.webp`;
  }
  renderSettings();
  renderAll();
  arrange($('#files'), name === 'pdf' ? pdf.rows() : TOOLS[name].items.map((i) => rowOf(name, i)));
  if (key && focused() !== key) focusOn(key);
}

pdf.setUp({ render: () => refresh('pdf'), settings: () => settings.pdf });

$('#main-action').addEventListener('click', () => act?.());
$('#add').addEventListener('click', () => current && pick(current));
$('#add-folder').addEventListener('click', () => current && pickFolder(current));
$('#empty-choose').addEventListener('click', () => current && pick(current));
$('#empty-folder').addEventListener('click', () => current && pickFolder(current));
$('#undo').addEventListener('click', () => pdf.undo());
addEventListener('keydown', (e) => {
  if (current !== 'pdf' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.code !== 'KeyZ' || (e.target instanceof Element && e.target.matches('input')) || !pdf.canUndo()) return;
  e.preventDefault();
  pdf.undo();
});
$('#clear').addEventListener('click', () => {
  if (!current) return;
  note(current, '');
  if (current === 'pdf') pdf.clear();
  else {
    const tool = TOOLS[current];
    for (const item of tool.items) {
      forget(item);
      rows.delete(item.id);
    }
    tool.items = [];
  }
  render();
  $('#heading').focus({ preventScroll: true });
});
document.querySelectorAll<HTMLElement>('[data-pick]').forEach((b) => b.addEventListener('click', () => pick(b.dataset.pick as ToolName, usual)));
document.querySelectorAll<HTMLElement>('[data-folder]').forEach((b) => b.addEventListener('click', () => pickFolder(b.dataset.folder as ToolName)));

/* ---------- Home page ---------- */

const openCards = new Set<FamilyId>();

function renderCards() {
  $('#cards').replaceChildren(
    ...FAMILIES.map((f) => {
      const ids = readable.filter((id) => FORMATS[id].family === f.id);
      const open = openCards.has(f.id);
      return h('article', { class: 'card' },
        h('div', { class: 'card-top' },
          h('div', {}, h('h3', {}, f.label), h('div', { class: 'mono small' }, plural(ids.length, 'format'))),
          art(f.id)),
        h('div', { class: 'popular' }, f.popular.map(([from, to]) =>
              h('button', { type: 'button', onclick: () => pick('convert', { from: [from], to }) }, `${label(from)} to ${label(to)}`, arrow()))),
        f.planned && h('p', { class: 'planned' }, `${f.planned.slice(0, 3).join(', ')} and ${f.planned.length - 3} more will follow.`),
        open && h('div', { class: 'chips' }, ids.map((id) =>
          h('button', { type: 'button', class: 'chip', onclick: () => search(label(id)) }, label(id)))),
        ids.length > 3 && h('button', {
          type: 'button', class: 'outline', 'aria-expanded': String(open), 'data-key': `card-${f.id}`,
          onclick: () => {
            open ? openCards.delete(f.id) : openCards.add(f.id);
            renderCards();
            focusOn(`card-${f.id}`);
          },
        }, open ? 'Show less' : `Show all ${ids.length}`));
    }),
    h('article', { class: 'card windows', id: 'windows' },
      h('div', {}, h('h3', {}, 'Windows app is planned'), h('p', {}, 'It will handle long videos and heavy documents that are too much for a browser.')),
      githubUrl && h('a', { class: 'dark', href: githubUrl }, 'Follow on GitHub')),
  );
}

const query = $<HTMLInputElement>('#q');

function search(text: string) {
  query.value = text;
  renderResults();
  query.focus();
}

function renderResults() {
  const words = query.value.toLowerCase().replace(/[.,>→]/g, ' ').split(/\s+/).filter((w) => w && w !== 'to');
  $('#cards').hidden = words.length > 0;
  $('#results').hidden = !words.length;
  if (!words.length) return;
  const [first, second] = words;
  const starts = (list: string[]) => first.length > 2 && list.some((w) => w.startsWith(first));
  const tool = starts(['background', 'remove', 'cutout', 'transparent']) ? 'background' : starts(['compress', 'smaller', 'shrink', 'reduce']) ? 'smaller' : starts(['merge', 'combine', 'join', 'split', 'rotate', 'pages']) ? 'pdf' : null;
  const offer = (name: ToolName, family: FamilyId) => h('div', { class: 'result' },
    h('div', { class: 'who wide' }, art(family), h('div', { class: 'result-name' }, ABOUT[name].title)),
    h('button', { type: 'button', class: 'outline', onclick: () => pick(name) }, ABOUT[name].choose));
  if (tool) {
    $('#results').replaceChildren(offer(tool, tool === 'pdf' || words.includes('pdf') ? 'documents' : 'images'));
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
  const planned = FAMILIES.find((f) => f.planned?.some((p) => p.toLowerCase() === first));
  $('#results').replaceChildren(
    ...(words.includes('pdf') ? [offer('pdf', 'documents')] : []),
    ...list.map(({ id, to }) =>
      h('div', { class: 'result' },
        h('div', { class: 'who' }, art(FORMATS[id].family), h('div', {}, h('div', { class: 'result-name' }, label(id)), h('div', { class: 'mono small' }, FAMILIES.find((f) => f.id === FORMATS[id].family)?.label))),
        h('div', { class: 'chips' }, h('span', { class: 'mono' }, 'to'), to.map((t) =>
          h('button', { type: 'button', class: 'chip', 'aria-label': `Convert ${label(id)} to ${label(t)}`, onclick: () => pick('convert', { from: [id], to: t }) }, label(t)))))),
    ...(list.length || words.includes('pdf') ? [] : [h('p', {}, planned ? `Dotto cannot open ${first.toUpperCase()} files yet, but it is planned.` : 'Dotto cannot do that conversion yet. Check the spelling or try another format.')]),
  );
}

query.addEventListener('input', renderResults);

/* ---------- Pages and links ---------- */

function route() {
  const name = location.hash.slice(1);
  const before = current;
  current = isTool(name) ? name : null;
  $('#home').hidden = current !== null;
  $('#tool').hidden = current === null;
  document.title = current ? `${ABOUT[current].title} | Dotto` : homeTitle;
  document.querySelectorAll<HTMLAnchorElement>('.top nav a').forEach((a) => {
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

// The browser asks before it leaves the page while files are being converted.
addEventListener('beforeunload', (e) => {
  if (pdf.busy() || Object.values(TOOLS).some((t) => t.busy)) e.preventDefault();
});

// On GitHub Pages (name.github.io/dotto) the link to the code works itself out.
// On your own domain, put the address of the repository here.
const GITHUB = '';
const owner = /^([\w-]+)\.github\.io$/.exec(location.hostname)?.[1];
const repo = location.pathname.split('/')[1];
const githubUrl = GITHUB || (owner ? `https://github.com/${owner}/${repo || `${owner}.github.io`}` : '');
if (githubUrl) {
  document.querySelectorAll<HTMLAnchorElement>('[data-github]').forEach((a) => {
    a.href = githubUrl;
    a.hidden = false;
  });
  $('[data-github-text]').hidden = false;
}

$('#q-label').textContent = `Search ${readable.length} formats`;
renderCards();
route();
