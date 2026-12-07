// theme.js — light/dark toggle. The inline script in index.html sets the
// initial data-theme before paint; this module keeps the toggle in sync.

const KEY = 'theme';
const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function readSaved() {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'dark' || v === 'light' ? v : null;
  } catch {
    return null;
  }
}

function save(theme) {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* storage unavailable: the choice just won't persist */
  }
}

function systemTheme() {
  return media && media.matches ? 'dark' : 'light';
}

function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function apply(theme, button) {
  document.documentElement.setAttribute('data-theme', theme);
  button.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
}

export function initThemeToggle(button) {
  apply(readSaved() ?? systemTheme(), button);

  button.addEventListener('click', (e) => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    apply(next, button);
    save(next);
    // After a mouse/touch click, drop focus so Enter/T/F/1–4 go to the study
    // shortcuts instead of re-pressing this button. Keyboard users keep focus.
    if (e.detail > 0) button.blur();
  });

  // With no saved choice, follow live changes to the system preference.
  media?.addEventListener?.('change', () => {
    if (!readSaved()) apply(systemTheme(), button);
  });
}
