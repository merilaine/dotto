// What people can adjust in each tool. The page builds its controls from this
// list. for: kinds of files the setting matters for. off: the normal value.

import type { AllSettings, FamilyId, ToolName } from './types.ts';

type Options = [id: string, text: string][];

const SIDES: Options = [['0', 'Keep the size'], ['4096', '4096 pixels'], ['2048', '2048 pixels'], ['1280', '1280 pixels'], ['800', '800 pixels']];
const HEIGHTS: Options = [['0', 'Keep the size'], ['1080', '1080p'], ['720', '720p'], ['480', '480p']];

type Value = string | number | boolean;

interface Common {
  id: string;
  for: FamilyId[];
  label: string;
  hint?: string;
  when?: (s: Record<string, Value>) => boolean;
}
export type Field = Common & (
  | { kind: 'choice'; options: Options; off: string }
  | { kind: 'range'; min: number; max: number; step: number; off: number }
  | { kind: 'number'; min: number; max: number; placeholder: string; off: '' }
  | { kind: 'switch'; off: boolean }
  | { kind: 'colour'; off: string }
);

export const SETTINGS: Record<ToolName, Field[]> = {
  convert: [
    { id: 'quality', for: ['images'], kind: 'range', label: 'Photo quality', min: 30, max: 100, step: 5, off: 90, hint: 'For JPG, WebP, AVIF and JXL. Lower means a smaller file.' },
    { id: 'side', for: ['images'], kind: 'choice', label: 'Longest side of photos', options: SIDES, off: '0' },
    { id: 'video', for: ['video'], kind: 'choice', label: 'Video quality', options: [['best', 'Best'], ['small', 'Good, smaller file'], ['tiny', 'Low, smallest file']], off: 'best' },
    { id: 'height', for: ['video'], kind: 'choice', label: 'Video size', options: HEIGHTS, off: '0' },
    { id: 'rate', for: ['audio', 'video'], kind: 'choice', label: 'Sound quality', options: [['0', 'Automatic'], ['320', '320 kbps, best'], ['192', '192 kbps'], ['128', '128 kbps'], ['64', '64 kbps, for speech']], off: '0', hint: 'When saving as MP3, M4A, OGG, AAC or OPUS.' },
    { id: 'mute', for: ['video'], kind: 'switch', label: 'Remove the sound from videos', off: false },
    { id: 'separator', for: ['data'], kind: 'choice', label: 'Columns in CSV files', options: [[',', 'Separated by commas'], [';', 'Separated by semicolons']], off: ',', hint: 'Excel in many European countries expects semicolons.' },
  ],
  background: [
    { id: 'background', for: ['images'], kind: 'choice', label: 'New background', options: [['none', 'See-through'], ['white', 'White'], ['black', 'Black'], ['colour', 'Own colour']], off: 'none' },
    { id: 'colour', for: ['images'], kind: 'colour', label: 'Colour', off: '#ff8a70', when: (s) => s.background === 'colour' },
    { id: 'edges', for: ['images'], kind: 'choice', label: 'Edges', options: [['soft', 'Soft'], ['normal', 'Normal'], ['sharp', 'Sharp']], off: 'normal', hint: 'Sharp helps when a shadow of the old background is left.' },
    { id: 'crop', for: ['images'], kind: 'switch', label: 'Cut off the empty space around', off: false },
  ],
  smaller: [
    { id: 'limit', for: ['images', 'video', 'audio', 'documents'], kind: 'number', label: 'Fit under, in MB', min: 0.05, max: 4000, off: '', placeholder: 'No limit', hint: 'For example 10 for chats or 25 for email.' },
    { id: 'look', for: ['video'], kind: 'choice', label: 'Video quality', options: [['auto', 'Automatic'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low'], ['lowest', 'Very low']], off: 'auto', hint: 'Lower means a smaller file. The size of the picture stays.', when: (s) => !s.limit },
    { id: 'format', for: ['images'], kind: 'choice', label: 'Save photos as', options: [['same', 'Same format'], ['jpg', 'JPG'], ['webp', 'WebP, smaller'], ['avif', 'AVIF, smallest']], off: 'same' },
    { id: 'side', for: ['images'], kind: 'choice', label: 'Longest side of photos', options: SIDES, off: '0' },
    { id: 'height', for: ['video'], kind: 'choice', label: 'Video size', options: HEIGHTS, off: '0' },
    { id: 'mute', for: ['video'], kind: 'switch', label: 'Remove the sound from videos', off: false },
  ],
  pdf: [
    { id: 'paper', for: ['images'], kind: 'choice', label: 'Pages for photos', options: [['photo', 'Shaped like the photo'], ['a4', 'A4 with a white edge'], ['letter', 'US Letter with a white edge']], off: 'photo' },
    { id: 'photos', for: ['images'], kind: 'choice', label: 'Quality of photos', options: [['good', 'Good, smaller file'], ['full', 'Original quality']], off: 'good', hint: 'Good is enough for reading and printing.' },
  ],
};

const KEY = 'dotto-settings';

const fits = (field: Field, value: unknown): value is Value => {
  if (field.kind === 'switch') return typeof value === 'boolean';
  if (field.kind === 'choice') return field.options.some(([id]) => id === value);
  if (field.kind === 'colour') return /^#[0-9a-f]{6}$/i.test(String(value));
  if (field.kind === 'number' && value === '') return true;
  return typeof value === 'number' && value >= field.min && value <= field.max;
};

// The list above and the types in src/types.ts describe the same settings.
export const normal = <T extends ToolName>(tool: T) => Object.fromEntries(SETTINGS[tool].map((f) => [f.id, f.off])) as unknown as AllSettings[T];

// The browser remembers the choices for the next visit, if it may.
export function loadSettings(): AllSettings {
  let saved: Record<string, Record<string, unknown> | undefined> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch {
    // Nothing saved, or storage is switched off.
  }
  return Object.fromEntries(
    Object.entries(SETTINGS).map(([tool, fields]) => [
      tool,
      Object.fromEntries(fields.map((f) => {
        const value = saved[tool]?.[f.id];
        return [f.id, fits(f, value) ? value : f.off];
      })),
    ]),
  ) as unknown as AllSettings;
}

export function saveSettings(all: AllSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // They then last until the page is closed.
  }
}

export const plainValues = (values: object) => values as Record<string, Value>;

export function changed<T extends ToolName>(tool: T, values: AllSettings[T]): number {
  const all = plainValues(values);
  return SETTINGS[tool].filter((f) => all[f.id] !== f.off && (!f.when || f.when(all))).length;
}
