// Conversions run here, away from the page, so it never freezes.
import { FORMATS } from './formats.js';
import { passOn } from './guard.js';

passOn();

self.onmessage = async ({ data: job }) => {
  try {
    const report = (progress) => self.postMessage({ id: job.id, progress });
    const { family } = FORMATS[job.from];
    // An animated GIF that should keep moving is treated like a video.
    const moving = job.from === 'gif' && !job.cut && ['gif', 'webp', 'mp4', 'webm'].includes(job.to);
    let files;
    if (family === 'data') files = await (await import('./data/index.js')).convertData(job);
    else if (family === 'images' && !moving) files = await (await import('./image/index.js')).convertImage(job, report);
    else files = await (await import('./media/index.js')).convertMedia(job, report);
    if (files.some((f) => !f.bytes?.length)) throw new Error('Your browser could not save this format.');
    self.postMessage({ id: job.id, files });
  } catch (e) {
    console.error(e);
    self.postMessage({ id: job.id, error: friendly(e) });
  }
};

function friendly(e) {
  const m = String(e?.message ?? e);
  if (/memory|allocation|array length|too large|out of bounds/i.test(m)) return 'This file is too large for your browser.';
  if (e?.name === 'InvalidStateError' || e?.name === 'EncodingError' || /could not be decoded|decod/i.test(m)) return 'This file could not be read. It may be damaged.';
  if (e?.name === 'TypeError' || e?.name === 'RangeError' || e?.name === 'RuntimeError') return 'This file could not be read. It may be damaged.';
  return m;
}
