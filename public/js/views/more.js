import { h, icon } from '../lib.js';
import { openConnectDialog } from '../connectqr.js';

// [route, icon, title, what it is, only shown on a phone-sized screen]
const PAGES = [
  ['hub', 'workflow', 'Hub', 'Share work across your devices: jobs, split tasks, training', true],
  ['devices', 'map-pin', 'Devices', 'Everything on your tailnet, and where it is'],
  ['apps', 'layout-grid', 'Apps', 'Open anything from the Start menu'],
  ['history', 'chart-spline', 'History', 'Past CPU, memory, GPU and network use'],
  ['terminal', 'square-terminal', 'Terminal', 'A shell on the laptop'],
  ['friends', 'users', 'Friends', 'Connect your hub to friends’ hubs'],
  ['security', 'shield-check', 'Security', 'Signed-in devices, activity log and privacy'],
  ['setup', 'circle-help', 'Setup guide', 'HTTPS for phone location, and blocked AI engines'],
];

const row = (tag, attrs, ic, title, sub) => h(tag, { class: 'main-btn', ...attrs, style: { textDecoration: 'none', color: 'inherit', width: '100%' } },
  icon(ic, 'lg'), h('span', { class: 'txt' }, h('strong', null, title), h('span', null, sub)), icon('chevron-right', 'sm muted'));

export function mount(main) {
  main.append(h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'More'))),
    h('section', { class: 'panel' }, h('div', { class: 'list' }, PAGES.map(([name, ic, title, sub, phoneOnly]) =>
      h('div', { class: `list-row${phoneOnly ? ' only-narrow' : ''}` }, row('a', { href: `#/${name}` }, ic, title, sub))))),
    h('section', { class: 'panel' }, h('div', { class: 'list' },
      h('div', { class: 'list-row' }, row('a', { href: '#/settings' }, 'settings', 'Settings', 'Colour, theme and style')),
      h('div', { class: 'list-row' }, row('a', { href: '/desk/' }, 'layout-dashboard', 'Desk panel', 'Use this device as a full-screen dashboard and touch deck')),
      h('div', { class: 'list-row' }, row('button', { type: 'button', onclick: openConnectDialog }, 'smartphone', 'Open on phone', 'Show the address and a QR code'))))));
  return () => {};
}
