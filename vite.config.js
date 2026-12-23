import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths, so the site works at any address, including GitHub Pages.
  base: './',
  worker: { format: 'es' },
  // These packages load their own .wasm files and must not be pre-bundled.
  optimizeDeps: {
    exclude: ['@jsquash/avif', '@jsquash/jpeg', '@jsquash/jxl', '@jsquash/webp', 'onnxruntime-web', '@ffmpeg/core', 'libraw-wasm'],
    // Prepared at start. Otherwise "npm run dev" reloads in the middle of the first conversion.
    include: ['@e965/xlsx', '@mediabunny/aac-encoder', 'ag-psd', 'fast-xml-parser', 'fflate', 'gifenc', 'gifsicle-wasm-browser', 'libheif-js/wasm-bundle', 'mediabunny', 'pdf-lib', 'utif2', 'yaml'],
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
