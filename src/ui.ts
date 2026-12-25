// Small helpers for building the page.
import { ROOT } from './root.ts';

type Child = Node | string | number | null | undefined | false;
type Props = Record<string, string | number | boolean | undefined | ((e: any) => void)>;

// The parts of the page that the code asks for are always in index.html.
export const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;

// h('button', { class: 'x', onclick }, 'text', child): text is always escaped.
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false && c !== '') el.append(c instanceof Node ? c : String(c));
  return el;
}

export function icon(path: string): Node {
  const t = document.createElement('template');
  t.innerHTML = `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  return t.content.firstChild!;
}

export const art = (family: string) => h('img', { src: `${ROOT}${family}.webp`, alt: '', width: 400, height: 400, class: 'art' });
export const plural = (n: number, word = 'file') => `${n} ${word}${n === 1 ? '' : 's'}`;

export function weight(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  const units = ['KB', 'MB', 'GB'];
  let n = bytes;
  let u = -1;
  while (n >= 999.5 && u < 2) {
    n /= 1000;
    u++;
  }
  return `${n >= 10 ? Math.round(n) : n.toFixed(1)} ${units[u]}`;
}

export function save({ name, blob }: { name: string; blob: Blob }) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
