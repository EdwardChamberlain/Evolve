/** Light and dark. Follows the system until the engineer picks one. */
export type Theme = 'light' | 'dark';

const KEY = 'evolve-theme';
const system = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

function stored(): Theme | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null; // A page opened from disk may have no storage.
  }
}

let chosen = stored();

export function theme(): Theme {
  return chosen ?? (system.matches ? 'dark' : 'light');
}

function apply() {
  document.documentElement.dataset.theme = theme();
  for (const listener of listeners) listener();
}

export function toggleTheme() {
  chosen = theme() === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem(KEY, chosen);
  } catch { /* The choice lasts for this page only. */ }
  apply();
}

export function onThemeChange(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Reads a colour from the design tokens, for drawing outside CSS. */
export function token(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
}

system.addEventListener('change', apply);
// The project page and the viewer inside it change together.
window.addEventListener('storage', event => {
  if (event.key !== KEY && event.key !== null) return;
  chosen = stored();
  apply();
});
apply();
