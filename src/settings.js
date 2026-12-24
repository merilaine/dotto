// What people can adjust in each tool. The page builds its controls from this
// list. for: kinds of files the setting matters for. off: the normal value.

const SIDES = [['0', 'Keep the size'], ['4096', '4096 pixels'], ['2048', '2048 pixels'], ['1280', '1280 pixels'], ['800', '800 pixels']];
const HEIGHTS = [['0', 'Keep the size'], ['1080', '1080p'], ['720', '720p'], ['480', '480p']];

export const SETTINGS = {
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
    { id: 'limit', for: ['images', 'video', 'audio'], kind: 'number', label: 'Fit under, in MB', min: 0.05, max: 4000, off: '', placeholder: 'No limit', hint: 'For example 10 for chats or 25 for email.' },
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

const fits = (field, value) => {
  if (field.kind === 'switch') return typeof value === 'boolean';
  if (field.kind === 'choice') return field.options.some(([id]) => id === value);
  if (field.kind === 'colour') return /^#[0-9a-f]{6}$/i.test(value);
  if (field.kind === 'number' && value === '') return true;
  return typeof value === 'number' && value >= field.min && value <= field.max;
};

export const normal = (tool) => Object.fromEntries(SETTINGS[tool].map((f) => [f.id, f.off]));

// The browser remembers the choices for the next visit, if it may.
export function loadSettings() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY)) ?? {};
  } catch {
    // Nothing saved, or storage is switched off.
  }
  return Object.fromEntries(
    Object.keys(SETTINGS).map((tool) => [
      tool,
      Object.fromEntries(SETTINGS[tool].map((f) => [f.id, fits(f, saved[tool]?.[f.id]) ? saved[tool][f.id] : f.off])),
    ]),
  );
}

export function saveSettings(all) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // They then last until the page is closed.
  }
}

export const changed = (tool, values) => SETTINGS[tool].filter((f) => values[f.id] !== f.off && (!f.when || f.when(values))).length;
