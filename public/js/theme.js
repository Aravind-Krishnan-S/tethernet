// Theme choice shared by the shell, Settings and the command bar: 'auto' follows the device, or 'light' / 'dark'.
import { store } from './lib.js';

export const THEMES = ['auto', 'light', 'dark'];
export const getTheme = () => store.get('theme', 'auto');

export function applyTheme(t) {
  store.set('theme', t);
  if (t === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  window.dispatchEvent(new Event('tether:theme'));
}
