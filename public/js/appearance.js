// The colour the whole app is built from: one seed, chosen in Settings > Appearance, remembered in `store`.
//
//   seedMode "blue"   -> Tethernet blue
//   seedMode "art"    -> the cover of whatever is playing on the laptop (the same cover the Desk panel's media card shows),
//                        kept as the last colour when nothing is playing
//   seedMode "custom" -> the colour picked in Settings
import { store } from './lib.js';
import { applyPalette, buildPalette, seedFromImage, parseHex, DEFAULT_SEED } from './tonal.js';

export const PRESETS = ['#5598E7', '#7C4DFF', '#D81B60', '#E8590C', '#E3A008', '#2E9E5B', '#0C9A9A', '#6B7280'];

const mode = () => (['blue', 'art', 'custom'].includes(store.get('seedMode', 'blue')) ? store.get('seedMode', 'blue') : 'blue');

export function seedChoice() {
  return { mode: mode(), custom: store.get('seedCustom', '#7C4DFF'), art: store.get('artSeed', null) };
}

export function activeSeed() {
  const c = seedChoice();
  if (c.mode === 'custom' && parseHex(c.custom)) return c.custom.toUpperCase();
  if (c.mode === 'art' && c.art && parseHex(c.art)) return c.art.toUpperCase();
  return DEFAULT_SEED;
}

let timer = 0, lastArt = null, busy = false;

function paint() { return applyPalette(activeSeed()); }

/** Pulls the colour out of the cover that is playing now. Quietly does nothing when nothing plays or the Desk helper is absent. */
async function pollArt() {
  if (busy || document.hidden || mode() !== 'art') return;
  busy = true;
  try {
    const res = await fetch('/api/desk/state', { cache: 'no-store' });
    if (!res.ok) return;
    const m = (await res.json()).media;
    if (!m || !m.artId || m.artId === lastArt) return;
    const img = new Image();
    img.src = `/api/desk/art?id=${encodeURIComponent(m.artId)}`;
    await img.decode();
    const seed = seedFromImage(img);
    lastArt = m.artId;
    if (seed) { store.set('artSeed', seed); paint(); window.dispatchEvent(new Event('tether:seed')); }
  } catch { /* no cover, or not signed in yet: the palette stays as it is */ }
  finally { busy = false; }
}

/** Applies the saved seed and, in "match my album art" mode, keeps following the cover. */
export function startAppearance() {
  paint();
  clearInterval(timer);
  lastArt = null;
  if (mode() === 'art') { pollArt(); timer = setInterval(pollArt, 12_000); }
}

export function stopAppearance() { clearInterval(timer); timer = 0; }

export function setSeed(nextMode, custom) {
  store.set('seedMode', nextMode);
  if (custom) store.set('seedCustom', custom);
  startAppearance();
  window.dispatchEvent(new Event('tether:seed'));
}

/** Theme: auto follows the device, or light / dark. Same storage and event as the old toggle, so everything that listened still does. */
export function setTheme(next) {
  store.set('theme', next);
  if (next === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  window.dispatchEvent(new Event('tether:theme'));
}

/** Platform style: auto, windows, material or neutral (see platform.js). */
export function setSkin(next) {
  store.set('skin', next);
  window.dispatchEvent(new Event('tether:skin'));
}

export { buildPalette };
