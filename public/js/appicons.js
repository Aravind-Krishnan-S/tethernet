// Maps running process names ("Google Chrome") to Start menu icons where the names line up.
import { h, api, initials } from './lib.js';

let byName = null;
let pending = null;

export function loadAppIcons() {
  pending ??= api('/api/apps').then((d) => {
    byName = new Map(d.apps.filter((a) => a.icon).map((a) => [a.name.toLowerCase(), a.icon]));
    return d;
  }).catch(() => { byName = new Map(); pending = null; });
  return pending;
}

export function appIcon(name, iconFile) {
  const file = iconFile || byName?.get(String(name).toLowerCase());
  if (file) return h('img', { src: `/app-icons/${file}`, alt: '', loading: 'lazy', decoding: 'async' });
  return h('span', { class: 'ph', 'aria-hidden': 'true' }, initials(name));
}
