// Tiny SVG sparklines for the cockpit: no library, colour from a CSS variable, updated in place.
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };

/** spark({ color: '--cpu', max: 100 }) -> { el, set(values) }. `max` omitted scales to the data. */
export function spark({ color = '--cpu', max = null, label = '', width = 100, height = 24 } = {}) {
  const svg = el('svg', { class: 'spark', viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': label || 'Recent readings' });
  svg.style.setProperty('--c', `var(${color})`);
  const area = el('path', { class: 'spark-area' });
  const line = el('path', { class: 'spark-line', 'vector-effect': 'non-scaling-stroke' });
  svg.append(area, line);
  return {
    el: svg,
    set(values) {
      const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x));
      if (v.length < 2) { line.setAttribute('d', ''); area.setAttribute('d', ''); return; }
      const hi = max ?? Math.max(1e-9, ...v);
      const step = width / (v.length - 1);
      const pts = v.map((x, i) => [i * step, height - 1.5 - Math.min(1, Math.max(0, x / hi)) * (height - 3)]);
      const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
      line.setAttribute('d', d);
      area.setAttribute('d', `${d}L${width} ${height}L0 ${height}Z`);
    },
  };
}
