// Compact ring gauges (Tethernet): the same numbers a bar shows, in a fraction of the space.
// A cell is the ring with its figure in the middle, the name under it and (when there is room) a detail line.
import { h } from '../main.js';

const NS = 'http://www.w3.org/2000/svg';

/** cell.set({ pct, text, unit, label, detail, color }): pct 0-100 fills the ring; color is any CSS color. */
export function ringCell() {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 44 44');
  svg.setAttribute('class', 'rg-svg');
  svg.setAttribute('aria-hidden', 'true');
  const circle = (cls) => {
    const c = document.createElementNS(NS, 'circle');
    for (const [k, v] of Object.entries({ cx: 22, cy: 22, r: 18, pathLength: 100, class: cls })) c.setAttribute(k, String(v));
    return c;
  };
  const fg = circle('rg-fg');
  svg.append(circle('rg-bg'), fg);
  const val = h('div', 'rg-val'), name = h('div', 'rg-name'), sub = h('div', 'rg-sub');
  const cell = h('div', 'rg-cell', h('div', 'rg-ring', svg, val), name, sub);
  cell.setAttribute('role', 'img');
  cell.set = ({ pct, text, unit, label, detail, color, quiet }) => { // quiet: the detail goes in the tooltip only, no line under the name
    const p = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
    fg.style.strokeDasharray = `${p} 100`;
    cell.style.setProperty('--rc', color || '');
    val.replaceChildren(String(text), unit ? h('small', null, unit) : '');
    name.textContent = label;
    sub.textContent = quiet ? '' : (detail || '');
    cell.title = detail ? `${label}: ${detail}` : '';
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
export const usageColor = (pct, base) => (pct >= 95 ? '#ef4444' : pct >= 85 ? '#f59e0b' : base);
