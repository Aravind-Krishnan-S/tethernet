import { h, icon } from '../lib.js';
import { PLACES, SETTINGS, tabHash } from '../places.js';

// Phone: the bottom bar holds five places; the rest are here, with every tab inside them.
const HERE = ['ai', 'remote', 'activity'];

export function mount(main) {
  const places = [...PLACES.filter((p) => HERE.includes(p.id)), SETTINGS];
  const link = (href, ic, title, sub, lg = true) => h('div', { class: 'list-row' },
    h('a', { class: 'main-btn', href, style: { textDecoration: 'none', color: 'inherit' } },
      icon(ic, lg ? 'lg' : ''), h('span', { class: 'txt' }, h('strong', null, title), sub && h('span', null, sub)), icon('chevron-right', 'sm muted')));
  main.append(h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'More'), h('div', { class: 'sub' }, h('span', null, 'Search everything with the magnifier at the top.')))),
    ...places.map((p) => h('section', { class: 'panel', 'aria-label': p.title },
      h('div', { class: 'list' },
        link(tabHash(p.tabs[0]), p.icon, p.title, p.blurb),
        ...p.tabs.slice(1).map((t) => link(tabHash(t), 'corner-down-left', t.label, t.blurb, false)))))));
  return () => {};
}
