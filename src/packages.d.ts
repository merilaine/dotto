// Some packages come without a description for TypeScript. These are the parts
// of them that Dotto uses.

declare module 'libheif-js/wasm-bundle' {
  interface HeifImage {
    get_width(): number;
    get_height(): number;
    display(target: ImageData, done: (ok: ImageData | null) => void): void;
    free(): void;
  }
  const libheif: { HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] } };
  export default libheif;
}

declare module 'gifenc' {
  type Format = 'rgb565' | 'rgb444' | 'rgba4444';
  type Palette = number[][];
  interface Encoder {
    writeFrame(index: Uint8Array, width: number, height: number, options: { palette: Palette; transparent?: boolean; transparentIndex?: number }): void;
    finish(): void;
    bytes(): Uint8Array<ArrayBuffer>;
  }
  export function GIFEncoder(): Encoder;
  export function quantize(pixels: Uint8ClampedArray, colours: number, options: { format: Format; oneBitAlpha?: boolean }): Palette;
  export function applyPalette(pixels: Uint8ClampedArray, palette: Palette, format: Format): Uint8Array;
  const all: { quantize: typeof quantize };
  export default all;
}

declare module 'gifsicle-wasm-browser' {
  const gifsicle: { run(job: { input: { file: Blob; name: string }[]; command: string[] }): Promise<File[]> };
  export default gifsicle;
}

declare module '@ffmpeg/core' {
  export interface Core {
    FS: {
      filesystems: { WORKERFS: object };
      mkdir(path: string): void;
      mount(kind: object, options: { files: File[] }, path: string): void;
      unmount(path: string): void;
      writeFile(path: string, bytes: Uint8Array): void;
      readFile(path: string): Uint8Array<ArrayBuffer>;
      unlink(path: string): void;
    };
    setLogger(log: (line: { message: string }) => void): void;
    exec(...args: string[]): number;
    reset(): void;
  }
  export default function createCore(options: { mainScriptUrlOrBlob: string }): Promise<Core>;
}
