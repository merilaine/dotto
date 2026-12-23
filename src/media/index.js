import { FORMATS } from '../formats.js';

const FAST_IN = ['hevc', 'mp4', 'mov', 'm4v', '3gp', 'webm', 'mkv', 'ts'];
const FAST_OUT = { mp4: ['avc', 'aac'], mov: ['avc', 'aac'], mkv: ['avc', 'aac'], webm: ['vp9', 'opus'] };

// A video that gets smaller should end up at this share of its old size, at most.
const SHARE = { small: 0.6, tiny: 0.35 };
// Up to this many dots in all its frames, ffmpeg is quick enough and makes
// smaller files than the graphics card: about 20 seconds of 720p.
const SHORT = 600_000_000;

const percent = (p) => `${Math.floor(p * 100)}%`;

// The fast way: the browser's own video engine, which can use the graphics
// card. Tracks that already fit are copied without losing quality.
// Returns null when the browser cannot do this conversion.
async function convertFast(file, from, to, size, report) {
  if (!FAST_IN.includes(from) || !FAST_OUT[to]) return null;
  const mb = await import('mediabunny');
  const [videoCodec, audioCodec] = FAST_OUT[to];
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
    const limit = Math.max(150_000, (old - 100_000) * (SHARE[size] ?? (from === 'hevc' ? 2 : 1.3)));
    // The shorter side counts, so upright phone videos keep their shape.
    const [w, h] = [track.displayWidth, track.displayHeight];
    const k = size === 'best' ? 1 : Math.min(1, LEVEL[size].height / Math.min(w, h));
    const even = (n) => Math.round((n * k) / 2) * 2;
    const usual = even(w) * even(h) * averagePacketRate * { best: 0.14, small: 0.08, tiny: 0.05 }[size];
    const target = new mb.BufferTarget();
    const Format = { mp4: mb.Mp4OutputFormat, mov: mb.MovOutputFormat, mkv: mb.MkvOutputFormat, webm: mb.WebMOutputFormat }[to];
    let canvas = null;
    const sound = await input.getPrimaryAudioTrack();
    // Asking for a quality means encoding again, so leave it out where a copy will do.
    const copyVideo = size === 'best' && !hdr && (await track.getCodec()) === videoCodec;
    const copySound = size !== 'tiny' && sound && (await sound.getCodec()) === audioCodec;
    const conversion = await mb.Conversion.init({
      input,
      output: new mb.Output({ format: new Format(), target }),
      tracks: 'primary',
      video: {
        codec: videoCodec,
        ...(!copyVideo && { quality: new mb.Quality({ bitrate: Math.round(Math.min(limit, usual)) }) }),
        ...(size !== 'best' && { forceTranscode: true }),
        ...(k < 1 && { width: even(w), height: even(h), fit: 'fill' }),
        // Phones record HDR, which looks grey on ordinary screens. Drawing each
        // frame on a normal canvas lets the browser fix the colours.
        ...(hdr && {
          forceTranscode: true,
          allowTransformationMetadata: false,
          process: (sample) => {
            canvas ??= new OffscreenCanvas(even(w), even(h));
            sample.draw(canvas.getContext('2d'), 0, 0, canvas.width, canvas.height);
            return canvas;
          },
        }),
      },
      audio: { codec: audioCodec, ...(!copySound && { quality: new mb.Quality({ bitrate: { best: 192_000, small: 128_000, tiny: 80_000 }[size] }) }), ...(size === 'tiny' && { forceTranscode: true }) },
      showWarnings: false,
    });
    const lost = conversion.discardedTracks.filter((t) => t.reason !== 'discarded_by_user' && t.reason !== 'not_primary');
    if (!conversion.isValid || lost.some((t) => t.track.type === 'video' || t.track.type === 'audio')) return null;
    conversion.onProgress = (p) => report(`Converting: ${percent(p)}`);
    await conversion.execute();
    return new Uint8Array(target.buffer);
  } catch (e) {
    console.warn('The fast way did not work, using ffmpeg.', e);
    return null;
  } finally {
    input.dispose?.();
  }
}

// Quality for each file size. crf: lower is better. height: of the picture.
const LEVEL = {
  best: { crf: '22', height: 1080, mpeg4: '4', vpx: ['12', '4M'], mp3: ['-q:a', '2'], rate: '192k', ogg: '6', gif: { fps: 15, width: 640, colours: 256, lossy: 30 }, webp: '80' },
  small: { crf: '28', height: 1080, mpeg4: '8', vpx: ['24', '1500k'], mp3: ['-b:a', '128k'], rate: '128k', ogg: '3', gif: { fps: 12, width: 480, colours: 128, lossy: 80 }, webp: '65' },
  tiny: { crf: '31', height: 720, mpeg4: '14', vpx: ['34', '700k'], mp3: ['-b:a', '80k'], rate: '80k', ogg: '0', gif: { fps: 8, width: 320, colours: 64, lossy: 120 }, webp: '45' },
};

function videoArgs(to, level) {
  const x264 = ['-c:v', 'libx264', '-preset', level === LEVEL.best ? 'ultrafast' : 'veryfast', '-crf', level.crf, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', level.rate];
  if (to === 'mp4' || to === 'mov') return [...x264, '-movflags', '+faststart'];
  if (to === 'mkv') return x264;
  if (to === 'avi') return ['-c:v', 'mpeg4', '-q:v', level.mpeg4, '-pix_fmt', 'yuv420p', '-c:a', 'libmp3lame', '-b:a', level.rate];
  return ['-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-crf', level.vpx[0], '-b:v', level.vpx[1], '-pix_fmt', 'yuv420p', '-c:a', 'libvorbis', '-q:a', level.ogg];
}

function audioArgs(to, level) {
  return {
    mp3: ['-c:a', 'libmp3lame', ...level.mp3, '-id3v2_version', '3'],
    wav: ['-c:a', 'pcm_s16le'],
    flac: ['-c:a', 'flac'],
    ogg: ['-c:a', 'libvorbis', '-q:a', level.ogg],
    m4a: ['-c:a', 'aac', '-b:a', level.rate, '-movflags', '+faststart'],
    aac: ['-c:a', 'aac', '-b:a', level.rate],
    opus: ['-c:a', 'libopus', '-b:a', level === LEVEL.best ? '128k' : level === LEVEL.small ? '80k' : '48k', '-ar', '48000'],
    aiff: ['-c:a', 'pcm_s16be'],
  }[to];
}

// Removes a little detail that the eye hardly sees, which GIF files are bad at.
async function squeezeGif(bytes, lossy) {
  try {
    globalThis.Element ??= class {}; // gifsicle asks for it, but workers have no page
    const { default: gifsicle } = await import('gifsicle-wasm-browser');
    const work = gifsicle.run({ input: [{ file: new Blob([bytes]), name: 'a.gif' }], command: [`-O3 --lossy=${lossy} a.gif -o /out/b.gif`] });
    const late = new Promise((_, reject) => setTimeout(() => reject(new Error('gifsicle did not answer')), 90_000));
    const [file] = await Promise.race([work, late]);
    const smaller = new Uint8Array(await file.arrayBuffer());
    return smaller.length && smaller.length < bytes.length ? smaller : bytes;
  } catch (e) {
    console.warn('The GIF was not made smaller.', e);
    return bytes;
  }
}

export async function convertMedia({ from, to, file, size = 'best', clip = null }, report) {
  const done = (bytes) => [{ name: '', bytes }];
  const level = LEVEL[size];
  const fast = await convertFast(file, from, to, size, report);
  if (fast) return done(fast);

  report('Getting ready…');
  const { ffmpeg, describe } = await import('./ffmpeg.js');
  const ext = FORMATS[from].ext[0];
  const out = `out.${to}`;

  const audio = audioArgs(to, level);
  if (audio) {
    report('Converting…');
    const sound = { args: ['-map', '0:a:0', '-vn', ...audio], out };
    // Songs often carry their cover as a picture. Keep it where the format can.
    const cover = { args: ['-map', '0:a:0', '-map', '0:v:0', '-c:v', 'copy', '-disposition:v:0', 'attached_pic', ...audio], out };
    const attempts = FORMATS[from].family === 'audio' && size !== 'tiny' && ['mp3', 'flac', 'm4a'].includes(to) ? [cover, sound] : [sound];
    return done(await ffmpeg(file, ext, attempts, { onProgress: (p) => report(`Converting: ${percent(p)}`) }));
  }

  const info = await describe(file, ext);
  if (!info.video && !info.audio) throw new Error('This file could not be read. It may be damaged.');
  if (!info.video) throw new Error('There is no video in this file. Try saving it as MP3.');
  const colours = info.hdr ? 'scale=in_color_matrix=bt2020:in_range=tv,format=gbrp10le,lut3d=file=/hdr.cube,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709' : 'null';
  const extra = info.hdr ? { '/hdr.cube': (await import('./hdr.js')).colourTable(info.hdr) } : {};

  if (to === 'gif' || to === 'webp') {
    const before = clip ? ['-ss', String(clip.start), '-t', String(clip.length)] : [];
    const options = { limit: clip?.length, extra, onProgress: (p) => report(`Converting: ${percent(p)}`) };
    const { fps, width, colours: count, lossy } = level.gif;
    // A GIF keeps its own speed. From a video, fewer pictures a second are enough.
    const pace = from === 'gif' ? 'null' : `fps=${fps}`;
    const still = size === 'best' || from === 'gif' ? 'null' : 'hqdn3d=3:2:6:6'; // calms the noise that makes files heavy
    const small = `scale='min(${width},iw)':-2:flags=lanczos`;
    if (to === 'webp') {
      const args = ['-map', '0:v:0', '-vf', from === 'gif' ? `scale='min(${size === 'tiny' ? 480 : 1280},iw)':-1` : `${pace},${small},${colours}`, '-c:v', 'libwebp_anim', '-q:v', level.webp, '-loop', '0', '-an'];
      return done(await ffmpeg(file, ext, [{ before, args, out }], options));
    }
    if (from === 'gif' && size !== 'tiny') return done(await squeezeGif(new Uint8Array(await file.arrayBuffer()), lossy));
    const filter = `[0:v:0]${still},${pace},${small},${colours},split[a][b];[a]palettegen=max_colors=${count}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=${size === 'best' ? 4 : 5}:diff_mode=rectangle`;
    const gif = await ffmpeg(file, ext, [{ before, args: ['-filter_complex', filter, '-an'], out }], options);
    report('Making it lighter…');
    return done(await squeezeGif(gif, lossy));
  }

  const settings = videoArgs(to, level);
  if (settings.includes('ultrafast') && info.dots * info.seconds < SHORT) settings[settings.indexOf('ultrafast')] = 'veryfast';
  if (from !== 'gif' && info.seconds && settings.includes('libx264')) {
    const share = SHARE[size] ?? (from === 'hevc' ? 2 : 1.5);
    const limit = Math.round(Math.max(size === 'best' ? 1000 : 150, ((file.size * 8) / info.seconds / 1000 - 100) * share));
    settings.push('-maxrate', `${limit}k`, '-bufsize', `${limit * 2}k`);
  }
  const slow = (p) => report(from === 'gif' || size !== 'best' ? `Converting: ${percent(p)}` : `Converting: ${percent(p)}. Your browser cannot use the fast way for this video, so it takes longer.`);
  slow(0);
  // 4K is far too slow without the graphics card, so make it 1080p.
  const h = level.height;
  const fit = info.height > h ? `scale='if(gt(iw,ih),-2,${h})':'if(gt(iw,ih),${h},-2)',` : '';
  if (from === 'gif' && to === 'mp4') settings.splice(settings.indexOf('-preset') + 1, 3, 'medium', '-crf', String(Number(level.crf) + 4)); // short, so there is time for a smaller file
  const args = ['-map', '0:v:0', '-map', '0:a:0?', '-vf', `${fit}${colours},scale=trunc(iw/2)*2:trunc(ih/2)*2`, ...settings];
  return done(await ffmpeg(file, ext, [{ args, out }], { extra, onProgress: slow }));
}
