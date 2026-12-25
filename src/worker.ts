// Conversions run here, away from the page, so it never freezes.
import { FORMATS } from './formats.ts';
import { passOn } from './guard.ts';
import type { Answer, Job, Made, Report } from './types.ts';

passOn();

const answer = (message: Answer) => self.postMessage(message);

self.onmessage = async ({ data: job }: MessageEvent<Job>) => {
  try {
    const report: Report = (progress) => answer({ id: job.id, progress });
    const { family } = FORMATS[job.from];
    // An animated GIF that should keep moving is treated like a video.
    const moving = job.from === 'gif' && !job.cut && ['gif', 'webp', 'mp4', 'webm'].includes(job.to);
    let files: Made[];
    if (job.from === 'pdf') files = await (await import('./pdf/smaller.ts')).shrinkPdf(job, report);
    else if (family === 'data') files = await (await import('./data/index.ts')).convertData(job);
    else if (family === 'images' && !moving) files = await (await import('./image/index.ts')).convertImage(job, report);
    else files = await (await import('./media/index.ts')).convertMedia(job, report);
    if (files.some((f) => !f.bytes?.length)) throw new Error('Your browser could not save this format.');
    answer({ id: job.id, files });
  } catch (e) {
    console.error(e);
    answer({ id: job.id, error: friendly(e) });
  }
};

function friendly(e: unknown): string {
  // Not everything that packages throw is an Error.
  const { name = '', message: m = String(e) } = (e ?? {}) as Partial<Error>;
  if (/memory|allocation|array length|too large|out of bounds/i.test(m)) return 'This file is too large for your browser.';
  if (name === 'InvalidStateError' || name === 'EncodingError' || /could not be decoded|decod/i.test(m)) return 'This file could not be read. It may be damaged.';
  if (name === 'TypeError' || name === 'RangeError' || name === 'RuntimeError') return 'This file could not be read. It may be damaged.';
  return m;
}
