// The menu: every section as a square key, plus the quick actions. Reached from the menu key in the strip, or by a long
// press on the home screen. Every old route still opens (the links are the same `#/name` addresses as always).
import { h, icon } from '../lib.js';
import { actions } from '../actions.js';

const SECTIONS = [
  ['home', 'house', 'Home', 'The desk modules'],
  ['live', 'activity', 'Live', 'CPU, memory, GPU, network, fans'],
  ['files', 'folder', 'Files', 'Send, fetch and back up files'],
  ['hub', 'workflow', 'Hub', 'Jobs, split tasks, training'],
  ['ai', 'bot', 'AI', 'Chat, shared and big models'],
  ['remote', 'monitor', 'Remote', 'Control the desktop'],
  ['terminal', 'square-terminal', 'Terminal', 'A shell on the laptop'],
  ['apps', 'layout-grid', 'Apps', 'Open and close apps'],
  ['history', 'chart-spline', 'History', 'Past CPU, memory, GPU and network'],
  ['devices', 'map-pin', 'Devices', 'Your tailnet, and where it is'],
  ['friends', 'users', 'Friends', 'Connect to friends’ hubs'],
  ['security', 'shield-check', 'Security', 'Devices, activity log, privacy'],
  ['setup', 'circle-help', 'Setup guide', 'HTTPS and blocked AI engines'],
];

export function mount(main) {
  const act = (name) => async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try { await actions[name]?.(); } finally { b.disabled = false; }
  };
  const tile = ([name, ic, title, sub]) => h('a', { class: 'tile', href: name === 'home' ? '#/home' : `#/${name}` }, icon(ic, 'lg'), h('strong', null, title), h('span', null, sub));
  const action = (ic, title, sub, name) => h('button', { class: 'tile', type: 'button', onclick: act(name) }, icon(ic, 'lg'), h('strong', null, title), h('span', null, sub));
  main.append(h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'Menu'), h('p', { class: 'sub' }, 'Every section of Tethernet'))),
    h('section', { class: 'tiles', 'aria-label': 'Sections' }, SECTIONS.map(tile)),
    h('div', { class: 'view-head' }, h('div', null, h('h2', { class: 'label' }, 'Keys'))),
    h('section', { class: 'tiles', 'aria-label': 'Quick actions' },
      h('a', { class: 'tile', href: '/desk/' }, icon('layout-dashboard', 'lg'), h('strong', null, 'Desk panel'), h('span', null, 'Full-screen widgets and controls')),
      action('lock', 'Lock laptop', 'Lock the screen now', 'lock'),
      action('monitor-off', 'Screen off', 'Turn the display off', 'screenOff'),
      action('smartphone', 'Open on phone', 'Show the address and QR code', 'phone'),
      action('sun-moon', 'Theme', 'Auto, light or dark', 'theme'),
      action('log-out', 'Sign out', 'Ask for the passcode again', 'signOut'))));
  return () => {};
}
