// Design switcher. Tethernet has five looks in one app: the original and four others. The choice is a cookie (`tn_design`), so
// each device remembers its own (a phone can use one while the computer uses another); the hub serves the matching copy of the
// interface (see server/index.js). The same file is used by every design, so it only needs `h` from lib.js.
import { h } from './lib.js';

export const DESIGNS = [
  { id: 'classic', name: 'Original', blurb: 'The look Tethernet has always had.', swatch: ['#f7f7f5', '#0b0b0b', '#5598e7'] },
  { id: 'a', name: 'Control Room', blurb: 'Dense and fast for a computer: command bar (Ctrl+K), one detail panel, a status bar.', swatch: ['#0d1117', '#1f6feb', '#3fb950'] },
  { id: 'b', name: 'Home Base', blurb: 'Your devices as tiles with scenes. Easiest on a phone.', swatch: ['#f7f3ee', '#3b6ef5', '#f59e0b'] },
  { id: 'c', name: 'Instrument', blurb: 'Black, dot-matrix readings and one red signal, like desk hardware.', swatch: ['#000000', '#ffffff', '#ff3030'] },
  { id: 'd', name: 'Continuity', blurb: 'Feels native: Windows 11 on a computer, Material 3 on a phone, colours from one seed.', swatch: ['#dbe6ff', '#5598e7', '#2a4a7a'] },
];

const IDS = new Set(DESIGNS.map((d) => d.id));

/** The design this device uses now ("classic" when nothing was chosen). */
export function currentDesign() {
  const m = /(?:^|;\s*)tn_design=([a-z]+)/.exec(document.cookie || '');
  return m && IDS.has(m[1]) ? m[1] : 'classic';
}

/** Remembers the choice for a year and reloads so the hub serves that design. */
export function setDesign(id) {
  if (!IDS.has(id) || id === currentDesign()) return;
  document.cookie = `tn_design=${id === 'classic' ? '' : id}; Path=/; Max-Age=${id === 'classic' ? 0 : 31536000}; SameSite=Lax`;
  location.reload();
}

const CSS_HREF = '/css/design-picker.css';
function loadCss() {
  if (document.querySelector(`link[href="${CSS_HREF}"]`)) return;
  document.head.append(h('link', { rel: 'stylesheet', href: CSS_HREF }));
}

/** A radio group of cards, one per design. Put it anywhere (Settings, You, the menu). */
export function designPicker() {
  loadCss();
  const now = currentDesign();
  return h('div', { class: 'dpick', role: 'radiogroup', 'aria-label': 'Design' },
    ...DESIGNS.map((d) => h('button', {
      type: 'button', class: 'dpick-card', role: 'radio', 'aria-checked': String(d.id === now), onclick: () => setDesign(d.id),
    },
      h('span', { class: 'dpick-sw', 'aria-hidden': 'true' }, ...d.swatch.map((c) => h('i', { style: { background: c } }))),
      h('span', { class: 'dpick-txt' }, h('strong', null, d.name), h('span', null, d.blurb)),
      h('span', { class: 'dpick-on', 'aria-hidden': 'true' }, d.id === now ? '✓' : ''))));
}
