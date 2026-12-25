// Makes the pages from pages/list.ts out of index.html. It has marks such as
// <!--start--> around the parts that are different on every page.
import { PAGES, type Page } from './list.ts';

const SIGNS: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const safe = (text: string) => text.replace(/[&<>"]/g, (c) => SIGNS[c]);

function put(html: string, name: string, content: string): string {
  const [from, to] = [`<!--${name}-->`, `<!--/${name}-->`];
  const start = html.indexOf(from);
  const end = html.indexOf(to);
  if (start < 0 || end < start) throw new Error(`index.html needs the marks ${from} and ${to}.`);
  return html.slice(0, start) + content + html.slice(end + to.length);
}

const HOME = {
  path: '',
  title: 'Dotto: free file converter',
  description: 'Convert photos, video, music, PDFs and spreadsheets, remove backgrounds and make files smaller. Free, open source, and your files are never uploaded.',
};

// What search engines read, and what chats show under a link
function head({ path, title, description }: Pick<Page, 'path' | 'title' | 'description'>, site: string): string {
  const address = path ? `${site}${path}/` : site;
  const name = path ? `${title} | Dotto` : title;
  return `<title>${safe(name)}</title>
    <meta name="description" content="${safe(description)}" />
    <link rel="canonical" href="${address}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Dotto" />
    <meta property="og:title" content="${safe(title)}" />
    <meta property="og:description" content="${safe(description)}" />
    <meta property="og:url" content="${address}" />
    <meta property="og:image" content="${site}share.jpg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="Dotto. Drop a file. Get the format you need." />
    <meta name="twitter:card" content="summary_large_image" />`;
}

const links = (here: string) => `<nav class="also" aria-label="Quick links">
        <h2>Quick links</h2>
        <ul>
${PAGES.filter((p) => p.path !== here).map((p) => `          <li><a href="./${p.path}/">${safe(p.link)}</a></li>`).join('\n')}
        </ul>
      </nav>`;

const ART = { convert: ['hero', 1043, 984], background: ['cutout', 1000, 620], smaller: ['smaller', 1000, 620], pdf: ['pdf', 1000, 620] } as const;

function start(page: Page): string {
  const [art, width, height] = ART[page.tool];
  return `<h1>${safe(page.heading)}</h1>
      <p class="mono lead">${safe(page.lead)}</p>

      <section class="drop" aria-label="Add files">
        <div class="drop-inner">
          <div class="drop-text">
            <h2>${safe(page.drop)}</h2>
            <div class="choose">
              <button class="cta" data-pick="${page.tool}" type="button">${safe(page.choose)}</button>${page.many ? `
              <button class="outline" data-folder="${page.tool}" type="button">Choose a folder</button>` : ''}
            </div>${page.many ? `
            <p class="hint folder-hint">For a folder your browser may ask about an "upload". Nothing is sent, the files stay on this device.</p>` : ''}
          </div>
          <div class="drop-art ${page.tool}"><img src="./${art}.webp" alt="" width="${width}" height="${height}" /></div>
        </div>
      </section>

      <section class="about" aria-label="Good to know">
${page.parts.map(([heading, text]) => `        <div><h2>${safe(heading)}</h2><p>${safe(text)}</p></div>`).join('\n')}
      </section>`;
}

export function makeHome(html: string, site: string): string {
  html = put(html, 'head', head(HOME, site));
  html = put(html, 'links', links(''));
  return html.replace(/<!--\/?start-->\s*/g, '');
}

export function makePage(html: string, page: Page, site: string): string {
  html = put(html, 'head', head(page, site));
  html = put(html, 'start', start(page));
  html = put(html, 'links', links(page.path));
  // It lies in a folder of its own, so everything else is one step up.
  const choice = page.from ? ` data-from="${page.from.join(' ')}" data-to="${page.to}"` : '';
  return html
    .replace(/<html([^>]*)>/, `<html$1 data-root="../" data-tool="${page.tool}"${choice}>`)
    .replace('class="logo" href="#"', 'class="logo" href="./"')
    .replace(/\b(href|src)="\.\//g, '$1="../');
}

export const makeSitemap = (site: string) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${['', ...PAGES.map((p) => `${p.path}/`)].map((path) => `  <url><loc>${site}${path}</loc></url>`).join('\n')}
</urlset>
`;
