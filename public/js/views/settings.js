// Settings: appearance, this computer, phone and desk panel, keyboard shortcuts, and where the rest of the setup lives.
import { h, icon, api, toast, busy } from '../lib.js';
import { live } from '../state.js';
import { openConnectDialog } from '../connectqr.js';
import { THEMES, getTheme, applyTheme } from '../theme.js';
import { ALL_PLACES } from '../places.js';
import { designPicker } from '../design.js';

const THEME_LABEL = { auto: 'Match this device', light: 'Light', dark: 'Dark' };

export function mount(main) {
  const host = () => live.system?.hostname || 'this computer';

  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Theme' });
  const paint = () => [...seg.children].forEach((b, i) => b.setAttribute('aria-pressed', String(THEMES[i] === getTheme())));
  seg.append(...THEMES.map((t) => h('button', { type: 'button', onclick: () => { applyTheme(t); paint(); window.dispatchEvent(new Event('tether:theme-changed')); } }, THEME_LABEL[t])));
  paint();

  const lock = h('button', { class: 'btn' }, icon('lock'), 'Lock');
  lock.onclick = busy(lock, async () => { await api('/api/lock', {}); toast(`${host()} is locked`); });
  const off = h('button', { class: 'btn' }, icon('monitor-off'), 'Screen off');
  off.onclick = busy(off, async () => { await api('/api/screen-off', {}); toast('Screen off. Move the mouse to wake it.'); });
  const out = h('button', { class: 'btn' }, icon('log-out'), 'Sign out');
  out.onclick = busy(out, async () => { await api('/api/auth/logout', {}); window.dispatchEvent(new Event('tether:signedout')); });

  const setting = (title, sub, ...controls) => h('div', { class: 'set-row' }, h('div', { class: 'set-t' }, h('strong', null, title), sub && h('span', null, sub)), h('div', { class: 'set-c' }, ...controls));
  const kbd = (...k) => h('span', { class: 'keys' }, k.map((x) => h('kbd', null, x)));

  main.append(h('div', { class: 'view settings' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'Settings'), h('div', { class: 'sub' }, h('span', null, 'How Tethernet looks and behaves on this device.')))),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Appearance')),
      setting('Theme', 'Dark is easiest on the eyes at night. “Match this device” follows its setting.', seg)),
    h('section', { class: 'panel', 'aria-labelledby': 'set-design' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'set-design' }, 'Design'), h('p', null, 'Pick how Tethernet looks and works on this device.'))),
      h('div', { class: 'panel-body' }, designPicker())),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, `This computer (${host()})`)),
      setting('Lock', 'Locks the Windows screen right now.', lock),
      setting('Screen off', 'Turns the display off. Move its mouse to wake it.', off)),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Phone and Desk panel')),
      setting('Open on phone', 'Shows a QR code for the address to open on your phone.', h('button', { class: 'btn', onclick: openConnectDialog }, icon('smartphone'), 'Show QR code')),
      setting('Desk panel', 'Turns this device into a full-screen dashboard and touch deck for the computer.', h('a', { class: 'btn', href: '/desk/' }, icon('layout-dashboard'), 'Open Desk panel')),
      setting('Tailscale accounts', 'Choose which Tailscale account Tethernet uses.', h('a', { class: 'btn', href: '#/devices' }, icon('radio-tower'), 'Open Devices'))),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Keyboard'), h('p', null, 'Everything is reachable from the command bar.')),
      h('div', { class: 'keymap' },
        setting('Command bar', 'Search destinations, devices and actions.', kbd('Ctrl', 'K')),
        setting('Command bar (quick)', 'When you are not typing in a box.', kbd('/')),
        setting('Close inspector or command bar', null, kbd('Esc')),
        ...ALL_PLACES.map((p) => setting(`Go to ${p.title}`, p.blurb, kbd('G', p.key.toUpperCase()))))),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Account')),
      setting('Sign out of this browser', 'Other devices stay signed in. Manage them under Activity › Security.', out))));
  return () => {};
}
