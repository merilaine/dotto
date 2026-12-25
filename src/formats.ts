// The one list of formats. To add a format, add it here and teach the matching
// converter (src/image, src/data or src/media) to read or write it.

import type { FamilyId, Size } from './types.ts';

export interface Format {
  label: string;
  family: FamilyId;
  mime: string;
  ext: string[];
  read: boolean;
  write: boolean;
  why?: string;
  raw?: boolean; // a photo straight from the camera
  accept?: string[]; // other endings that the file may have
}

const image = (label: string, mime: string, ext: string[], write = true, why?: string): Format => ({ label, family: 'images', mime: `image/${mime}`, ext, read: true, write, why });
const raw = (label: string, ext = [label.toLowerCase()]): Format => ({ label, family: 'images', mime: 'image/x-raw', ext, read: true, write: false, raw: true });
const video = (label: string, mime: string, ext: string[], write = false): Format => ({ label, family: 'video', mime: `video/${mime}`, ext, read: true, write });
const audio = (label: string, mime: string, ext: string[], write = false): Format => ({ label, family: 'audio', mime: `audio/${mime}`, ext, read: true, write });
const data = (label: string, mime: string, ext: string[], why?: string): Format => ({ label, family: 'data', mime, ext, read: true, write: true, why });

const LIST = {
  jpg: image('JPG', 'jpeg', ['jpg', 'jpeg', 'jfif'], true, 'Opens on any device'),
  png: image('PNG', 'png', ['png'], true, 'Keeps full quality'),
  webp: image('WebP', 'webp', ['webp'], true, 'Small, good for websites'),
  heic: image('HEIC', 'heic', ['heic', 'heif', 'hif', 'heics'], false),
  avif: image('AVIF', 'avif', ['avif']),
  gif: image('GIF', 'gif', ['gif']),
  svg: image('SVG', 'svg+xml', ['svg'], false),
  bmp: image('BMP', 'bmp', ['bmp', 'dib']),
  tiff: image('TIFF', 'tiff', ['tiff', 'tif']),
  ico: image('ICO', 'x-icon', ['ico']),
  jxl: image('JXL', 'jxl', ['jxl']),
  psd: image('PSD', 'vnd.adobe.photoshop', ['psd'], false),
  tga: image('TGA', 'x-tga', ['tga']),
  qoi: image('QOI', 'qoi', ['qoi']),
  ppm: image('PPM', 'x-portable-pixmap', ['ppm']),
  // Photos straight from the camera
  dng: raw('DNG'),
  cr2: raw('CR2'),
  cr3: raw('CR3'),
  nef: raw('NEF', ['nef', 'nrw']),
  arw: raw('ARW', ['arw', 'sr2']),
  orf: raw('ORF'),
  rw2: raw('RW2'),
  raf: raw('RAF'),
  pef: raw('PEF'),
  srw: raw('SRW'),
  // Less common pictures
  jp2: image('JP2', 'jp2', ['jp2', 'j2k', 'jpf', 'jpx'], false),
  exr: image('EXR', 'x-exr', ['exr'], false),
  hdr: image('HDR', 'vnd.radiance', ['hdr'], false),
  dds: image('DDS', 'vnd.ms-dds', ['dds'], false),
  pcx: image('PCX', 'x-pcx', ['pcx'], false),
  sgi: image('SGI', 'x-sgi', ['sgi', 'rgb'], false),
  pgm: image('PGM', 'x-portable-graymap', ['pgm'], false),
  pbm: image('PBM', 'x-portable-bitmap', ['pbm'], false),
  // Images can be saved as PDF, and src/pdf reads it.
  pdf: { label: 'PDF', family: 'documents', mime: 'application/pdf', ext: ['pdf'], read: true, write: true, why: 'Easy to print and send' },
  docx: { label: 'DOCX', family: 'documents', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: ['docx'], read: false, write: true, why: 'To edit in Word' },
  txt: { label: 'TXT', family: 'documents', mime: 'text/plain', ext: ['txt'], read: false, write: true, why: 'Only the text' },

  // What phones record: an MP4 or MOV file with HEVC (H.265) video inside.
  // src/detect.ts finds out, because the name of the file does not tell.
  hevc: { ...video('HEVC', 'mp4', ['hevc', 'h265', '265']), accept: ['hevc', 'h265', '265', 'mov', 'mp4', 'm4v'] },
  mp4: video('MP4', 'mp4', ['mp4'], true),
  mov: video('MOV', 'quicktime', ['mov', 'qt'], true),
  webm: video('WebM', 'webm', ['webm'], true),
  mkv: video('MKV', 'x-matroska', ['mkv'], true),
  avi: video('AVI', 'x-msvideo', ['avi'], true),
  m4v: video('M4V', 'x-m4v', ['m4v']),
  '3gp': video('3GP', '3gpp', ['3gp', '3g2']),
  wmv: video('WMV', 'x-ms-wmv', ['wmv', 'asf']),
  flv: video('FLV', 'x-flv', ['flv', 'f4v']),
  mpg: video('MPG', 'mpeg', ['mpg', 'mpeg', 'vob', 'm2v']),
  ts: video('TS', 'mp2t', ['ts', 'mts', 'm2ts']),
  ogv: video('OGV', 'ogg', ['ogv']),

  mp3: audio('MP3', 'mpeg', ['mp3'], true),
  wav: audio('WAV', 'wav', ['wav'], true),
  flac: audio('FLAC', 'flac', ['flac'], true),
  m4a: audio('M4A', 'mp4', ['m4a', 'm4b', 'm4r'], true),
  ogg: audio('OGG', 'ogg', ['ogg', 'oga'], true),
  aac: audio('AAC', 'aac', ['aac'], true),
  opus: audio('OPUS', 'ogg', ['opus'], true),
  aiff: audio('AIFF', 'aiff', ['aiff', 'aif'], true),
  wma: audio('WMA', 'x-ms-wma', ['wma']),
  amr: audio('AMR', 'amr', ['amr', '3ga']),
  ac3: audio('AC3', 'ac3', ['ac3', 'eac3']),
  caf: audio('CAF', 'x-caf', ['caf']),

  csv: data('CSV', 'text/csv', ['csv'], 'Opens in any spreadsheet'),
  xlsx: data('XLSX', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ['xlsx', 'xlsm'], 'For Microsoft Excel'),
  xls: data('XLS', 'application/vnd.ms-excel', ['xls']),
  ods: data('ODS', 'application/vnd.oasis.opendocument.spreadsheet', ['ods'], 'For LibreOffice'),
  tsv: data('TSV', 'text/tab-separated-values', ['tsv', 'tab']),
  json: data('JSON', 'application/json', ['json'], 'For apps and developers'),
  xml: data('XML', 'application/xml', ['xml']),
  yaml: data('YAML', 'application/yaml', ['yaml', 'yml']),
} satisfies Record<string, Format>;

export type FormatId = keyof typeof LIST;
export const FORMATS: Record<FormatId, Format> = LIST;
const IDS = Object.keys(LIST) as FormatId[];

interface Family {
  id: FamilyId;
  label: string;
  popular: [FormatId, FormatId][];
  planned?: string[];
}

export const FAMILIES: Family[] = [
  { id: 'images', label: 'Images', popular: [['heic', 'jpg'], ['png', 'webp'], ['svg', 'png']] },
  { id: 'video', label: 'Video', popular: [['hevc', 'mp4'], ['mp4', 'gif'], ['mp4', 'mp3']] },
  { id: 'audio', label: 'Audio', popular: [['m4a', 'mp3'], ['wav', 'mp3'], ['flac', 'wav']] },
  { id: 'data', label: 'Data', popular: [['xlsx', 'csv'], ['csv', 'xlsx'], ['json', 'csv']] },
  { id: 'documents', label: 'Documents', popular: [['pdf', 'docx'], ['pdf', 'jpg'], ['pdf', 'txt']], planned: ['DOCX', 'TXT', 'MD', 'HTML', 'RTF', 'ODT', 'EPUB', 'TEX', 'RST'] },
];

// Moving pictures: from these a GIF or WebP is a short animation.
export const isAnimation = (from: FormatId, to: FormatId) => ['gif', 'webp'].includes(to) && (FORMATS[from].family === 'video' || from === 'gif');

// GIFs are heavy, so here the size can be chosen while converting.
export const SIZES: [Size, string][] = [['best', 'Best quality'], ['small', 'Smaller'], ['tiny', 'Smallest']];
export const hasSizes = (from: FormatId, to: FormatId) => FORMATS[from].family === 'video' && isAnimation(from, to);

const BEST: Record<FamilyId, FormatId[]> = {
  images: ['jpg', 'png', 'webp', 'pdf'],
  data: ['csv', 'xlsx', 'json', 'ods'],
  video: ['mp4', 'gif', 'mp3', 'webm'],
  audio: ['mp3', 'wav', 'm4a', 'flac'],
  documents: ['docx', 'jpg', 'txt'],
};

// Formats of another family that a file can also become.
const ALSO: Record<FamilyId, FormatId[]> = { images: ['pdf'], video: ['gif', 'webp', 'mp3', 'm4a', 'wav'], audio: [], data: [], documents: ['jpg', 'png'] };
const FROM_GIF: FormatId[] = ['mp4', 'webm'];

const WHY: Partial<Record<FamilyId, Partial<Record<FormatId, string>>>> = {
  video: { mp4: 'Plays almost everywhere', mp3: 'Only the sound', gif: 'Short animation, no sound', webm: 'Small, good for websites' },
  documents: { jpg: 'Every page as a picture' },
  audio: { mp3: 'Plays almost everywhere', wav: 'Best for editing', m4a: 'Small, good on Apple', flac: 'Keeps full quality' },
};

export function why(from: FormatId, to: FormatId): string {
  if (from === 'gif' && to === 'mp4') return 'Many times smaller than a GIF';
  if (from === 'gif' && to === 'webp') return 'Still moves, smaller file';
  return WHY[FORMATS[from].family]?.[to] ?? FORMATS[to].why ?? '';
}

export const readable = IDS.filter((id) => FORMATS[id].read);

export function targetsFor(from: FormatId) {
  const family = FORMATS[from].family;
  const fits = (id: FormatId) => FORMATS[id].family === family || ALSO[family].includes(id) || (from === 'gif' && FROM_GIF.includes(id));
  const all = IDS
    .filter((id) => id !== from && FORMATS[id].write && fits(id))
    .sort((a, b) => Number(FORMATS[b].family === family) - Number(FORMATS[a].family === family));
  const order: FormatId[] = from === 'gif' ? ['mp4', 'webp', 'png'] : BEST[family];
  const best = order.filter((id) => all.includes(id)).slice(0, 3);
  return { all, best, more: all.filter((id) => !best.includes(id)) };
}

// The format a file is saved in to make it smaller: its own where that works.
const SMALLER: Partial<Record<FamilyId, { keep: FormatId[]; other: FormatId }>> = {
  images: { keep: ['jpg', 'png', 'webp', 'avif', 'jxl', 'gif'], other: 'jpg' },
  video: { keep: ['mp4', 'mov', 'webm', 'mkv'], other: 'mp4' },
  audio: { keep: ['mp3', 'm4a', 'ogg', 'aac', 'opus'], other: 'mp3' },
  documents: { keep: ['pdf'], other: 'pdf' },
};

export function smallerFormat(from: FormatId): FormatId | null {
  const rule = SMALLER[FORMATS[from].family];
  if (!rule || from === 'svg') return null;
  return rule.keep.includes(from) ? from : rule.other;
}

export function formatFromName(name: string): FormatId | null {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  return IDS.find((id) => FORMATS[id].ext.includes(ext)) ?? null;
}

export function plannedFamily(name: string): Family | null {
  const ext = name.split('.').pop()!.toUpperCase();
  return FAMILIES.find((f) => f.planned?.some((p) => p.toUpperCase() === ext)) ?? null;
}

// Things a person should know before converting.
export function noteFor(from: FormatId, to: FormatId): string {
  if (from === 'pdf') {
    if (to === 'docx') return 'Text, lists, pictures and simple tables can be edited in Word. A complicated layout may shift, and a scan stays a picture.';
    if (to === 'txt') return '';
    return 'With several pages you get a ZIP with one picture for each page.';
  }
  if (FORMATS[from].family === 'video') {
    if (to === 'gif') return 'GIF files are always heavy. The same clip as WebP is about 3 times smaller, and as MP4 many times smaller.';
    if (to === 'webp') return 'A moving picture without sound. Browsers and many chat apps show it.';
    if (FORMATS[to].family === 'audio') return 'Only the sound is saved.';
    if (from === 'hevc') return 'This is an HEVC (H.265) video, the kind most phones record. The new file uses H.264, which plays almost everywhere.';
    return '';
  }
  if (FORMATS[from].raw) return 'A RAW photo has no finished colours, so they may differ a little from what the camera shows.';
  if (from === 'gif' && !['gif', 'webp', 'mp4', 'webm'].includes(to)) return 'Only the first frame of an animated GIF is converted.';
  if (from === 'gif') return '';
  if (from === 'psd') return 'Layers are merged into one picture.';
  if (['jpg', 'bmp', 'ppm'].includes(to) && !['jpg', 'ppm', 'pgm', 'pbm', 'heic', 'hdr', 'pcx'].includes(from)) return 'Transparent areas become white.';
  if (to === 'ico') return 'Icons are saved in sizes up to 256 pixels.';
  const sheets = ['xlsx', 'xls', 'ods'];
  if (sheets.includes(from) && sheets.includes(to)) return 'Values and formulas are kept. Colours, fonts and charts are not.';
  if (sheets.includes(from) && ['csv', 'tsv'].includes(to)) return 'If there are several sheets, you get one file per sheet in a ZIP.';
  return '';
}
