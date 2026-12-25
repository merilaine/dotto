// The PDF tool. Every page is a small picture that can be moved, turned and
// deleted. At the end all pages, from top to bottom, become one new PDF.
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { FORMATS, type FormatId } from '../formats.ts';
import type { FamilyId, JobSettings, PdfSettings } from '../types.ts';
import { LANES, convert, rest } from '../convert.ts';
import { $, art, h, icon, plural, save, weight } from '../ui.ts';
import { sortable } from './drag.ts';
import { join } from './join.ts';
import { parsePages, ranges } from './plan.ts';
import { LockedError, closePdf, drawPage, mayChange, openPdf } from './view.ts';

const TURN = 'M14.6 9.6A5.7 5.7 0 1 1 13 5M13.4 1.6V5.2H9.8';
const CROSS = 'M4.5 4.5l9 9M13.5 4.5l-9 9';
const UP = 'M9 15V3.4M4 8.2l5-5 5 5';
const DOWN = 'M9 3v11.6M4 9.8l5 5 5-5';

// A longer file shows only its first pages until someone wants to see them all.
const MANY = 12;
const FEW = 6;
// The size of a small picture on the screen
const WIDE = 124;
const TALL = 168;

// Where a page comes from: an opened PDF, or a photo that has become one
interface Source {
  blob: Blob | null;
  password?: string;
  doc?: PDFDocumentProxy | null;
}
// A leaf is a page of an opened file. photo and from: what it was before.
interface Leaf {
  id: number;
  file: Doc;
  index: number;
  source: Source;
  img: HTMLImageElement | null;
  wide: number;
  tall: number;
  photo?: File;
  from?: FormatId;
  failed?: boolean;
}
interface Doc extends Source {
  id: number;
  name: string;
  family: FamilyId;
  size: number;
  status: 'opening' | 'locked' | 'ready' | 'failed';
  error: string;
  leaves: Leaf[];
  open: boolean; // show all of its pages
  photos?: boolean; // not a PDF but a place for photos
  lost: string[]; // photos that could not be read
  secured?: boolean;
  signed?: boolean;
}
interface Page {
  leaf: Leaf;
  turn: number;
}
interface Entry {
  file: Doc;
  pages: Page[];
}

// What is on the page, from top to bottom. These lists are replaced and never
// changed, so that Undo can go back to an older one.
let list: Entry[] = [];
let past: Entry[][] = [];
let saved: { name: string; size: number } | null = null;
let saving = false;
let trouble = '';
let folder = '';
let nextId = 1;
const queue: Leaf[] = []; // photos that still have to become pages
const photos = { all: 0, done: 0, lanes: 0 };

let render = () => {};
let settings: () => PdfSettings = () => ({ paper: 'photo', photos: 'good' });
let dragging = false;

// render: draws the page again. settings: gives the settings of this tool.
export function setUp(options: { render: () => void; settings: () => PdfSettings }) {
  ({ render, settings } = options);
  sortable($('#files'), {
    card: '.page',
    list: '.pages',
    start: () => (dragging = true),
    cancel: () => {
      dragging = false;
      render();
    },
    drop: () => {
      dragging = false;
      dropped();
    },
  });
}
const draw = () => dragging || render();
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/* ---------- Adding files ---------- */

const leafOf = (file: Doc, index: number, more: Partial<Leaf> = {}): Leaf => ({ id: nextId++, file, index, source: file, img: null, wide: 210, tall: 297, ...more });

const docOf = (about: Pick<Doc, 'name' | 'family' | 'size' | 'status'> & Partial<Doc>): Doc => ({ id: nextId++, blob: null, error: '', leaves: [], open: false, lost: [], ...about });

// entries: in the order they should get
export async function add(entries: { file: File; from: FormatId | null; folder: string }[]) {
  folder ||= entries[0]?.folder?.split('/')[0] ?? '';
  past = [];
  saved = null;
  trouble = '';
  const fresh: Entry[] = [];
  for (const { file, from } of entries) {
    if (from === 'pdf') fresh.push({ file: docOf({ name: file.name, family: 'documents', size: file.size, blob: file, status: 'opening' }), pages: [] });
    else if (from && FORMATS[from].family === 'images') {
      // Photos that come one after another share a place in the list.
      let group = fresh.at(-1) ?? list.at(-1);
      if (!group?.file.photos) {
        group = { file: docOf({ name: '', photos: true, family: 'images', size: 0, status: 'ready' }), pages: [] };
        fresh.push(group);
      } else if (!fresh.includes(group)) {
        list = list.slice(0, -1);
        group = { ...group, pages: [...group.pages] };
        fresh.push(group);
      }
      const leaf = leafOf(group.file, 0, { source: { blob: null }, photo: file, from });
      group.file.leaves.push(leaf);
      group.file.size += file.size;
      group.pages.push({ leaf, turn: 0 });
      queue.push(leaf);
      photos.all++;
    } else fresh.push({ file: docOf({ name: file.name, family: from ? FORMATS[from].family : 'documents', size: file.size, status: 'failed', error: 'Only PDFs and photos can be used here.' }), pages: [] });
  }
  list = [...list, ...fresh];
  draw();
  develop();
  for (const { file } of fresh) if (file.status === 'opening') await open(file);
}

async function open(file: Doc, password?: string) {
  if (!file.blob) return;
  file.status = 'opening';
  file.error = '';
  draw();
  try {
    const doc = await openPdf(file.blob, password);
    if (!list.some((e) => e.file === file)) return closePdf(doc); // removed meanwhile
    if (!(await mayChange(doc))) {
      closePdf(doc);
      throw new Error('The author of this PDF does not allow changes, so its pages cannot be used here.');
    }
    const { info } = (await doc.getMetadata().catch(() => ({ info: {} }))) as { info: { EncryptFilterName?: string; IsSignaturesPresent?: boolean } };
    Object.assign(file, { doc, password, status: 'ready', secured: Boolean(info.EncryptFilterName), signed: Boolean(info.IsSignaturesPresent) });
    file.leaves = Array.from({ length: doc.numPages }, (_, i) => leafOf(file, i));
    past = [];
    list = list.map((e) => (e.file === file ? { file, pages: file.leaves.map((leaf) => ({ leaf, turn: 0 })) } : e));
  } catch (e) {
    const locked = e instanceof LockedError;
    file.status = locked ? 'locked' : 'failed';
    file.error = locked && !password ? '' : messageOf(e);
  }
  draw();
}

// Turns photos into pages, a few at a time.
function develop() {
  while (photos.lanes < LANES && queue.length) {
    photos.lanes++;
    (async () => {
      for (let leaf = queue.shift(); leaf?.photo && leaf.from; leaf = queue.shift()) {
        const { photo, from } = leaf;
        const { paper, photos: quality } = settings();
        const look: JobSettings = quality === 'full' ? { quality: 96, original: true } : { quality: 84, side: '2500' };
        try {
          const { blob } = await convert(photo, from, 'pdf', { settings: { ...look, paper } });
          leaf.source = { blob };
        } catch (e) {
          console.error(e);
          leaf.failed = true;
          leaf.file.lost.push(photo.name);
          const without = (all: Entry[]) => all.map((x) => ({ ...x, pages: x.pages.filter((p) => !p.leaf.failed) }));
          list = without(list).filter((x) => x.pages.length || !x.file.photos || x.file.lost.length);
          past = past.map(without);
        }
        photos.done++;
        draw();
        see(leaf);
      }
      photos.lanes--;
      if (!photos.lanes) {
        Object.assign(photos, { all: 0, done: 0 });
        rest();
        draw();
      }
    })();
  }
}

// After a change in the settings the photos are made into pages again.
export function restyle() {
  saved = null;
  for (const { file } of list) {
    for (const leaf of file.photos ? file.leaves : []) {
      if (queue.includes(leaf) || leaf.failed) continue;
      Object.assign(leaf, { source: { blob: null }, img: null });
      queue.push(leaf);
      photos.all++;
    }
  }
  develop();
  draw();
}

export function clear() {
  for (const { file } of [...list, ...past.flat()]) {
    closePdf(file.doc);
    file.doc = null;
    for (const leaf of file.leaves) if (leaf.img) URL.revokeObjectURL(leaf.img.src);
  }
  queue.length = 0;
  [list, past, saved, trouble, folder] = [[], [], null, '', ''];
}

/* ---------- Changing the list ---------- */

function change(next: Entry[]) {
  past = [...past, list];
  // A file without pages has nothing left to show.
  list = next.filter((e) => e.pages.length || e.file.status !== 'ready');
  saved = null;
  trouble = '';
  draw();
}

export const canUndo = () => past.length > 0;
export function undo() {
  if (!past.length) return;
  list = past.at(-1)!;
  past = past.slice(0, -1);
  saved = null;
  draw();
}

const onPages = (pages: Page[], fn: (p: Page) => Page[]) => change(list.map((e) => (e.pages.some((p) => pages.includes(p)) ? { ...e, pages: e.pages.flatMap((p) => (pages.includes(p) ? fn(p) : [p])) } : e)));
const turn = (pages: Page[]) => onPages(pages, (p) => [{ ...p, turn: (p.turn + 90) % 360 }]);
const remove = (pages: Page[]) => onPages(pages, () => []);

function moveFile(at: number, by: number) {
  const next = [...list];
  next.splice(at + by, 0, ...next.splice(at, 1));
  change(next);
}

function removeFile(file: Doc) {
  if (file.status === 'ready') change(list.filter((e) => e.file !== file));
  else {
    list = list.filter((e) => e.file !== file);
    draw();
  }
}

// One step to the front or back, also into the file before or after.
function step(page: Page, by: number) {
  const at = list.findIndex((e) => e.pages.includes(page));
  const i = list[at].pages.indexOf(page);
  const next = list.map((e) => ({ ...e, pages: e.pages.filter((p) => p !== page) }));
  if (list[at].pages[i + by]) next[at].pages.splice(i + by, 0, page);
  else if (next[at + by]?.pages.length) by > 0 ? next[at + by].pages.unshift(page) : next[at + by].pages.push(page);
  else return;
  change(next);
}

const visible = ({ file, pages }: Entry) => (file.open || pages.length <= MANY ? pages.length : FEW);

// The cards were moved on the page itself, so read the new order from there.
function dropped() {
  const known = new Map(list.flatMap((e) => e.pages.map((p) => [String(p.leaf.id), p])));
  const next = list.map((e) => {
    const place = document.querySelector(`.pages[data-file="${e.file.id}"]`);
    if (!place) return e;
    const cards = [...place.querySelectorAll<HTMLElement>(':scope > .page')];
    return { ...e, pages: [...cards.map((li) => known.get(li.dataset.leaf ?? '')).filter((p) => p !== undefined), ...e.pages.slice(visible(e))] };
  });
  const order = (all: Entry[]) => all.map((e) => e.pages.map((p) => p.leaf.id).join()).join(' | ');
  if (order(next) === order(list)) draw();
  else change(next);
}

function keep(entry: Entry, indexes: number[]) {
  const { file, pages } = entry;
  const elsewhere = new Set(list.flatMap((e) => (e === entry ? [] : e.pages.map((p) => p.leaf))));
  const own = indexes.map((i) => file.leaves[i]).filter((leaf) => !elsewhere.has(leaf)).map((leaf) => pages.find((p) => p.leaf === leaf) ?? { leaf, turn: 0 });
  change(list.map((e) => (e === entry ? { ...e, pages: [...own, ...pages.filter((p) => p.leaf.file !== file)] } : e)));
}

/* ---------- Saving ---------- */

// The file whose bookmarks, title and password the new PDF gets: a protected
// one if there is any, otherwise the one with the most pages.
function mainFile(): Doc | null {
  const count = new Map<Doc, number>();
  for (const { leaf } of list.flatMap((e) => e.pages)) if (!leaf.photo) count.set(leaf.file, (count.get(leaf.file) ?? 0) + 1);
  const files = [...count.keys()];
  return files.find((f) => f.secured) ?? files.sort((a, b) => count.get(b)! - count.get(a)!)[0] ?? null;
}

function newName() {
  const files = [...new Set(list.flatMap((e) => e.pages.map((p) => p.leaf.file)))];
  const first = files.find((f) => !f.photos);
  if (!first) return `${folder || 'photos'}.pdf`;
  return `${first.name.replace(/\.pdf$/i, '')} - ${files.length > 1 ? 'merged' : 'edited'}.pdf`;
}

async function savePdf() {
  saving = true;
  trouble = '';
  draw();
  try {
    const pages = list.flatMap((e) => e.pages);
    const sources = [...new Set(pages.map((p) => p.leaf.source))];
    const at = new Map(sources.map((s, i) => [s, i]));
    const main = mainFile();
    const blob = await join({
      sources: sources.map((s) => ({ blob: s.blob!, password: s.password })),
      pages: pages.map(({ leaf, turn: t }) => ({ source: at.get(leaf.source)!, index: leaf.index, turn: t })),
      main: main ? at.get(main)! : -1,
    });
    saved = { name: newName(), size: blob.size };
    save({ name: saved.name, blob });
  } catch (e) {
    trouble = messageOf(e);
  }
  saving = false;
  draw();
}

/* ---------- Small pictures of the pages ---------- */

const wanted = new Set<Leaf>();
const shownOn = new WeakMap<Element, Leaf>(); // the leaf of each card
let painting = false;

// Only pages that can be seen are drawn, because a PDF can have thousands.
const eye = new IntersectionObserver((seen) => {
  for (const { target, isIntersecting } of seen) {
    const leaf = shownOn.get(target);
    if (!leaf) continue;
    if (isIntersecting) wanted.add(leaf);
    else wanted.delete(leaf);
  }
  paint();
}, { rootMargin: '500px' });

const cardsOf = (leaf: Leaf) => document.querySelectorAll(`.page[data-leaf="${leaf.id}"]`);
const see = (leaf: Leaf) => cardsOf(leaf).forEach((card) => {
  eye.unobserve(card);
  eye.observe(card);
});

// Photos are opened only for a moment. PDFs stay open.
async function withDoc<T>(leaf: Leaf, use: (doc: PDFDocumentProxy) => Promise<T>): Promise<T> {
  if (leaf.source.doc) return use(leaf.source.doc);
  const doc = await openPdf(leaf.source.blob!);
  try {
    return await use(doc);
  } finally {
    closePdf(doc);
  }
}

async function paint() {
  if (painting) return;
  painting = true;
  for (const leaf of wanted) {
    wanted.delete(leaf);
    if (leaf.img || !leaf.source.blob) continue;
    const { source } = leaf;
    try {
      const scale = Math.min(2, Math.max(1, devicePixelRatio));
      const canvas = await withDoc(leaf, (doc) => drawPage(doc, leaf.index, TALL * scale, TALL * scale));
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      if (!blob) throw new Error('This page could not be drawn.');
      if (leaf.source !== source) continue; // the settings have changed meanwhile
      leaf.img = h('img', { src: URL.createObjectURL(blob), alt: '', draggable: 'false' });
      [leaf.wide, leaf.tall] = [canvas.width, canvas.height];
    } catch (e) {
      console.error(e);
      leaf.img = h('img', { alt: '', class: 'blank' });
    }
    const page = list.flatMap((e) => e.pages).find((p) => p.leaf === leaf);
    if (page) cardsOf(leaf).forEach((card) => card.querySelector('.sheet')?.replaceWith(sheet(page)));
  }
  painting = false;
}

// The page as it will look, turned if need be
function sheet({ leaf, turn: t }: Page) {
  const [w, tall] = t % 180 ? [leaf.tall, leaf.wide] : [leaf.wide, leaf.tall];
  const k = Math.min(WIDE / w, TALL / tall);
  const box = h('span', { class: leaf.img ? 'sheet' : 'sheet waiting', style: `width:${leaf.wide * k}px;height:${leaf.tall * k}px;transform:rotate(${t}deg)` });
  if (leaf.img) box.append(leaf.img);
  return box;
}

/* ---------- What the page shows ---------- */

export const busy = () => saving || photos.lanes > 0 || list.some((e) => e.file.status === 'opening');
export const items = () => list.map(({ file }) => file);

export interface Summary {
  heading: string;
  sub: string;
  button?: string;
  act?: () => void;
}

export function summary(): Summary {
  const pages = list.reduce((n, e) => n + e.pages.length, 0);
  const locked = list.some((e) => e.file.status === 'locked');
  if (saving) return { heading: 'Saving', sub: 'Putting the pages together.' };
  if (photos.lanes) return { heading: photos.all === 1 ? 'Getting the photo ready' : `Getting photos ready, ${Math.min(photos.all, photos.done + 1)} of ${photos.all}`, sub: 'You can already change the order.' };
  if (list.some((e) => e.file.status === 'opening')) return { heading: 'Opening', sub: 'Big files can take a few seconds.' };
  if (!pages) return locked ? { heading: 'This PDF is locked', sub: 'Dotto can open it if you know the password.' } : { heading: 'That did not work', sub: 'Try another file.' };
  if (trouble) return { heading: 'That did not work', sub: trouble, button: 'Try again', act: savePdf };
  if (saved) return { heading: 'PDF saved', sub: `${saved.name}, ${weight(saved.size)}`, button: 'Save again', act: savePdf };
  const files = list.filter((e) => e.pages.length).length;
  return {
    heading: files > 1 ? `${plural(files)}, ${plural(pages, 'page')}` : plural(pages, 'page'),
    sub: locked ? 'The locked PDF is left out until you open it.' : files > 1 ? 'They go into one PDF, from top to bottom. Drag pages to change the order.' : pages > 1 ? 'Drag pages to change the order, or add more files.' : 'Add more files to put them together.',
    button: 'Save PDF',
    act: savePdf,
  };
}

const round = (path: string, text: string, key: string, onclick: () => void, more = {}) => h('button', { type: 'button', class: 'round', 'aria-label': text, title: text, 'data-key': key, 'data-still': true, onclick, ...more }, icon(path));
const nameOf = (leaf: Leaf) => (leaf.photo ? leaf.photo.name : `page ${leaf.index + 1} of ${leaf.file.name}`);

function pageCard(page: Page, i: number) {
  const { leaf } = page;
  const name = nameOf(leaf);
  const card = h('li', { class: 'page', 'data-leaf': leaf.id },
    h('button', { type: 'button', class: 'leaf', title: name, 'aria-label': `Look at ${name}`, 'data-key': `leaf-${leaf.id}`, onclick: () => showLeaf(page) }, sheet(page)),
    h('div', { class: 'page-line' },
      h('span', { class: 'mono small' }, leaf.photo ? i + 1 : leaf.index + 1),
      round(TURN, `Turn ${name}`, `turn-${leaf.id}`, () => turn([page])),
      round(CROSS, `Delete ${name}`, `delete-${leaf.id}`, () => remove([page]))));
  shownOn.set(card, leaf);
  if (!leaf.img) eye.observe(card);
  return card;
}

function keepField(entry: Entry) {
  const { file, pages } = entry;
  const own = pages.filter((p) => p.leaf.file === file).map((p) => p.leaf.index);
  const all = own.length === file.leaves.length && own.every((n, i) => n === i);
  const n = file.leaves.length;
  return h('label', { class: 'keep' }, 'Pages to keep',
    h('input', {
      type: 'text', value: all ? '' : ranges(own), placeholder: 'All', autocomplete: 'off', 'data-key': `keep-${file.id}`, title: `For example 1-3, ${n}`,
      oninput: (e) => e.target.setCustomValidity(''),
      onchange: (e) => {
        const text = e.target.value.trim();
        const wish = text ? parsePages(text, n) : file.leaves.map((_, i) => i);
        if (wish) return keep(entry, wish);
        e.target.setCustomValidity(`Use page numbers from 1 to ${n}, for example 1-3, ${n}`);
        e.target.reportValidity();
      },
    }));
}

const unlock = (file: Doc) => h('form', {
  class: 'unlock',
  onsubmit: (e) => {
    e.preventDefault();
    open(file, String(new FormData(e.target).get('password')));
  },
}, h('label', {}, 'It is locked. Enter its password:', h('input', { type: 'password', name: 'password', autocomplete: 'off', required: true, 'data-key': `password-${file.id}` })),
h('button', { type: 'submit', class: 'dark' }, 'Open'));

function notes(file: Doc): string[] {
  const out: string[] = [];
  if (file.lost.length) out.push(`${file.lost.length === 1 ? 'This photo' : 'These photos'} could not be read: ${file.lost.slice(0, 5).join(', ')}${file.lost.length > 5 ? ` and ${file.lost.length - 5} more` : ''}.`);
  if (file.signed) out.push('This PDF has a digital signature. It will not be valid in the new file.');
  if (file.password && mainFile() === file) out.push('The new PDF opens with the same password.');
  return out;
}

export function rows() {
  eye.disconnect();
  return list.map((entry, at) => {
    const { file, pages } = entry;
    const ready = file.status === 'ready';
    const name = file.photos ? plural(file.leaves.filter((l) => !l.failed).length, 'photo') : file.name;
    const detail = { opening: 'Opening…', locked: 'Locked with a password', failed: weight(file.size), ready: file.photos ? weight(file.size) : `${plural(pages.length, 'page')}, ${weight(file.size)}` }[file.status];
    const shown = visible(entry);
    return h('li', { class: `pdf ${file.status}` },
      h('div', { class: 'line' },
        h('div', { class: 'who' }, art(file.family), h('div', { class: 'names' }, h('div', { class: 'name' }, name), h('div', { class: 'mono small' }, detail))),
        ready && !file.photos && file.leaves.length > 2 && keepField(entry),
        ready && h('div', { class: 'moves' },
          pages.length > 1 && round(TURN, `Turn all pages of ${name}`, `turnall-${file.id}`, () => turn(pages)),
          list.length > 1 && round(UP, `Move ${name} up`, `up-${file.id}`, () => moveFile(at, -1), { disabled: at === 0 }),
          list.length > 1 && round(DOWN, `Move ${name} down`, `down-${file.id}`, () => moveFile(at, 1), { disabled: at === list.length - 1 })),
        h('button', { type: 'button', class: 'outline', 'aria-label': `Remove ${name} from the list`, onclick: () => removeFile(file) }, 'Remove')),
      file.status === 'locked' && unlock(file),
      file.error && h('p', { class: 'problem' }, file.error),
      notes(file).map((text) => h('p', { class: 'note' }, text)),
      pages.length > 0 && h('ol', { class: 'pages', 'data-file': file.id }, pages.slice(0, shown).map(pageCard)),
      pages.length > MANY && h('button', { type: 'button', class: 'outline all-pages', 'data-key': `all-${file.id}`, onclick: () => { file.open = !file.open; draw(); } }, file.open ? 'Show fewer' : `Show all ${pages.length} pages`));
  });
}

/* ---------- One page, large ---------- */

let opened: Leaf | null = null;
const leafDialog = $<HTMLDialogElement>('#leaf');

const around = () => {
  const pages = list.flatMap((e) => e.pages);
  return { pages, at: pages.findIndex((p) => p.leaf === opened) };
};

function showLeaf(page: Page) {
  opened = page.leaf;
  leafDialog.showModal();
  drawLeaf();
}

async function drawLeaf() {
  const { pages, at } = around();
  if (at < 0) return leafDialog.close();
  const page = pages[at];
  $('#leaf-name').textContent = nameOf(page.leaf).replace(/^p/, 'P');
  $('#leaf-place').textContent = `Page ${at + 1} of ${pages.length} in the new PDF`;
  for (const id of ['back', 'earlier']) $<HTMLButtonElement>(`#leaf-${id}`).disabled = at === 0;
  for (const id of ['next', 'later']) $<HTMLButtonElement>(`#leaf-${id}`).disabled = at === pages.length - 1;
  const view = $('#leaf-view');
  if (!page.leaf.source.blob) return view.replaceChildren(h('p', {}, 'This photo is still being prepared.'));
  const scale = Math.min(2, devicePixelRatio);
  try {
    const canvas = await withDoc(page.leaf, (doc) => drawPage(doc, page.leaf.index, (view.clientWidth - 8) * scale, (view.clientHeight - 8) * scale, page.turn));
    // Someone may have gone on to another page in the meantime.
    const now = around();
    if (now.pages[now.at] !== page) return;
    canvas.style.width = `${canvas.width / scale}px`;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', $('#leaf-name').textContent ?? '');
    view.replaceChildren(canvas);
  } catch (e) {
    console.error(e);
    view.replaceChildren(h('p', {}, 'This page could not be drawn.'));
  }
}

function go(by: number) {
  const { pages, at } = around();
  if (!pages[at + by]) return;
  opened = pages[at + by].leaf;
  drawLeaf();
}

const here = (fn: (page: Page, pages: Page[], at: number) => void) => () => {
  const { pages, at } = around();
  if (pages[at]) fn(pages[at], pages, at);
  drawLeaf();
};

$('#leaf-back').addEventListener('click', () => go(-1));
$('#leaf-next').addEventListener('click', () => go(1));
$('#leaf-turn').addEventListener('click', here((page) => turn([page])));
$('#leaf-earlier').addEventListener('click', here((page) => step(page, -1)));
$('#leaf-later').addEventListener('click', here((page) => step(page, 1)));
$('#leaf-delete').addEventListener('click', here((page, pages, at) => {
  opened = (pages[at + 1] ?? pages[at - 1])?.leaf ?? null;
  remove([page]);
}));
$('#leaf-close').addEventListener('click', () => leafDialog.close());
leafDialog.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') go(-1);
  if (e.key === 'ArrowRight') go(1);
});
leafDialog.addEventListener('close', () => {
  const key = opened && `leaf-${opened.id}`;
  opened = null;
  $('#leaf-view').replaceChildren();
  document.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus();
});
