// ffmpeg, compiled for the browser. It opens nearly everything, but works on
// the processor alone, so src/media/index.js tries the faster way first.
import createCore from '@ffmpeg/core';
import wasmURL from '@ffmpeg/core/wasm?url';

let core = null;
let log = [];
let onLine = () => {};

async function load() {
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

const seconds = (h, m, s) => Number(h) * 3600 + Number(m) * 60 + Number(s);

// input: a File or Blob, read piece by piece. attempts: lists of arguments,
// tried one after another until one works. Returns the finished file.
export async function ffmpeg(input, ext, attempts, { limit = Infinity, extra = {}, onProgress = () => {} } = {}) {
  const { FS } = await load();
  const name = `input.${ext}`;
  for (const [path, bytes] of Object.entries(extra)) FS.writeFile(path, bytes);
  FS.mount(FS.filesystems.WORKERFS, { files: [new File([input], name)] }, '/in');
  try {
    for (const { before = [], args, out } of attempts) {
      log = [];
      let total = 0;
      onLine = (line) => {
        const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(line);
        if (d) total = Math.min(limit, seconds(...d.slice(1)));
        const t = /time=(\d+):(\d+):([\d.]+)/.exec(line);
        if (t && total) onProgress(Math.min(1, seconds(...t.slice(1)) / total));
      };
      const path = `/out/${out}`;
      let code = 1;
      try {
        code = core.exec('-hide_banner', '-nostats', '-progress', 'pipe:1', '-stats_period', '0.5', ...before, '-i', `/in/${name}`, ...args, path);
        core.reset();
      } catch (e) {
        // After a crash the program cannot be used again.
        console.error(e);
        core = null;
        throw new Error('This file could not be converted. It may be damaged or too large for your browser.');
      }
      let bytes = null;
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
export async function describe(input, ext) {
  const { FS } = await load();
  const name = `input.${ext}`;
  FS.mount(FS.filesystems.WORKERFS, { files: [new File([input], name)] }, '/in');
  try {
    log = [];
    core.exec('-hide_banner', '-i', `/in/${name}`);
    core.reset();
    const text = log.join('\n');
    const video = /Stream #.*?Video: ((?:(?!attached pic).)*)$/m.exec(text)?.[1] ?? '';
    const [width, tall] = /, (\d{2,5})x(\d{2,5})/.exec(video)?.slice(1).map(Number) ?? [0, 0];
    const rate = Number(/([\d.]+) fps/.exec(video)?.[1] ?? 30);
    return {
      hdr: /smpte2084/.test(video) ? 'pq' : /arib-std-b67/.test(video) ? 'hlg' : '',
      width,
      tall,
      rate,
      dots: width * tall * rate, // each second
      height: Math.min(width, tall),
      seconds: seconds(...(/Duration: (\d+):(\d+):([\d.]+)/.exec(text)?.slice(1) ?? [0, 0, 0])),
      video: Boolean(video),
      audio: /Stream #.*Audio:/.test(text),
    };
  } finally {
    FS.unmount('/in');
  }
}
