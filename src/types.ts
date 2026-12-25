// The words that all parts of Dotto share.
import type { FormatId } from './formats.ts';

export type FamilyId = 'images' | 'video' | 'audio' | 'data' | 'documents';
export type ToolName = 'convert' | 'background' | 'smaller' | 'pdf';

// Bytes that belong to this page alone, so they can go into a Blob or a worker.
export type Bytes = Uint8Array<ArrayBuffer>;

// How much a file may lose to become smaller
export type Size = 'best' | 'small' | 'tiny';

// A part of a video, in seconds
export interface Clip {
  start: number;
  length: number;
}

export type Look = 'auto' | 'high' | 'medium' | 'low' | 'lowest';
export type Paper = 'photo' | 'a4' | 'letter';
export type Report = (text: string) => void;

// What people chose in each tool. The page shows the controls from src/settings.ts.
export interface ConvertSettings {
  quality: number;
  side: string;
  video: Size;
  height: string;
  rate: string;
  mute: boolean;
  separator: string;
}
export interface BackgroundSettings {
  background: 'none' | 'white' | 'black' | 'colour';
  colour: string;
  edges: 'soft' | 'normal' | 'sharp';
  crop: boolean;
}
export interface SmallerSettings {
  limit: number | '';
  look: Look;
  format: 'same' | 'jpg' | 'webp' | 'avif';
  side: string;
  height: string;
  mute: boolean;
}
export interface PdfSettings {
  paper: Paper;
  photos: 'good' | 'full';
}
export interface AllSettings {
  convert: ConvertSettings;
  background: BackgroundSettings;
  smaller: SmallerSettings;
  pdf: PdfSettings;
}

// What a converter gets to know. Each one looks only at what it needs.
export interface JobSettings extends Partial<ConvertSettings>, Partial<BackgroundSettings>, Partial<Omit<SmallerSettings, 'side' | 'height' | 'mute'>> {
  paper?: Paper;
  original?: boolean; // put the photo into the PDF exactly as it is
}

// A change made by hand to a cut out picture, see src/image/touch.ts
export type Rgb = [number, number, number];
export type Change =
  | { kind: 'colour'; colour: Rgb; reach: number }
  | { kind: 'erase' | 'back'; size: number; points: [number, number][] };

export interface CutOptions {
  cut?: boolean; // remove the background first
  mask?: Bytes; // the object as found in an earlier run
  logo?: boolean; // keep only the drawing
  changes?: Change[];
  touch?: boolean; // give the pictures to touch up instead
}

// One file on its way to a worker
export interface Job extends CutOptions {
  id: number;
  from: FormatId;
  to: FormatId;
  size: Size;
  clip: Clip | null;
  settings: JobSettings;
  base: string;
  file?: File;
  bytes?: Bytes;
  bitmap?: ImageBitmap;
}

// What a converter gives back. One file can become several.
export interface Made {
  name: string;
  bytes: Bytes;
  preview?: Blob;
  mask?: Bytes;
  note?: string; // something people should know about the file
}

export type Answer =
  | { id: number; progress: string }
  | { id: number; error: string }
  | { id: number; files: Made[] };

export interface Result {
  name: string;
  blob: Blob;
  preview?: Blob;
  previewUrl?: string;
  mask?: Bytes;
  same?: boolean; // the original, because it could not get smaller
  under?: boolean; // it was small enough from the start
  kept?: boolean; // it already had the format
  note?: string;
}
