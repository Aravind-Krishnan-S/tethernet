// Settings: how Tethernet looks (theme, the colour everything is built from, the platform style) and this device's own controls.
import { h, icon, clear, store, busy } from '../lib.js';
import { setSeed, seedChoice, activeSeed, setTheme, setSkin, PRESETS } from '../appearance.js';
import { parseHex, DEFAULT_SEED } from '../tonal.js';
import { currentSkin } from '../platform.js';
import { openConnectDialog } from '../connectqr.js';
import { signOut } from '../actions.js';

export function mount(main) {
  const offs = [];

  // ---- theme ----
  const themeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Theme' });
  const paintTheme = () => {
    const t = store.get('theme', 'auto');
    for (const b of themeSeg.children) b.setAttribute('aria-pressed', String(b.dataset.v === t));
  };
  for (const [v, label, ic] of [['auto', 'Match device', 'sun-moon'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']]) {
    themeSeg.append(h('button', { type: 'button', 'data-v': v, onclick: () => { setTheme(v); paintTheme(); } }, icon(ic, 'sm'), label));
  }
  paintTheme();

  // ---- colour ----
  const options = h('div', { class: 'seed-options', role: 'radiogroup', 'aria-label': 'Colour' });
  const customRow = h('div', { class: 'seed-custom' });
  const strip = h('div', { class: 'tone-strips' });

  const colorInput = h('input', { type: 'color', class: 'color-input', 'aria-label': 'Pick a colour', value: seedChoice().custom });
  const hexInput = h('input', { class: 'input hex-input', type: 'text', 'aria-label': 'Colour as a hex code', value: seedChoice().custom.toUpperCase(), maxlength: 7, spellcheck: 'false', autocapitalize: 'off' });
  const chooseCustom = (hex) => {
    const rgb = parseHex(hex);
    if (!rgb) return;
    const clean = '#' + hex.replace('#', '').toUpperCase().padStart(6, '0');
    setSeed('custom', clean);
  };
  colorInput.addEventListener('input', () => { hexInput.value = colorInput.value.toUpperCase(); chooseCustom(colorInput.value); });
  hexInput.addEventListener('input', () => { const v = hexInput.value.startsWith('#') ? hexInput.value : '#' + hexInput.value; if (/^#[0-9a-fA-F]{6}$/.test(v)) { colorInput.value = v.toLowerCase(); chooseCustom(v); } });
  const presets = h('div', { class: 'preset-row', role: 'group', 'aria-label': 'Suggested colours' }, PRESETS.map((c) =>
    h('button', { class: 'preset', type: 'button', 'aria-label': `Use ${c}`, style: { background: c }, onclick: () => { colorInput.value = c.toLowerCase(); hexInput.value = c; chooseCustom(c); } })));
  clear(customRow, h('div', { class: 'seed-pick' }, colorInput, hexInput), presets);

  const swatch = (hex) => {
    // A little three-tone disc made from the seed's own palette, so each choice previews what it would do.
    const el = h('span', { class: 'seed-swatch', 'aria-hidden': 'true' });
    el.style.setProperty('--seed', hex);
    return el;
  };

  function drawOptions() {
    const c = seedChoice();
    const rows = [
      ['blue', 'Tethernet blue', 'The default look.', DEFAULT_SEED],
      ['art', 'Match my album art', c.art ? 'Follows the cover of what is playing on the laptop. Keeps the last colour when nothing plays.' : 'Follows the cover of what is playing on the laptop. Play something and the colours follow it.', c.art || DEFAULT_SEED],
      ['custom', 'Custom colour', 'Pick any colour you like.', c.custom],
    ];
    clear(options, rows.map(([mode, title, text, hex]) => {
      const on = c.mode === mode;
      const b = h('button', { class: 'seed-opt', type: 'button', role: 'radio', 'aria-checked': String(on), onclick: () => { setSeed(mode, mode === 'custom' ? c.custom : undefined); } },
        swatch(hex), h('span', { class: 'seed-txt' }, h('strong', null, title), h('span', null, text)), on && h('span', { class: 'seed-tick' }, icon('check', 'sm')));
      return b;
    }));
    customRow.hidden = c.mode !== 'custom';
  }

  function drawStrips() {
    const steps = [10, 20, 30, 40, 80, 90, 95, 98];
    const row = (key, label) => h('div', { class: 'tone-row' }, h('span', { class: 'tone-name' }, label),
      h('div', { class: 'tones' }, steps.map((n) => h('span', { class: 'tone', style: { background: `var(--tone-${key}-${n})` }, title: `${label} ${n}` }))));
    clear(strip, row('p', 'Primary'), row('s', 'Secondary'), row('t', 'Accent'), row('n', 'Neutral'));
  }

  const refresh = () => { drawOptions(); drawStrips(); hexLabel.textContent = activeSeed(); };
  const hexLabel = h('code', { class: 'mono' }, activeSeed());
  const onSeed = () => refresh();
  window.addEventListener('tether:seed', onSeed);
  offs.push(() => window.removeEventListener('tether:seed', onSeed));

  // ---- platform style ----
  const skinSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Style' });
  const skinNote = h('p', { class: 'muted note' });
  const paintSkin = () => {
    const pick = store.get('skin', 'auto');
    for (const b of skinSeg.children) b.setAttribute('aria-pressed', String(b.dataset.v === pick));
    const { platform } = currentSkin();
    skinNote.textContent = pick === 'auto'
      ? `Automatic uses the look of this device: ${platform === 'windows' ? 'Windows' : platform === 'android' ? 'Material (Android)' : 'a neutral look'}. Phone-sized windows always use the Material layout.`
      : 'Phone-sized windows always use the Material layout.';
  };
  for (const [v, label] of [['auto', 'Automatic'], ['windows', 'Windows'], ['material', 'Material'], ['neutral', 'Neutral']]) {
    skinSeg.append(h('button', { type: 'button', 'data-v': v, onclick: () => { setSkin(v); paintSkin(); } }, label));
  }
  paintSkin();

  refresh();

  // ---- this device ----
  const phoneBtn = h('button', { class: 'btn', type: 'button', onclick: openConnectDialog }, icon('smartphone'), 'Open on phone');
  const deskBtn = h('a', { class: 'btn', href: '/desk/' }, icon('layout-dashboard'), 'Desk panel');
  const outBtn = h('button', { class: 'btn danger', type: 'button' }, icon('log-out'), 'Sign out');
  outBtn.onclick = busy(outBtn, async () => { await signOut(); });

  main.append(h('div', { class: 'view settings' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'Settings'), h('div', { class: 'sub' }, h('span', null, 'How Tethernet looks on this device.')))),
    h('section', { class: 'panel', 'aria-labelledby': 'set-look' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'set-look' }, 'Colour'), h('p', null, 'Every colour in the app is made from one seed colour, for light and dark.'))),
      h('div', { class: 'panel-body set-body' },
        options, customRow,
        h('div', { class: 'set-preview' },
          h('div', { class: 'set-preview-head' }, h('strong', null, 'Your palette'), h('span', { class: 'muted' }, 'Seed ', hexLabel)),
          strip))),
    h('section', { class: 'panel', 'aria-labelledby': 'set-theme' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'set-theme' }, 'Theme'), h('p', null, 'Light, dark, or whatever this device is set to.'))),
      h('div', { class: 'panel-body' }, themeSeg)),
    h('section', { class: 'panel', 'aria-labelledby': 'set-style' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'set-style' }, 'Style'), h('p', null, 'Windows, Material or neutral shapes, spacing and navigation.'))),
      h('div', { class: 'panel-body', style: { display: 'grid', gap: '10px' } }, skinSeg, skinNote)),
    h('section', { class: 'panel', 'aria-labelledby': 'set-device' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'set-device' }, 'This device'), h('p', null, 'Other ways to use Tethernet, and signing out of this browser.'))),
      h('div', { class: 'panel-body set-actions' }, phoneBtn, deskBtn, outBtn))));

  return () => offs.forEach((off) => off());
}
