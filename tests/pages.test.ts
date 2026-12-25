import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAGES } from '../pages/list.ts';
import { makeHome, makePage, makeSitemap } from '../pages/make.ts';
import { FORMATS, targetsFor } from '../src/formats.ts';

const SITE = 'https://example.github.io/dotto/';
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('every page is different and fits into search results', () => {
  for (const key of ['path', 'title', 'description', 'heading', 'lead', 'link'] as const) {
    assert.equal(new Set(PAGES.map((p) => p[key])).size, PAGES.length, `two pages have the same ${key}`);
  }
  const texts = PAGES.flatMap((p) => p.parts.map(([, text]) => text));
  assert.equal(new Set(texts).size, texts.length);
  for (const p of PAGES) {
    assert.match(p.path, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(p.title.length <= 60, `${p.path}: the title has ${p.title.length} letters`);
    assert.ok(p.description.length >= 90 && p.description.length <= 165, `${p.path}: the description has ${p.description.length} letters`);
    assert.ok(p.parts.length >= 4, p.path);
  }
});

test('Dotto can do what the pages promise', () => {
  for (const p of PAGES) {
    assert.equal(p.tool === 'convert', Boolean(p.from && p.to), p.path);
    for (const from of p.from ?? []) {
      assert.ok(FORMATS[from].read, from);
      assert.ok(targetsFor(from).all.includes(p.to!), `${from} to ${p.to}`);
    }
  }
});

test('a page finds its files one folder up', () => {
  for (const p of PAGES) {
    const html = makePage(index, p, SITE);
    assert.doesNotMatch(html, /(href|src)="\.\//);
    assert.doesNotMatch(html, /<!--\/?(head|start|links)-->/);
    assert.match(html, new RegExp(`<link rel="canonical" href="${SITE}${p.path}/" />`));
    assert.equal(html.match(/<h1>/g)?.length, 1);
    assert.match(html, new RegExp(`data-pick="${p.tool}"`));
    assert.ok(!html.includes(`href="../${p.path}/"`), 'a page does not link to itself');
  }
});

test('the home page and the sitemap name all pages', () => {
  const home = makeHome(index, SITE);
  const map = makeSitemap(SITE);
  assert.match(home, /<title>Dotto: free file converter<\/title>/);
  assert.match(home, /property="og:image" content="https:\/\/example\.github\.io\/dotto\/share\.jpg"/);
  for (const p of PAGES) {
    assert.ok(home.includes(`href="./${p.path}/"`), p.path);
    assert.ok(map.includes(`<loc>${SITE}${p.path}/</loc>`), p.path);
  }
});
