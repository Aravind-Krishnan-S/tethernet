// The alert strip: one line along the top of every screen. Problems show a red dot and a short plain-English label;
// when nothing is wrong it says so with an empty dot. Each item links to the place that explains it.
import { h } from './lib.js';
import { live } from './state.js';

const extra = { friends: 0 };
let rerender = null;

/** Called by the shell when it learns how many friends are waiting for an answer. */
export function setFriendRequests(n) {
  if (extra.friends === n) return;
  extra.friends = n;
  rerender?.();
}

function problems() {
  const out = [];
  const s = live.latest;
  if (!live.connected) out.push({ text: 'Reconnecting to the laptop', href: '#/live' });
  if (s) {
    const memPct = s.mem?.total ? (s.mem.used / s.mem.total) * 100 : 0;
    if (s.temps?.cpu != null && s.temps.cpu >= 90) out.push({ text: `CPU ${Math.round(s.temps.cpu)}°C hot`, href: '#/live' });
    const hot = (s.gpus || []).find((g) => g.sensors?.temp != null && g.sensors.temp >= 85);
    if (hot) out.push({ text: `GPU ${Math.round(hot.sensors.temp)}°C hot`, href: '#/live' });
    if (memPct >= 92) out.push({ text: `Memory ${Math.round(memPct)}% full`, href: '#/live' });
    const b = s.battery;
    const charging = b && ([6, 7, 8, 9].includes(b.status) || b.status === 2);
    if (b && b.percent != null && !charging && b.percent < 20) out.push({ text: `Battery ${b.percent}%`, href: '#/live' });
    const full = (s.volumes || []).find((v) => v.size && v.free / v.size < 0.05);
    if (full) out.push({ text: `Drive ${full.id} almost full`, href: '#/live' });
  }
  if (extra.friends > 0) out.push({ text: `${extra.friends} friend request${extra.friends > 1 ? 's' : ''}`, href: '#/friends' });
  return out;
}

/** Builds the strip; returns { el, destroy }. */
export function alertBar() {
  const list = h('ul', { class: 'alert-list' });
  const el = h('div', { class: 'alertbar', role: 'status', 'aria-live': 'polite', 'aria-label': 'Alerts' }, list);
  let last = '';
  const render = () => {
    const p = problems();
    const key = JSON.stringify(p);
    if (key === last) return;
    last = key;
    el.classList.toggle('has-alert', p.length > 0);
    list.replaceChildren(...(p.length
      ? p.map((a) => h('li', null, h('a', { href: a.href }, h('i', { class: 'adot', 'aria-hidden': 'true' }), a.text)))
      : [h('li', { class: 'ok' }, h('i', { class: 'adot calm', 'aria-hidden': 'true' }), 'All normal')]));
  };
  rerender = render;
  const offs = [live.on('tick', render), live.on('status', render)];
  render();
  return { el, destroy() { offs.forEach((o) => o()); if (rerender === render) rerender = null; } };
}
