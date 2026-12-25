import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';

// The PDF viewer asks for some fonts and decoders by name, and only when a file
// needs them. So they are copied as they are, to the folder "pdf".
const parts = { cmaps: /\.bcmap$/, standard_fonts: /\.(pfb|ttf)$/, iccs: /\.icc$/, wasm: /^(openjpeg|qcms_bg|jbig2)\.wasm$/ };

function pdfParts(): Plugin {
  const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const files = new Map(Object.entries(parts).flatMap(([dir, wanted]) =>
    readdirSync(join(root, dir)).filter((name) => wanted.test(name)).map((name) => [`pdf/${dir}/${name}`, join(root, dir, name)])));
  return {
    name: 'pdf-parts',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = files.get((req.url ?? '').split('?')[0].slice(1));
        if (!path) return next();
        res.setHeader('Content-Type', path.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
        res.end(readFileSync(path));
      });
    },
    generateBundle() {
      if (this.environment.name !== 'client') return;
      for (const [fileName, path] of files) this.emitFile({ type: 'asset', fileName, source: readFileSync(path) });
    },
  };
}

export default defineConfig({
  // Relative paths, so the site works at any address, including GitHub Pages.
  base: './',
  plugins: [pdfParts()],
  worker: { format: 'es' },
  // These packages load their own .wasm files and must not be pre-bundled.
  optimizeDeps: {
    exclude: ['@jsquash/avif', '@jsquash/jpeg', '@jsquash/jxl', '@jsquash/webp', 'onnxruntime-web', '@ffmpeg/core', 'libraw-wasm'],
    // Prepared at start. Otherwise "npm run dev" reloads in the middle of the first conversion.
    include: ['@e965/xlsx', '@mediabunny/aac-encoder', '@neslinesli93/qpdf-wasm', 'ag-psd', 'fast-xml-parser', 'fflate', 'gifenc', 'gifsicle-wasm-browser', 'libheif-js/wasm-bundle', 'mediabunny', 'pdf-lib', 'pdfjs-dist/legacy/build/pdf.mjs', 'utif2', 'yaml'],
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
