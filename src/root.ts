// Pages such as heic-to-jpg/ lie one folder deeper than the home page. They say
// so in <html data-root="../">, and this is the address where Dotto begins.
export const ROOT = new URL(document.documentElement.dataset.root ?? './', location.href.split(/[?#]/)[0]).href;
