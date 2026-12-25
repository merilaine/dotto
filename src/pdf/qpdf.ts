// qpdf, the program that writes the PDFs. The types that come with it leave out
// some parts that Dotto needs, so they are described here.
import createQpdf from '@neslinesli93/qpdf-wasm';
import type { Bytes } from '../types.ts';

export interface Qpdf {
  WORKERFS: object;
  FS: {
    mkdir(path: string): void;
    mount(kind: object, options: { blobs: { name: string; data: Blob }[] }, path: string): void;
    writeFile(path: string, data: string | Uint8Array): void;
    readFile(path: string): Bytes;
    unlink(path: string): void;
  };
  callMain(args: string[]): number; // gives 0 when all went well
}

export const startQpdf = createQpdf as unknown as (options: { noInitialRun: boolean; locateFile?: () => string }) => Promise<Qpdf>;
