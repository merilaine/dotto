import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import { PAGES } from './pages/list.ts';
import { makeHome, makePage, makeSitemap } from './pages/make.ts';

// Where the website will be. Search engines and chats need the full address.
// GitHub tells it while publishing, so it is right for a copy of Dotto too.
const [owner, name] = (process.env.GITHUB_REPOSITORY ?? 'merilaine/dotto').split('/');
const SITE = `https://${owner.toLowerCase()}.github.io/${name}/`;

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

// Pages such as heic-to-jpg/, see pages/list.ts.
function pages(): Plugin {
  return {
    name: 'pages',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? '').split('?')[0];
        const page = PAGES.find((p) => path === `/${p.path}/` || path === `/${p.path}`);
        if (!page) return next();
        if (!path.endsWith('/')) return res.writeHead(302, { Location: `${path}/` }).end();
        const html = makePage(readFileSync(join(server.config.root, 'index.html'), 'utf8'), page, SITE);
        res.setHeader('Content-Type', 'text/html');
        res.end(await server.transformIndexHtml(`${path}index.html`, html));
      });
    },
    // While somebody works on Dotto. The finished website is made below.
    transformIndexHtml: { order: 'pre', handler: (html, { server }) => (server && html.includes('<!--links-->') ? makeHome(html, SITE) : html) },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const home = bundle['index.html'];
        if (home?.type !== 'asset') return;
        const html = String(home.source);
        home.source = makeHome(html, SITE);
        for (const page of PAGES) this.emitFile({ type: 'asset', fileName: `${page.path}/index.html`, source: makePage(html, page, SITE) });
        this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: makeSitemap(SITE) });
      },
    },
  };
}

export default defineConfig({
  // Relative paths, so the site works at any address, including GitHub Pages.
  base: './',
  plugins: [pdfParts(), pages()],
  worker: { format: 'es' },
  // These packages load their own .wasm files and must not be pre-bundled.
  optimizeDeps: {
    exclude: ['@jsquash/avif', '@jsquash/jpeg', '@jsquash/jxl', '@jsquash/webp', 'onnxruntime-web', '@ffmpeg/core', 'libraw-wasm'],
    // Prepared at start. Otherwise "npm run dev" reloads in the middle of the first conversion.
    include: ['@e965/xlsx', '@mediabunny/aac-encoder', '@neslinesli93/qpdf-wasm', 'ag-psd', 'fast-xml-parser', 'fflate', 'gifenc', 'gifsicle-wasm-browser', 'libheif-js/wasm-bundle', 'mediabunny', 'pdf-lib', 'pdfjs-dist/legacy/build/pdf.mjs', 'utif2', 'yaml'],
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
