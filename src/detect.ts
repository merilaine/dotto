import { FORMATS, formatFromName, type FormatId } from './formats.ts';

// Phones and websites often save files with the wrong extension, so look
// at the first bytes of the file before trusting its name.
export function sniff(bytes: Uint8Array): FormatId | null {
  const b = bytes;
  const text = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  const starts = (...sig: number[]) => sig.every((v, i) => b[i] === v);
  if (starts(0xff, 0xd8, 0xff)) return 'jpg';
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (text(0, 4) === 'GIF8') return 'gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp';
  if (text(4, 8) === 'ftyp') {
    const brand = text(8, 12);
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'].includes(brand)) return 'heic';
    if (brand === 'mif1' || brand === 'msf1') return text(16, 40).includes('avif') ? 'avif' : 'heic';
    if (brand === 'crx ') return 'cr3';
    if (brand === 'M4A ' || brand === 'M4B ') return 'm4a';
    if (brand === 'qt  ') return 'mov';
    if (brand.startsWith('3g')) return '3gp';
    return 'mp4';
  }
  if (starts(0x49, 0x49, 0x2a, 0) || starts(0x4d, 0x4d, 0, 0x2a)) return 'tiff';
  if (text(0, 4) === '8BPS') return 'psd';
  if (text(0, 4) === 'qoif') return 'qoi';
  if (starts(0xff, 0x0a) || (starts(0, 0, 0, 0x0c) && text(4, 8) === 'JXL ')) return 'jxl';
  if (starts(0, 0, 1, 0) && b[4] + b[5] > 0) return 'ico';
  if (text(0, 2) === 'BM' && b[6] === 0 && b[7] === 0) return 'bmp';
  if (/^P[36]\s/.test(text(0, 3))) return 'ppm';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return 'wav';
  if (text(0, 4) === 'RIFF' && text(8, 11) === 'AVI') return 'avi';
  if (text(0, 4) === 'fLaC') return 'flac';
  if (text(0, 3) === 'ID3') return 'mp3';
  if (starts(0x1a, 0x45, 0xdf, 0xa3)) return text(16, 60).includes('webm') ? 'webm' : 'mkv';
  if (text(0, 3) === 'FLV') return 'flv';
  if (/%PDF-\d/.test(text(0, 64))) return 'pdf';
  return null;
}

// Walks through the blocks of an MP4 or MOV file to its table of contents,
// which names the kind of video inside. It is often at the very end.
async function isHevc(file: File): Promise<boolean> {
  for (let at = 0, n = 0; at + 16 <= file.size && n < 200; n++) {
    const b = new DataView(await file.slice(at, at + 16).arrayBuffer());
    let size = b.getUint32(0);
    if (size === 1) size = Number(b.getBigUint64(8));
    if (size === 0) size = file.size - at;
    if (size < 8) return false;
    if (b.getUint32(4) === 0x6d6f6f76) {
      const text = new TextDecoder('latin1').decode(await file.slice(at, at + size).arrayBuffer());
      return /stsd[\s\S]{12}(hvc1|hev1|dvh1|dvhe)/.test(text);
    }
    at += size;
  }
  return false;
}

export async function detect(file: File): Promise<FormatId | null> {
  const byName = formatFromName(file.name);
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const byBytes = sniff(head);
  // Video and sound files often share a beginning, so there the name decides.
  // Camera photos such as .dng or .nef start like a TIFF.
  const media = (id: FormatId | null) => id !== null && ['video', 'audio'].includes(FORMATS[id].family);
  const nameWins = (media(byBytes) && media(byName)) || (byName && FORMATS[byName].raw);
  let id = nameWins ? byName : (byBytes ?? byName);
  if (id && ['mp4', 'mov', 'm4v', '3gp'].includes(id) && (await isHevc(file))) id = 'hevc';
  return id && FORMATS[id].read ? id : null;
}
