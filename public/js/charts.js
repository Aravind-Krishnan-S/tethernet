// uPlot wrappers: colors come from CSS tokens so charts follow the theme.
/* global uPlot */
import { h } from './lib.js';

export const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function alpha(hex, a) {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!m) return hex;
  return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${a})`;
}

const charts = new Set();
// Rebuild on theme change: canvas colors are baked in at draw time.
const mq = matchMedia('(prefers-color-scheme: dark)');
mq.addEventListener('change', () => window.dispatchEvent(new Event('tether:theme')));
window.addEventListener('tether:theme', () => { for (const c of charts) c.rebuild(); });

function sizeOf(el) {
  const r = el.getBoundingClientRect();
  return { width: Math.max(50, Math.floor(r.width)), height: Math.max(40, Math.floor(r.height)) };
}

/** Hover tooltip pinned to the cursor: time plus each series value. */
function tooltipPlugin(format, timeFormat) {
  let tip;
  return {
    hooks: {
      init(u) {
        tip = h('div', { class: 'u-tip', role: 'presentation' });
        u.over.append(tip);
        u.over.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
      },
      setCursor(u) {
        const i = u.cursor.idx;
        if (i == null || u.cursor.left < 0) { tip.style.display = 'none'; return; }
        const rows = u.series.slice(1).map((s, k) => {
          const v = u.data[k + 1][i];
          return v == null ? '' : `<div><i style="background:${s._color}"></i>${String(s.label).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))}<b>${format(v, k)}</b></div>`;
        }).join('');
        tip.innerHTML = `<div class="u-tip-time">${timeFormat(u.data[0][i])}</div>${rows}`;
        tip.style.display = 'block';
        const left = u.cursor.left, w = tip.offsetWidth, ow = u.over.clientWidth;
        tip.style.left = `${Math.min(Math.max(0, left - w / 2), ow - w)}px`;
      },
    },
  };
}

const style = document.createElement('style');
style.textContent = `
  /* uPlot's layout essentials, so charts stay in place even if its stylesheet fails to load. */
  .uplot { position: relative; line-height: 1.5; width: min-content; }
  .u-wrap { position: relative; user-select: none; }
  .u-over, .u-under, .u-axis, .u-select, .u-cursor-x, .u-cursor-y, .u-cursor-pt { position: absolute; }
  .u-under { overflow: hidden; }
  .uplot canvas { display: block; position: relative; width: 100%; height: 100%; }
  .u-cursor-x, .u-cursor-y { left: 0; top: 0; pointer-events: none; will-change: transform; }
  .u-cursor-x { height: 100%; border-right: 1px dashed var(--axis); }
  .u-cursor-y { width: 100%; border-bottom: 1px dashed var(--axis); }
  .u-cursor-pt { left: 0; top: 0; border-radius: 50%; border: 0 solid; pointer-events: none; will-change: transform; background-clip: padding-box !important; }
  .u-select { pointer-events: none; }
  .u-off, .u-hz .u-cursor-y { display: none; }
  .u-tip { position: absolute; top: -6px; translate: 0 -100%; display: none; pointer-events: none; z-index: 5; white-space: nowrap;
    padding: 7px 10px; border-radius: 8px; background: var(--raised); color: var(--ink); font-size: 12.5px; box-shadow: var(--shadow-pop); border: 1px solid var(--line); }
  .u-tip div { display: flex; align-items: center; gap: 6px; font-variant-numeric: tabular-nums; }
  .u-tip i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
  .u-tip b { margin-left: auto; padding-left: 12px; font-weight: 600; }
  .u-tip-time { color: var(--ink-3); margin-bottom: 2px; }
  .uplot, .uplot * { font-family: var(--font); }
  .u-select { background: var(--select); }
`;
document.head.append(style);

/**
 * series: [{ label, color: '--cpu', fill?: bool }]
 * opts: { max?: number, format(v, k), timeFormat(t), axes?: bool, sync?: string, onSelect?, onCursor? }
 */
export function chart(el, data, series, opts = {}) {
  let u = null;
  const pad = (d) => [...d, ...Array.from({ length: Math.max(0, series.length + 1 - d.length) }, () => [])];
  let current = pad(data);

  function build() {
    u?.destroy();
    const ink3 = css('--axis');
    const grid = css('--line');
    const axes = opts.axes
      ? [
          { stroke: ink3, grid: { show: false }, ticks: { stroke: grid, size: 4 }, size: 28, font: '11.5px system-ui', space: 80, values: (_, ticks) => ticks.map((t) => opts.timeFormat(t, true)) },
          { stroke: ink3, grid: { stroke: grid, width: 1 }, ticks: { show: false }, size: opts.axisSize || 50, font: '11.5px system-ui', values: (_, ticks) => ticks.map((t) => opts.format(t, 0, true)), space: 36 },
        ]
      : [{ show: false }, { show: false, grid: { show: false } }];

    u = new uPlot({
      ...sizeOf(el),
      padding: opts.axes ? [12, 8, 0, 0] : [4, 0, 2, 0],
      legend: { show: false },
      cursor: {
        y: false,
        points: { size: 8, width: 2, stroke: () => css('--panel') },
        drag: { x: !!opts.onSelect, y: false, setScale: false },
        sync: opts.sync ? { key: opts.sync } : undefined,
      },
      select: { show: !!opts.onSelect },
      scales: {
        x: { time: true },
        y: { range: (_, min, max) => [0, opts.max ?? Math.max(max * 1.15, opts.minMax ?? 1)] },
      },
      axes,
      series: [
        {},
        ...series.map((s) => {
          const c = css(s.color);
          return {
            label: s.label, _color: c, stroke: c, width: 2,
            fill: s.fill === false ? undefined : alpha(c, 0.1),
            points: { show: false },
            paths: uPlot.paths.spline?.(),
          };
        }),
      ],
      plugins: [tooltipPlugin(opts.format, opts.timeFormat)],
      hooks: {
        setSelect: [(self) => {
          if (!opts.onSelect || self.select.width < 4) return;
          const a = self.posToVal(self.select.left, 'x');
          const b = self.posToVal(self.select.left + self.select.width, 'x');
          opts.onSelect(a * 1000, b * 1000);
        }],
        setCursor: [(self) => opts.onCursor?.(self.cursor.idx)],
      },
    }, current, el);

    if (opts.onTap) {
      // Tap or click without dragging picks the moment under the finger.
      let down = null;
      u.over.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
      u.over.addEventListener('pointerup', (e) => {
        if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
        const x = u.posToVal(e.offsetX, 'x');
        opts.onTap(x * 1000);
      });
    }
  }

  build();
  const ro = new ResizeObserver(() => u && u.setSize(sizeOf(el)));
  ro.observe(el);

  const api = {
    get u() { return u; },
    setData(d) { current = d; u.setData(d); },
    rebuild: build,
    destroy() { ro.disconnect(); u?.destroy(); charts.delete(api); },
  };
  charts.add(api);
  return api;
}
