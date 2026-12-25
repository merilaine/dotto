// ffmpeg, compiled for the browser. It opens nearly everything, but works on
// the processor alone, so src/media/index.ts tries the faster way first.
import createCore, { type Core } from '@ffmpeg/core';
import wasmURL from '@ffmpeg/core/wasm?url';
import type { Bytes } from '../types.ts';
import type { Hdr } from './hdr.ts';

let core: Core | null = null;
let log: string[] = [];
let onLine: (line: string) => void = () => {};

async function load(): Promise<Core> {
  if (core) return core;
  core = await createCore({ mainScriptUrlOrBlob: `x#${btoa(JSON.stringify({ wasmURL: new URL(wasmURL, import.meta.url).href }))}` });
  core.setLogger(({ message }) => {
    // Progress comes as many lines like this. Keep them out of the log.
    if (/^\w+= *\S*\s*$/.test(message)) return onLine(message);
    log.push(message);
    if (log.length > 400) log.splice(0, 200);
    return onLine(message);
  });
  core.FS.mkdir('/in');
  core.FS.mkdir('/out');
  return core;
}

// Reads a time such as 00:01:23.45. Gives 0 when there is none.
const seconds = (found: RegExpExecArray | null) => (found ? Number(found[1]) * 3600 + Number(found[2]) * 60 + Number(found[3]) : 0);

export interface Attempt {
  before?: string[];
  args: string[];
  out: string;
}
interface Options {
  limit?: number;
  extra?: Record<string, Bytes>;
  onProgress?: (part: number) => void;
}

// input: a File or Blob, read piece by piece. attempts: lists of arguments,
// tried one after another until one works. Returns the finished file.
export async function ffmpeg(input: Blob, ext: string, attempts: Attempt[], { limit = Infinity, extra = {}, onProgress = () => {} }: Options = {}): Promise<Bytes> {
  const program = await load();
  const { FS } = program;
  const name = `input.${ext}`;
  for (const [path, bytes] of Object.entries(extra)) FS.writeFile(path, bytes);
  FS.mount(FS.filesystems.WORKERFS, { files: [new File([input], name)] }, '/in');
  try {
    for (const { before = [], args, out } of attempts) {
      log = [];
      let total = 0;
      onLine = (line) => {
        const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(line);
        if (d) total = Math.min(limit, seconds(d));
        const t = /time=(\d+):(\d+):([\d.]+)/.exec(line);
        if (t && total) onProgress(Math.min(1, seconds(t) / total));
      };
      const path = `/out/${out}`;
      let code = 1;
      try {
        code = program.exec('-hide_banner', '-nostats', '-progress', 'pipe:1', '-stats_period', '0.5', ...before, '-i', `/in/${name}`, ...args, path);
        program.reset();
      } catch (e) {
        // After a crash the program cannot be used again.
        console.error(e);
        core = null;
        throw new Error('This file could not be converted. It may be damaged or too large for your browser.');
      }
      let bytes: Bytes | null = null;
      try {
        bytes = FS.readFile(path);
        FS.unlink(path);
      } catch {
        // Nothing was written.
      }
      if (code === 0 && bytes?.length) return bytes;
    }
  } finally {
    onLine = () => {};
    if (core) FS.unmount('/in');
  }
  const text = log.join('\n');
  console.error(text);
  if (/does not contain any stream|matches no streams/.test(text)) throw new Error('There is no sound in this file.');
  throw new Error('This file could not be read. It may be damaged.');
}

// What is inside: codecs, HDR and size.
export interface About {
  hdr: Hdr | '';
  width: number;
  tall: number;
  rate: number;
  dots: number; // in all pictures of a second
  height: number; // the shorter side
  seconds: number;
  video: boolean;
  audio: boolean;
}
export async function describe(input: Blob, ext: string): Promise<About> {
  const program = await load();
  const { FS } = program;
  const name = `input.${ext}`;
  FS.mount(FS.filesystems.WORKERFS, { files: [new File([input], name)] }, '/in');
  try {
    log = [];
    program.exec('-hide_banner', '-i', `/in/${name}`);
    program.reset();
    const text = log.join('\n');
    const video = /Stream #.*?Video: ((?:(?!attached pic).)*)$/m.exec(text)?.[1] ?? '';
    const [width, tall] = /, (\d{2,5})x(\d{2,5})/.exec(video)?.slice(1).map(Number) ?? [0, 0];
    const rate = Number(/([\d.]+) fps/.exec(video)?.[1] ?? 30);
    return {
      hdr: /smpte2084/.test(video) ? 'pq' : /arib-std-b67/.test(video) ? 'hlg' : '',
      width,
      tall,
      rate,
      dots: width * tall * rate,
      height: Math.min(width, tall),
      seconds: seconds(/Duration: (\d+):(\d+):([\d.]+)/.exec(text)),
      video: Boolean(video),
      audio: /Stream #.*Audio:/.test(text),
    };
  } finally {
    FS.unmount('/in');
  }
}
