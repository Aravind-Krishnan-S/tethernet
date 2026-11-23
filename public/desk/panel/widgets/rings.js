// Ring gauges (Tethernet), in the style of a phone's battery widget: a thick ring, the icon inside it, the figure large
// underneath and the name small under that. The same numbers a bar shows, in a fraction of the space.
import { h } from '../main.js';
import { dotText, segDash } from '../../../js/dotmatrix.js';

const NS = 'http://www.w3.org/2000/svg';

// Lucide icon paths (ISC), drawn at 24 × 24 with a 2 px stroke.
const ICONS = {
  fan: '<path d="M10.827 16.379a6.082 6.082 0 0 1-8.618-7.002l5.412 1.45a6.082 6.082 0 0 1 7.002-8.618l-1.45 5.412a6.082 6.082 0 0 1 8.618 7.002l-5.412-1.45a6.082 6.082 0 0 1-7.002 8.618l1.45-5.412Z"/><path d="M12 12v.01"/>',
  ram: '<path d="M12 12v-2M12 18v-2M16 12v-2M16 18v-2M2 11h1.5M20 18v-2M20.5 11H22M4 18v-2M8 12v-2M8 18v-2"/><rect x="2" y="6" width="20" height="10" rx="2"/>',
  gpu: '<path d="M2 17h18a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2H2M2 21V3M7 17v3a1 1 0 0 0 1 1h5a1 1 0 0 0 1-1v-3"/><circle cx="16" cy="11" r="2"/><circle cx="8" cy="11" r="2"/>',
  battery: '<path d="M10 10v4M14 10v4"/><rect x="2" y="6" width="16" height="12" rx="2"/><path d="M22 14v-4"/>',
  charging: '<path d="m11 7-3 5h4l-3 5"/><path d="M14.856 6H16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.935M22 14v-4M5.14 18H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2.936"/>',
  disk: '<path d="M10 16h.01M6 16h.01M21.946 12.013H2.054"/><path d="M2.212 11.577a2 2 0 0 0-.212.896V18a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5.527a2 2 0 0 0-.212-.896L18.55 5.11A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
};

/** The middle of a ring: a known icon name, or any short text (a drive letter, say). */
function setIcon(el, icon) {
  if (ICONS[icon]) el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>`;
  else el.textContent = icon || '';
}

/** cell.set({ pct, text, unit, label, detail, color, icon }): pct 0-100 fills the ring; color is any CSS color. */
export function ringCell() {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 44 44');
  svg.setAttribute('class', 'rg-svg');
  svg.setAttribute('aria-hidden', 'true');
  const circle = (cls) => {
    const c = document.createElementNS(NS, 'circle');
    for (const [k, v] of Object.entries({ cx: 22, cy: 22, r: 18.5, pathLength: 100, class: cls })) c.setAttribute(k, String(v));
    return c;
  };
  const fg = circle('rg-fg'), bg = circle('rg-bg');
  bg.style.strokeDasharray = segDash(100, 100, 24);   // Instrument: the ring is a row of separate arcs
  svg.append(bg, fg);
  const icon = h('div', 'rg-icon'), value = h('div', 'rg-value'), name = h('div', 'rg-name');
  let num = null, unitEl = null;
  const cell = h('div', 'rg-cell', h('div', 'rg-ring', svg, icon), value, name);
  cell.setAttribute('role', 'img');
  cell.set = ({ pct, text, unit, label, detail, color, icon: ic }) => {
    const p = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
    fg.style.strokeDasharray = segDash(p, 100, 24);
    cell.style.setProperty('--rc', color || '');
    if (cell.dataset.icon !== String(ic)) { cell.dataset.icon = String(ic); setIcon(icon, ic); }
    if (!num) { num = dotText('', { label: false }); unitEl = h('small'); value.replaceChildren(num, unitEl); }
    num.set(String(text));
    unitEl.textContent = unit || '';
    name.textContent = label;
    cell.title = detail ? `${label}: ${detail}` : label;   // the exact figures, on hover
    cell.setAttribute('aria-label', `${label}: ${text}${unit || ''}${detail ? ', ' + detail : ''}`);
  };
  return cell;
}

/** Keeps one cell per item (by key) inside root, so the rings animate from their old value instead of being rebuilt. */
export function ringList(root) {
  const cells = new Map();
  return (items) => {
    const nodes = items.map((it) => {
      let c = cells.get(it.key);
      if (!c) { c = ringCell(); cells.set(it.key, c); }
      c.set(it);
      return c;
    });
    for (const k of [...cells.keys()]) if (!items.some((i) => i.key === k)) cells.delete(k);
    nodes.forEach((n, i) => { if (root.children[i] !== n) root.insertBefore(n, root.children[i] || null); });
    [...root.children].filter((n) => !nodes.includes(n)).forEach((n) => n.remove());
  };
}

/** Usage colours: the card's own colour, amber from 85 %, red from 95 %. */
export const usageColor = (pct, base) => (pct >= 95 ? 'var(--err)' : base);
