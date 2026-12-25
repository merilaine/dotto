import type { VideoSample } from 'mediabunny';
import { timeLeft } from './time.ts';
import { FORMATS, type FormatId } from '../formats.ts';
import type { Bytes, Job, JobSettings, Look, Made, Report, Size } from '../types.ts';
import type { Attempt } from './ffmpeg.ts';

const FAST_IN: FormatId[] = ['hevc', 'mp4', 'mov', 'm4v', '3gp', 'webm', 'mkv', 'ts'];
const FAST_OUT: Partial<Record<FormatId, ['avc' | 'vp9', 'aac' | 'opus']>> = { mp4: ['avc', 'aac'], mov: ['avc', 'aac'], mkv: ['avc', 'aac'], webm: ['vp9', 'opus'] };

// A video that gets smaller should end up at this share of its old size, at most.
const SHARE: Partial<Record<Size, number>> = { small: 0.6, tiny: 0.35 };
// The video quality someone chose in "Make smaller". dots: bits for each dot
// when the graphics card does the work. crf and vpx: the same for ffmpeg.
interface Style {
  share: number;
  dots: number;
  crf: string;
  vpx: [string, string];
}
const LOOK: Partial<Record<Look, Style>> = {
  high: { share: 0.8, dots: 0.1, crf: '23', vpx: ['14', '3500k'] },
  medium: { share: 0.6, dots: 0.06, crf: '28', vpx: ['24', '1500k'] },
  low: { share: 0.4, dots: 0.035, crf: '33', vpx: ['36', '700k'] },
  lowest: { share: 0.25, dots: 0.018, crf: '38', vpx: ['48', '350k'] },
};
// Up to this many dots in all its frames, ffmpeg is quick enough and makes
// smaller files than the graphics card: about 20 seconds of 720p.
const SHORT = 600_000_000;

const percent = (p: number) => `${Math.floor(p * 100)}%`;

// Tells how far it is and, once that can be judged, how long it still takes.
function progress(report: Report, more = '') {
  const start = performance.now();
  return (p: number) => {
    const gone = (performance.now() - start) / 1000;
    const left = p > 0.02 && gone > 4 ? timeLeft((gone / p) * (1 - p)) : '';
    report([`Converting: ${percent(p)}`, left, more].filter(Boolean).join('. '));
  };
}

// The fast way: the browser's own video engine, which can use the graphics
// card. Tracks that already fit are copied without losing quality.
// Returns null when the browser cannot do this conversion.
async function convertFast(file: File, from: FormatId, to: FormatId, size: Size, settings: JobSettings, plan: Plan, report: Report): Promise<Bytes | null> {
  const codecs = FAST_OUT[to];
  if (!FAST_IN.includes(from) || !codecs) return null;
  const mb = await import('mediabunny');
  const [videoCodec, audioCodec] = codecs;
  if (audioCodec === 'aac' && !(await mb.canEncodeAudio('aac'))) {
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
    registerAacEncoder();
  }
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const hdr = await track.hasHighDynamicRange();
    const seconds = await input.computeDuration();
    const { averagePacketRate } = await track.computePacketStats(100);
    if (size !== 'best' && track.displayWidth * track.displayHeight * averagePacketRate * seconds < SHORT) return null;
    // Do not use many more bits than the old file did, or it would grow for nothing.
    const old = (file.size * 8) / seconds;
    // HEVC needs about half the bits of the older formats.
    const look = settings.look && LOOK[settings.look];
    const limit = Math.max(150_000, (old - 100_000) * (look?.share ?? SHARE[size] ?? (from === 'hevc' ? 2 : 1.3)));
    const budget = plan(seconds, track.displayWidth, track.displayHeight, averagePacketRate);
    // The shorter side counts, so upright phone videos keep their shape.
    const [w, h] = [track.displayWidth, track.displayHeight];
    const k = Math.min(1, (budget?.height ?? Math.min(size === 'best' || look ? Infinity : LEVEL[size].height, Number(settings.height) || Infinity)) / Math.min(w, h));
    const even = (n: number) => Math.round((n * k) / 2) * 2;
    // Twice as many pictures a second look alike, so they do not need twice the bits.
    const rate = size === 'best' ? averagePacketRate : Math.min(averagePacketRate, 30 + Math.max(0, averagePacketRate - 30) * 0.4);
    const usual = even(w) * even(h) * rate * (look?.dots ?? { best: 0.14, small: 0.07, tiny: 0.05 }[size]);
    const target = new mb.BufferTarget();
    const Format = to === 'webm' ? mb.WebMOutputFormat : to === 'mkv' ? mb.MkvOutputFormat : to === 'mov' ? mb.MovOutputFormat : mb.Mp4OutputFormat;
    let canvas: OffscreenCanvas | null = null;
    const sound = await input.getPrimaryAudioTrack();
    // Asking for a quality means encoding again, so leave it out where a copy will do.
    const copyVideo = size === 'best' && !hdr && k === 1 && (await track.getCodec()) === videoCodec;
    const copySound = size !== 'tiny' && !budget && sound && (await sound.getCodec()) === audioCodec;
    const conversion = await mb.Conversion.init({
      input,
      output: new mb.Output({ format: new Format(), target }),
      tracks: 'primary',
      video: {
        codec: videoCodec,
        ...(!copyVideo && { quality: new mb.Quality({ bitrate: budget ? budget.video * 1000 : Math.round(Math.min(limit, usual)) }) }),
        ...(size !== 'best' && { forceTranscode: true }),
        ...(k < 1 && { width: even(w), height: even(h), fit: 'fill' }),
        // Phones record HDR, which looks grey on ordinary screens. Drawing each
        // frame on a normal canvas lets the browser fix the colours.
        ...(hdr && {
          forceTranscode: true,
          allowTransformationMetadata: false,
          process: (sample: VideoSample) => {
            canvas ??= new OffscreenCanvas(even(w), even(h));
            sample.draw(canvas.getContext('2d')!, 0, 0, canvas.width, canvas.height);
            return canvas;
          },
        }),
      },
      audio: settings.mute ? { discard: true } : { codec: audioCodec, ...(!copySound && { quality: new mb.Quality({ bitrate: budget ? budget.audio * 1000 : { best: 192_000, small: 128_000, tiny: 80_000 }[size] }) }), ...(!copySound && { forceTranscode: true }) },
      showWarnings: false,
    });
    const lost = conversion.discardedTracks.filter((t) => t.reason !== 'discarded_by_user');
    if (!conversion.isValid || lost.some((t) => t.track.type === 'video' || t.track.type === 'audio')) {
      console.warn('The fast way cannot be used:', lost.map((t) => `${t.track.type}: ${t.reason}`).join(', '));
      return null;
    }
    conversion.onProgress = progress(report);
    await conversion.execute();
    return new Uint8Array(target.buffer!);
  } catch (e) {
    console.warn('The fast way did not work, using ffmpeg.', e);
    return null;
  } finally {
    input.dispose?.();
  }
}

// Quality for each file size. crf: lower is better. height: of the picture.
interface Level {
  name: Size;
  crf: string;
  height: number;
  mpeg4: string;
  vpx: [string, string];
  mp3: [string, string];
  rate: string;
  ogg: string;
  gif: { fps: number; width: number; colours: number; lossy: number };
  webp: string;
}
const LEVEL: Record<Size, Level> = {
  best: { name: 'best', crf: '22', height: 1080, mpeg4: '4', vpx: ['12', '4M'], mp3: ['-q:a', '2'], rate: '192k', ogg: '6', gif: { fps: 15, width: 640, colours: 256, lossy: 30 }, webp: '80' },
  small: { name: 'small', crf: '28', height: 1080, mpeg4: '8', vpx: ['24', '1500k'], mp3: ['-b:a', '128k'], rate: '128k', ogg: '3', gif: { fps: 12, width: 480, colours: 128, lossy: 80 }, webp: '65' },
  tiny: { name: 'tiny', crf: '31', height: 720, mpeg4: '14', vpx: ['34', '700k'], mp3: ['-b:a', '80k'], rate: '80k', ogg: '0', gif: { fps: 8, width: 320, colours: 64, lossy: 120 }, webp: '45' },
};

function videoArgs(to: FormatId, level: Level): string[] {
  const x264 = ['-c:v', 'libx264', '-preset', level.name === 'best' ? 'ultrafast' : 'veryfast', '-crf', level.crf, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', level.rate];
  if (to === 'mp4' || to === 'mov') return [...x264, '-movflags', '+faststart'];
  if (to === 'mkv') return x264;
  if (to === 'avi') return ['-c:v', 'mpeg4', '-q:v', level.mpeg4, '-pix_fmt', 'yuv420p', '-c:a', 'libmp3lame', '-b:a', level.rate];
  return ['-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-crf', level.vpx[0], '-b:v', level.vpx[1], '-pix_fmt', 'yuv420p', '-c:a', 'libvorbis', '-q:a', level.ogg];
}

// Undefined for formats that are not music.
function audioArgs(to: FormatId, level: Level, kbps = 0): string[] | undefined {
  if (kbps) level = { ...level, mp3: ['-b:a', `${kbps}k`], rate: `${kbps}k` };
  const opus = kbps ? `${Math.min(256, kbps)}k` : level.name === 'best' ? '128k' : level.name === 'small' ? '80k' : '48k';
  const args: Partial<Record<FormatId, string[]>> = {
    mp3: ['-c:a', 'libmp3lame', ...level.mp3, '-id3v2_version', '3'],
    wav: ['-c:a', 'pcm_s16le'],
    flac: ['-c:a', 'flac'],
    ogg: ['-c:a', 'libvorbis', ...(kbps ? ['-b:a', `${Math.max(48, kbps)}k`] : ['-q:a', level.ogg])],
    m4a: ['-c:a', 'aac', '-b:a', level.rate, '-movflags', '+faststart'],
    aac: ['-c:a', 'aac', '-b:a', level.rate],
    opus: ['-c:a', 'libopus', '-b:a', opus, '-ar', '48000'],
    aiff: ['-c:a', 'pcm_s16be'],
  };
  return args[to];
}

// Removes a little detail that the eye hardly sees, which GIF files are bad at.
async function squeezeGif(bytes: Bytes, lossy: number): Promise<Bytes> {
  try {
    globalThis.Element ??= class {} as typeof Element; // gifsicle asks for it, but workers have no page
    const { default: gifsicle } = await import('gifsicle-wasm-browser');
    const work = gifsicle.run({ input: [{ file: new Blob([bytes]), name: 'a.gif' }], command: [`-O3 --lossy=${lossy} a.gif -o /out/b.gif`] });
    const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('gifsicle did not answer')), 90_000));
    const [file] = await Promise.race([work, late]);
    const smaller = new Uint8Array(await file.arrayBuffer());
    return smaller.length && smaller.length < bytes.length ? smaller : bytes;
  } catch (e) {
    console.warn('The GIF was not made smaller.', e);
    return bytes;
  }
}

// Shares out the allowed bytes over the length of a video. A small budget also
// needs a smaller picture, or it would turn into blocks.
interface Budget {
  video: number;
  audio: number;
  height: number;
}
type Plan = (seconds: number, width: number, height: number, rate: number) => Budget | null;
function makePlan(limit: number, settings: JobSettings): Plan {
  return (seconds, width, height, rate) => {
    if (!limit || !seconds) return null;
    const total = (limit * 8 * 0.96) / seconds / 1000;
    const audio = settings.mute ? 0 : Math.round(Math.min(128, Math.max(32, total * 0.12)));
    const video = Math.round(total - audio - 4);
    if (video < 40) throw new Error('This video is too long to fit under that size. Allow more MB, or remove the sound in the settings.');
    const short = Math.min(width, height);
    const heights = [1080, 720, 540, 480, 360, 240].filter((h) => h < short && h <= (Number(settings.height) || Infinity));
    const top = Math.min(short, Number(settings.height) || Infinity);
    const enough = (h: number) => (video * 1000) / (width * height * (h / short) ** 2 * rate) >= 0.03;
    return { video, audio, height: [top, ...heights].find(enough) ?? 240 };
  };
}

// With a limit: measure the result, and go lower when it is still too big.
export async function convertMedia(job: Job, report: Report): Promise<Made[]> {
  const { to } = job;
  const { limit } = job.settings;
  if (!limit) return [{ name: '', bytes: await once(job, 0, {}, report) }];
  let bytes: Bytes = new Uint8Array();
  if (['gif', 'webp'].includes(to)) {
    const steps: Step[] = [{ size: 'small' }, { size: 'tiny' }, { size: 'tiny', width: 240 }, { size: 'tiny', width: 160 }];
    for (const step of steps) {
      bytes = await once({ ...job, size: step.size ?? job.size }, 0, step, report);
      if (bytes.length <= limit) break;
    }
    return [{ name: '', bytes }];
  }
  for (let i = 0, aim = limit; i < 3; i++) {
    bytes = await once(job, aim, {}, report);
    if (bytes.length <= limit) break;
    aim *= (limit / bytes.length) * 0.94;
  }
  return [{ name: '', bytes }];
}

interface Step {
  size?: Size;
  width?: number;
}
async function once({ from, to, file, size, clip, settings }: Job, aim: number, step: Step, report: Report): Promise<Bytes> {
  if (!file) throw new Error('This file could not be opened. It may have been moved or deleted.');
  const look = settings.look && LOOK[settings.look];
  const level: Level = { ...LEVEL[size], ...(look && { crf: look.crf, vpx: look.vpx }) };
  const plan = makePlan(aim, settings);
  const fast = await convertFast(file, from, to, size, settings, plan, report);
  if (fast) return fast;

  report('Getting ready…');
  const { ffmpeg, describe } = await import('./ffmpeg.ts');
  const ext = FORMATS[from].ext[0];
  const out = `out.${to}`;

  if (audioArgs(to, level)) {
    report('Converting…');
    let kbps = Number(settings.rate) || 0;
    if (aim) kbps = Math.round(Math.min(320, Math.max(24, (aim * 8 * 0.97) / ((await describe(file, ext)).seconds || 1) / 1000)));
    const audio = audioArgs(to, level, kbps) ?? [];
    const sound: Attempt = { args: ['-map', '0:a:0', '-vn', ...audio], out };
    // Songs often carry their cover as a picture. Keep it where the format can.
    const cover: Attempt = { args: ['-map', '0:a:0', '-map', '0:v:0', '-c:v', 'copy', '-disposition:v:0', 'attached_pic', ...audio], out };
    const attempts = FORMATS[from].family === 'audio' && size !== 'tiny' && !aim && ['mp3', 'flac', 'm4a'].includes(to) ? [cover, sound] : [sound];
    return ffmpeg(file, ext, attempts, { onProgress: progress(report) });
  }

  const info = await describe(file, ext);
  if (!info.video && !info.audio) throw new Error('This file could not be read. It may be damaged.');
  if (!info.video) throw new Error('There is no video in this file. Try saving it as MP3.');
  const colours = info.hdr ? 'scale=in_color_matrix=bt2020:in_range=tv,format=gbrp10le,lut3d=file=/hdr.cube,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709' : 'null';
  const extra: Record<string, Bytes> = info.hdr ? { '/hdr.cube': (await import('./hdr.ts')).colourTable(info.hdr) } : {};

  if (to === 'gif' || to === 'webp') {
    const before = clip ? ['-ss', String(clip.start), '-t', String(clip.length)] : [];
    const options = { limit: clip?.length, extra, onProgress: progress(report) };
    const { fps, colours: count, lossy } = level.gif;
    const width = step.width ?? level.gif.width;
    // A GIF keeps its own speed. From a video, fewer pictures a second are enough.
    const pace = from === 'gif' ? 'null' : `fps=${fps}`;
    const still = size === 'best' || from === 'gif' ? 'null' : 'hqdn3d=3:2:6:6'; // calms the noise that makes files heavy
    const small = `scale='min(${width},iw)':-2:flags=lanczos`;
    if (to === 'webp') {
      const args = ['-map', '0:v:0', '-vf', from === 'gif' ? `scale='min(${step.width ?? (size === 'tiny' ? 480 : 1280)},iw)':-1` : `${pace},${small},${colours}`, '-c:v', 'libwebp_anim', '-q:v', level.webp, '-loop', '0', '-an'];
      return ffmpeg(file, ext, [{ before, args, out }], options);
    }
    if (from === 'gif' && size !== 'tiny') return squeezeGif(new Uint8Array(await file.arrayBuffer()), lossy);
    const filter = `[0:v:0]${still},${pace},${small},${colours},split[a][b];[a]palettegen=max_colors=${count}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=${size === 'best' ? 4 : 5}:diff_mode=rectangle`;
    const gif = await ffmpeg(file, ext, [{ before, args: ['-filter_complex', filter, '-an'], out }], options);
    report('Making it lighter…');
    return squeezeGif(gif, lossy);
  }

  const how = videoArgs(to, level);
  const budget = plan(info.seconds, info.width, info.tall, info.rate);
  if (how.includes('ultrafast') && info.dots * info.seconds < SHORT) how[how.indexOf('ultrafast')] = 'veryfast';
  if (budget) {
    // Aim for a number of bits instead of a quality.
    for (const name of ['-crf', '-q:v', '-b:v', '-b:a', '-q:a']) if (how.includes(name)) how.splice(how.indexOf(name), 2);
    how.push('-b:v', `${budget.video}k`, '-maxrate', `${Math.round(budget.video * 1.3)}k`, '-bufsize', `${budget.video * 2}k`, '-b:a', `${Math.max(48, budget.audio)}k`);
  } else if (from !== 'gif' && info.seconds && how.includes('libx264')) {
    const share = look?.share ?? SHARE[size] ?? (from === 'hevc' ? 2 : 1.5);
    const limit = Math.round(Math.max(size === 'best' ? 1000 : 150, ((file.size * 8) / info.seconds / 1000 - 100) * share));
    how.push('-maxrate', `${limit}k`, '-bufsize', `${limit * 2}k`);
  }
  // Short videos come here by choice, long ones only when the fast way failed.
  const forced = from !== 'gif' && (size === 'best' || info.dots * info.seconds >= SHORT);
  const slow = progress(report, forced ? 'This browser needs longer for this video, but it is working' : '');
  slow(0);
  // 4K is far too slow without the graphics card, so make it 1080p.
  const h = budget?.height ?? Math.min(level.height, Number(settings.height) || Infinity);
  const fit = info.height > h ? `scale='if(gt(iw,ih),-2,${h})':'if(gt(iw,ih),${h},-2)',` : '';
  if (from === 'gif' && to === 'mp4' && !budget) how.splice(how.indexOf('-preset') + 1, 3, 'medium', '-crf', String(Number(level.crf) + 4)); // short, so there is time for a smaller file
  const args = ['-map', '0:v:0', ...(settings.mute ? ['-an'] : ['-map', '0:a:0?']), '-vf', `${fit}${colours},scale=trunc(iw/2)*2:trunc(ih/2)*2`, ...how];
  return ffmpeg(file, ext, [{ args, out }], { extra, onProgress: slow });
}
