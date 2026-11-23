// Dot-matrix numerals and segmented meters for the Instrument look. No font and no image: every glyph is a 5x7 grid of
// dots drawn as SVG, coloured by the surrounding text colour (currentColor) and sized by CSS (the height follows the
// font size: `.dm { height: .72em }`). Used by the main app and by the Desk panel, so it stays free of imports.
//
//   const d = dotText('12:08');  parent.append(d);  d.set('12:09');      // only redraws when the text changed
//   const m = segMeter({ cells: 20 });  parent.append(m);  m.set(63);    // 0..100, cells fill left to right
//   m.set(97, { alert: true })                                           // alert cells use the signal colour

const NS = 'http://www.w3.org/2000/svg';

// Each glyph: 7 rows, one string per row, '1' = lit dot. A glyph is as wide as its rows (5 columns, 1 for : and .).
const G = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '10001', '11001', '10101', '10011', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  ':': ['0', '0', '1', '0', '1', '0', '0'],
  '.': ['0', '0', '0', '0', '0', '0', '1'],
  ',': ['0', '0', '0', '0', '0', '1', '1'],
  '%': ['11001', '11010', '00010', '00100', '01000', '01011', '10011'],
  '°': ['01100', '10010', '10010', '01100', '00000', '00000', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '↑': ['00100', '01110', '10101', '00100', '00100', '00100', '00100'],
  '↓': ['00100', '00100', '00100', '00100', '10101', '01110', '00100'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
  ' ': ['000', '000', '000', '000', '000', '000', '000'],
};
G['–'] = G['-']; // en dash
G['—'] = G['-']; // em dash
G['−'] = G['-']; // minus sign

/** The dot positions of a string: { lit: [[col,row]...], off: [[col,row]...], colon: [[col,row]...], cols } */
function layout(text) {
  const lit = [], off = [], colon = [];
  let x = 0;
  const chars = [...String(text).toUpperCase()];
  chars.forEach((ch, i) => {
    const g = G[ch] || G['?'];
    const w = g[0].length;
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < w; c++) {
        const target = g[r][c] === '1' ? (ch === ':' ? colon : lit) : off;
        target.push([x + c, r]);
      }
    }
    x += w + (i < chars.length - 1 ? 1 : 0);
  });
  return { lit, off, colon, cols: Math.max(1, x) };
}

const R = 0.4; // dot radius, in grid units (pitch 1)
function dots(list) {
  // one closed circle per dot; a single <path> keeps a large numeral to one element
  let d = '';
  for (const [c, r] of list) d += `M${c + 0.5 - R} ${r + 0.5}a${R} ${R} 0 1 0 ${2 * R} 0a${R} ${R} 0 1 0 ${-2 * R} 0`;
  return d;
}

/** An SVG numeral. Size it with CSS (height; the width follows the text). `set(text)` redraws only when it changed. */
export function dotText(text = '', { ghost = true, label } = {}) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'dm');
  svg.setAttribute('preserveAspectRatio', 'xMinYMid meet');
  svg.setAttribute('focusable', 'false');
  if (label === false) svg.setAttribute('aria-hidden', 'true'); else svg.setAttribute('role', 'img');
  const mk = (cls, extra) => {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('class', cls);
    p.setAttribute('fill', 'currentColor');
    if (extra) for (const [k, v] of Object.entries(extra)) p.setAttribute(k, v);
    svg.append(p);
    return p;
  };
  const pOff = ghost ? mk('dm-off', { opacity: '0.1' }) : null;
  const pOn = mk('dm-on');
  const pColon = mk('dm-colon');
  let shown = null;
  svg.set = (next) => {
    next = String(next);
    if (next === shown) return svg;
    shown = next;
    const l = layout(next);
    svg.setAttribute('viewBox', `0 0 ${l.cols} 7`);
    svg.style.aspectRatio = `${l.cols} / 7`;
    pOn.setAttribute('d', dots(l.lit));
    pColon.setAttribute('d', dots(l.colon));
    if (pOff) pOff.setAttribute('d', dots(l.off));
    if (label !== false) svg.setAttribute('aria-label', next);
    return svg;
  };
  svg.set(text);
  return svg;
}

/** A row of square cells that fill left to right (or bottom to top when vertical). */
export function segMeter({ cells = 20, vertical = false, label = '' } = {}) {
  const el = document.createElement('div');
  el.className = `seg-meter${vertical ? ' vert' : ''}`;
  el.setAttribute('role', 'meter');
  el.setAttribute('aria-valuemin', '0');
  el.setAttribute('aria-valuemax', '100');
  if (label) el.setAttribute('aria-label', label);
  const kids = [];
  for (let i = 0; i < cells; i++) { const c = document.createElement('i'); kids.push(c); el.append(c); }
  let last = -1, lastAlert = null;
  el.set = (pct, { alert = false } = {}) => {
    const p = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
    const n = Math.round((p / 100) * cells);
    el.setAttribute('aria-valuenow', String(Math.round(p)));
    if (n !== last) {
      for (let i = 0; i < cells; i++) kids[i].classList.toggle('on', i < n);
      last = n;
    }
    if (alert !== lastAlert) { el.classList.toggle('hot', !!alert); lastAlert = alert; }
    return el;
  };
  el.set(0);
  return el;
}

/** A stroke-dasharray that draws a ring of `segs` separate arcs with the first `pct` percent of them lit (a round meter). */
export function segDash(pct, total, segs = 36, gap = 0.3) {
  const p = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const k = Math.round((p / 100) * segs);
  const step = total / segs, on = step * (1 - gap), off = step - on;
  const fmt = (n) => n.toFixed(2);
  return `${(`${fmt(on)} ${fmt(off)} `).repeat(k)}0 ${fmt(total)}`;
}
/** The dasharray for the unlit track of such a ring. */
export const segTrack = (total, segs = 36, gap = 0.3) => segDash(100, total, segs, gap);
