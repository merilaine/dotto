// Runs before the page is drawn, so the wrong theme never flashes.
(() => {
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  let saved = null;
  try {
    saved = localStorage.getItem('dotto-theme');
  } catch {
    // Storage can be switched off. The system theme is used then.
  }
  const apply = () => {
    const theme = saved ?? (system.matches ? 'dark' : 'light');
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#14161b' : '#e6e9f1');
    document.querySelector('#theme')?.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  };
  apply();
  system.addEventListener('change', apply);
  addEventListener('DOMContentLoaded', () => {
    apply();
    document.querySelector('#theme').addEventListener('click', () => {
      saved = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('dotto-theme', saved);
      } catch {
        // The choice then lasts until the page is closed.
      }
      apply();
    });
  });
})();
