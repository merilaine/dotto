// Small helpers for building the page.
export const $ = (s) => document.querySelector(s);

// h('button', { class: 'x', onclick }, 'text', child): text is always escaped.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return el;
}

export function icon(path) {
  const t = document.createElement('template');
  t.innerHTML = `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  return t.content.firstChild;
}

export const art = (family) => h('img', { src: `./${family}.webp`, alt: '', width: 400, height: 400, class: 'art' });
export const plural = (n, word = 'file') => `${n} ${word}${n === 1 ? '' : 's'}`;

export function weight(bytes) {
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

export function save({ name, blob }) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
