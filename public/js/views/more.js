import { h, icon } from '../lib.js';

const ITEMS = [
  ['files', 'folder', 'Files', 'Send, fetch and back up files'],
  ['terminal', 'square-terminal', 'Terminal', 'A shell on the laptop'],
  ['history', 'chart-spline', 'History', 'Past CPU, memory, GPU and network use'],
  ['devices', 'map-pin', 'Devices', 'Everything on your tailnet, and where it is'],
  ['friends', 'users', 'Friends', 'Connect your hub to friends’ hubs'],
  ['security', 'shield-check', 'Security', 'Signed-in devices, activity log and privacy'],
  ['setup', 'circle-help', 'Setup guide', 'HTTPS for phone location, and blocked AI engines'],
];

export function mount(main) {
  main.append(h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'More'))),
    h('section', { class: 'panel' }, h('div', { class: 'list' }, ITEMS.map(([name, ic, title, sub]) =>
      h('div', { class: 'list-row' },
        h('a', { class: 'main-btn', href: `#/${name}`, style: { textDecoration: 'none', color: 'inherit' } },
          icon(ic, 'lg'), h('span', { class: 'txt' }, h('strong', null, title), h('span', null, sub)), icon('chevron-right', 'sm muted'))))))));
  return () => {};
}
