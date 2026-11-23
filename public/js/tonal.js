// Dynamic colour: one seed colour becomes a whole tonal palette, for light and dark.
//
// HCT-like, built on CIE L*C*h: "tone" is CIE lightness (L*), so tone 40 is the same lightness for every hue, which is what makes a
// palette from any seed keep its contrast. For a hue and a chroma we take the most colourful sRGB colour at that tone that
// still fits the screen (chroma is reduced until it does). Five tonal palettes come out of the seed, as in Material 3:
// primary (the seed's hue, vivid), secondary (same hue, muted), tertiary (hue + 60, soft), neutral and neutral variant
// (same hue, barely tinted: surfaces and text), plus a fixed error palette.
//
// Everything in this file up to `applyPalette` is pure and runs in Node too: buildPalette(seed) -> { light, dark, tones }.

export const DEFAULT_SEED = '#5598E7'; // Tethernet blue

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ---------- colour maths (sRGB <-> L*a*b*, D65) ----------

const toLin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const fromLin = (c) => 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const WHITE = [0.95047, 1, 1.08883];
const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
const finv = (t) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));

export function parseHex(hex) {
  let s = String(hex || '').trim().replace(/^#/, '');
  if (s.length === 3) s = [...s].map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
}
export const toHex = (rgb) => '#' + rgb.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');

function rgbToLab([r, g, b]) {
  const R = toLin(r), G = toLin(g), B = toLin(b);
  const x = 0.4124564 * R + 0.3575761 * G + 0.1804375 * B;
  const y = 0.2126729 * R + 0.7151522 * G + 0.0721750 * B;
  const z = 0.0193339 * R + 0.1191920 * G + 0.9503041 * B;
  const fx = f(x / WHITE[0]), fy = f(y / WHITE[1]), fz = f(z / WHITE[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function labToRgbRaw([L, a, b]) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const x = finv(fx) * WHITE[0], y = (L > 8 ? fy ** 3 : L / (24389 / 27)) * WHITE[1], z = finv(fz) * WHITE[2];
  const R = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const G = -0.9692660 * x + 1.8760108 * y + 0.0415560 * z;
  const B = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return [R, G, B];
}

const inGamut = ([R, G, B]) => R >= -0.0005 && R <= 1.0005 && G >= -0.0005 && G <= 1.0005 && B >= -0.0005 && B <= 1.0005;

/** Hue (degrees), chroma and tone (L*) of a colour. */
export function hexToHct(hex) {
  const rgb = parseHex(hex) || parseHex(DEFAULT_SEED);
  const [L, a, b] = rgbToLab(rgb);
  return { hue: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360, chroma: Math.hypot(a, b), tone: L };
}

/** The most colourful colour at this hue and tone, up to `chroma`, that fits sRGB. -> '#rrggbb' */
export function solve(hue, chroma, tone) {
  tone = clamp(tone, 0, 100);
  if (tone <= 0.5) return '#000000';
  if (tone >= 99.5) return '#ffffff';
  const h = (hue * Math.PI) / 180;
  const at = (c) => labToRgbRaw([tone, c * Math.cos(h), c * Math.sin(h)]);
  if (inGamut(at(chroma))) return toHex(at(chroma).map((v) => fromLin(clamp(v, 0, 1))));
  let lo = 0, hi = chroma;
  for (let i = 0; i < 22; i++) { const mid = (lo + hi) / 2; if (inGamut(at(mid))) lo = mid; else hi = mid; }
  return toHex(at(lo).map((v) => fromLin(clamp(v, 0, 1))));
}

// ---------- palettes ----------

export const TONES = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 98, 100];
const ERROR_HUE = 28; // a fixed red-orange, whatever the seed is

/** The five tonal palettes of a seed: { p, s, t, n, nv, e }, each a function tone -> hex. */
export function tonalPalettes(seed) {
  const { hue, chroma } = hexToHct(seed);
  // A grey-ish seed still gets a usable accent: the primary palette never goes below chroma 36 (but keeps a very vivid seed vivid).
  // (A truly grey seed stays grey: its hue means nothing.)
  const pc = chroma < 8 ? chroma : clamp(chroma, 36, 100);
  const make = (hh, c) => (tone) => solve(hh, c, tone);
  return {
    p: make(hue, pc),
    s: make(hue, chroma < 8 ? chroma : clamp(pc / 3, 12, 22)),
    t: make(hue + 60, chroma < 8 ? chroma : clamp(pc / 2, 24, 34)),
    n: make(hue, 4),
    nv: make(hue, 8),
    e: make(ERROR_HUE, 84),
  };
}

const ROLES = {
  light: (P) => ({
    primary: P.p(40), 'on-primary': P.p(100), 'primary-container': P.p(90), 'on-primary-container': P.p(10),
    secondary: P.s(40), 'on-secondary': P.s(100), 'secondary-container': P.s(90), 'on-secondary-container': P.s(10),
    tertiary: P.t(40), 'on-tertiary': P.t(100), 'tertiary-container': P.t(90), 'on-tertiary-container': P.t(10),
    error: P.e(40), 'on-error': P.e(100), 'error-container': P.e(90), 'on-error-container': P.e(10),
    surface: P.n(98), 'surface-dim': P.n(87), 'surface-bright': P.n(98),
    'surface-container-lowest': P.n(100), 'surface-container-low': P.n(96), 'surface-container': P.n(94),
    'surface-container-high': P.n(92), 'surface-container-highest': P.n(90),
    'surface-raised': P.n(100), 'surface-sunken': P.n(93),
    'on-surface': P.n(10), 'on-surface-variant': P.nv(30), 'on-surface-dim': P.nv(40),
    outline: P.nv(50), 'outline-variant': P.nv(80), line: P.nv(88),
    'inverse-surface': P.n(20), 'inverse-on-surface': P.n(95), 'inverse-primary': P.p(80),
  }),
  dark: (P) => ({
    primary: P.p(80), 'on-primary': P.p(20), 'primary-container': P.p(30), 'on-primary-container': P.p(90),
    secondary: P.s(80), 'on-secondary': P.s(20), 'secondary-container': P.s(30), 'on-secondary-container': P.s(90),
    tertiary: P.t(80), 'on-tertiary': P.t(20), 'tertiary-container': P.t(30), 'on-tertiary-container': P.t(90),
    error: P.e(80), 'on-error': P.e(20), 'error-container': P.e(30), 'on-error-container': P.e(90),
    surface: P.n(6), 'surface-dim': P.n(6), 'surface-bright': P.n(24),
    'surface-container-lowest': P.n(4), 'surface-container-low': P.n(10), 'surface-container': P.n(12),
    'surface-container-high': P.n(17), 'surface-container-highest': P.n(22),
    'surface-raised': P.n(17), 'surface-sunken': P.n(5),
    'on-surface': P.n(90), 'on-surface-variant': P.nv(80), 'on-surface-dim': P.nv(70),
    outline: P.nv(60), 'outline-variant': P.nv(30), line: P.nv(24),
    'inverse-surface': P.n(90), 'inverse-on-surface': P.n(20), 'inverse-primary': P.p(40),
  }),
};

/** Seed colour -> { seed, light: {role: hex}, dark: {role: hex}, tones: {p|s|t|n|nv|e: {tone: hex}} }. Never throws; a bad seed falls back to blue. */
export function buildPalette(seed) {
  const ok = parseHex(seed) ? '#' + toHex(parseHex(seed)).slice(1).toUpperCase() : DEFAULT_SEED;
  const P = tonalPalettes(ok);
  const tones = {};
  for (const k of Object.keys(P)) tones[k] = Object.fromEntries(TONES.map((t) => [t, P[k](t)]));
  return { seed: ok, light: ROLES.light(P), dark: ROLES.dark(P), tones };
}

/** The palette as CSS custom properties: --tl-<role> (light), --td-<role> (dark) and --tone-<palette>-<n>. */
export function paletteVars(seed) {
  const pal = buildPalette(seed);
  const out = {};
  for (const [role, v] of Object.entries(pal.light)) out[`--tl-${role}`] = v;
  for (const [role, v] of Object.entries(pal.dark)) out[`--td-${role}`] = v;
  for (const [k, steps] of Object.entries(pal.tones)) for (const [n, v] of Object.entries(steps)) out[`--tone-${k}-${n}`] = v;
  return out;
}

/** WCAG contrast ratio of two hex colours (used to check the palette by eye and by test). */
export function contrast(a, b) {
  const lum = (hex) => { const [r, g, bl] = parseHex(hex); return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(bl); };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/**
 * The dominant vivid colour of a picture (an <img> or <canvas>): pixels are bucketed by hue and weighted by saturation and
 * brightness, and the strongest bucket wins, so a red logo on a grey cover gives red, not mud. -> '#rrggbb' or null.
 */
export function seedFromImage(img) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, 32, 32);
    const d = g.getImageData(0, 0, 32, 32).data;
    const BINS = 12, bins = Array.from({ length: BINS }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gg = d[i + 1], b = d[i + 2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
      if (d[i + 3] < 200 || mx < 50) continue;
      const sat = (mx - mn) / mx;
      if (sat < 0.22) continue;
      let hue;
      const dl = mx - mn;
      if (mx === r) hue = ((gg - b) / dl + 6) % 6; else if (mx === gg) hue = (b - r) / dl + 2; else hue = (r - gg) / dl + 4;
      const bin = bins[Math.floor((hue / 6) * BINS) % BINS];
      const w = sat * sat * (mx / 255);
      bin.w += w; bin.r += r * w; bin.g += gg * w; bin.b += b * w;
    }
    const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
    if (best.w < 0.4) return null;
    return toHex([best.r / best.w, best.g / best.w, best.b / best.w]);
  } catch { return null; }
}

// ---------- applying it to the page (browser only) ----------

const CACHE_KEY = 'tether.tonalVars';

/** Writes the palette onto <html> (the stylesheet maps --tl-* / --td-* onto the roles in use) and remembers it for the next first paint. */
export function applyPalette(seed) {
  const vars = paletteVars(seed);
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  const meta = document.querySelectorAll('meta[name="theme-color"]');
  if (meta.length === 2) { meta[0].content = vars['--tl-surface']; meta[1].content = vars['--td-surface']; }
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(vars)); } catch { /* private mode: it is just recomputed next time */ }
  window.dispatchEvent(new Event('tether:theme')); // charts, the terminal and the map re-read their colours
  return buildPalette(seed);
}
