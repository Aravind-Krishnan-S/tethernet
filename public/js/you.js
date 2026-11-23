// You: this device and the account side of Tethernet: Tailscale accounts, friends, security, the setup guide, look and sign-out.
import { h, icon, clear, api, busy, store, osName } from './lib.js';
import { fleet } from './fleet.js';
import { createAccountPanel } from './views/tsaccount.js';

const ITEMS = [
  ['#/devices', 'map-pin', 'Devices and map', 'Everything on your tailnet, and where it is'],
  ['#/friends', 'users', 'Friends', 'Connect your hub to friends’ hubs'],
  ['#/security', 'shield-check', 'Security', 'Signed-in devices, the activity log and privacy'],
  ['#/ai', 'bot', 'AI models and chat', 'Chat, share models, big models, connect other apps'],
  ['#/setup', 'circle-help', 'Setup guide', 'HTTPS for phone location, and blocked AI engines'],
  ['/desk/', 'layout-dashboard', 'Desk panel', 'Turn this screen into a dashboard and touch deck'],
];

export function mount(main, params) {
  const ctx = params.ctx;
  const account = createAccountPanel();
  const me = h('div', { class: 'you-me' });
  const themeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Theme' });

  const drawTheme = () => {
    const cur = store.get('theme', 'auto');
    clear(themeSeg, [['auto', 'Match my device', 'sun-moon'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']].map(([k, label, ic]) =>
      h('button', { type: 'button', 'aria-pressed': String(k === cur), onclick: () => { ctx.setTheme(k); drawTheme(); } }, icon(ic, 'sm'), label)));
  };
  drawTheme();

  const drawMe = () => {
    const mine = fleet.devices.find((d) => d.you) || null;
    const hub = fleet.self();
    clear(me,
      h('span', { class: `sheet-icon k-${mine?.kind || 'computer'}` }, icon(mine?.icon || 'circle-user', 'lg')),
      h('div', { class: 'you-txt' }, h('strong', null, mine ? mine.name : 'This browser'),
        h('span', null, mine ? `${osName(mine.os)} · signed in to ${hub?.name || 'your hub'}` : `Signed in to ${hub?.name || 'your hub'}`)));
  };
  drawMe();
  const off = fleet.on(drawMe);

  const out = h('button', { class: 'btn danger block' }, icon('log-out'), 'Sign out of Tethernet');
  out.onclick = busy(out, () => ctx.signOut());
  const phone = h('button', { class: 'btn block', onclick: () => ctx.openConnect() }, icon('smartphone'), 'Open on a phone');

  main.append(h('div', { class: 'view you' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'You'), h('div', { class: 'sub' }, h('span', null, 'This device, your accounts and how Tethernet looks.')))),
    h('section', { class: 'panel' }, h('div', { class: 'panel-body you-card' }, me)),
    h('section', { class: 'panel' }, h('div', { class: 'list' }, ITEMS.map(([href, ic, title, sub]) =>
      h('div', { class: 'list-row' }, h('a', { class: 'main-btn', href, style: { textDecoration: 'none', color: 'inherit' } },
        icon(ic, 'lg'), h('span', { class: 'txt' }, h('strong', null, title), h('span', null, sub)), icon('chevron-right', 'sm muted')))))),
    account.el,
    h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'Look')), h('div', { class: 'panel-body' }, themeSeg)),
    h('div', { class: 'you-foot' }, phone, out)));
  return () => { off(); account.destroy(); };
}
