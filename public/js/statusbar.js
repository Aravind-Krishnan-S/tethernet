// The status bar: the computer's vital signs, always visible. Along the bottom on computers, a compact strip under the top bar
// on phones. Every item is a link to the place where you can do something about it.
import { h, icon, rate, clear } from './lib.js';
import { live } from './state.js';
import { fleet } from './fleet.js';
import { gpuShortName } from './gpu.js';

const level = (v, warn = 75, bad = 90) => (v == null ? '' : v >= bad ? 'bad' : v >= warn ? 'warn' : '');
const p0 = (v) => `${Math.round(v)}%`;

export function createStatusBar() {
  const item = (id, ic, label, href, title) => {
    const val = h('span', { class: 'sb-v' }, '–');
    const el = h('a', { class: 'sb-item', id: `sb-${id}`, href, title }, icon(ic, 'sm'), h('span', { class: 'sb-k' }, label), val);
    return { el, val, set(text, tone = '', tip) { val.textContent = text; el.dataset.tone = tone; if (tip) el.title = tip; } };
  };
  const cpu = item('cpu', 'cpu', 'CPU', '#/live', 'CPU use: open Live');
  const gpu = item('gpu', 'microchip', 'GPU', '#/live', 'GPU use and temperature: open Live');
  const mem = item('mem', 'memory-stick', 'RAM', '#/processes', 'Memory in use: open Processes');
  const net = item('net', 'arrow-down-up', 'NET', '#/live', 'Network speed: open Live');
  const bat = item('bat', 'battery', 'BAT', '#/live', 'Battery: open Live');
  const ts = item('ts', 'radio-tower', 'Tailnet', '#/devices', 'Tailscale devices: open Devices');
  const jobs = item('jobs', 'workflow', 'Jobs', '#/hub', 'Jobs running now: open Work');
  const conn = h('span', { class: 'sb-conn' }, h('span', { class: 'dot' }), h('span', { class: 'sb-conn-t' }, 'Connecting…'));
  const el = h('footer', { class: 'statusbar', 'aria-label': 'Status' },
    h('div', { class: 'sb-scroll' }, cpu.el, gpu.el, mem.el, net.el, bat.el, ts.el, jobs.el), conn);
  gpu.el.hidden = true; bat.el.hidden = true;

  function readings(s) {
    if (!s) return;
    cpu.set(p0(s.cpu), level(s.cpu), `CPU ${p0(s.cpu)}${s.temps?.cpu != null ? `, ${Math.round(s.temps.cpu)} °C` : ''}: open Live`);
    if (s.temps?.cpu != null) cpu.val.textContent = `${p0(s.cpu)} ${Math.round(s.temps.cpu)}°`;
    const g = s.gpus?.[0];
    gpu.el.hidden = !g;
    if (g) {
      gpu.set(`${p0(g.util || 0)}${g.temp != null ? ` ${Math.round(g.temp)}°` : ''}`, level(g.util) || level(g.temp, 80, 90), `${gpuShortName(g.name)}: open Live`);
    }
    const m = (s.mem.used / s.mem.total) * 100;
    mem.set(p0(m), level(m, 80, 92));
    net.val.textContent = `↓${rate(s.net.rx).replace('/s', '')} ↑${rate(s.net.tx).replace('/s', '')}`;
    const b = s.battery;
    bat.el.hidden = !(b && b.percent != null);
    if (b && b.percent != null) {
      const charging = [6, 7, 8, 9].includes(b.status) || b.status === 2;
      bat.set(`${b.percent}%${charging ? ' ⚡' : ''}`, !charging && b.percent < 10 ? 'bad' : !charging && b.percent < 20 ? 'warn' : '');
    }
  }
  function fleetState() {
    const d = fleet.devices;
    if (d) {
      const total = d.devices.length, on = d.devices.filter((x) => x.online).length;
      if (d.ok) ts.set(`${on}/${total} online`, on < total ? '' : '', `Tailscale: ${d.tailnet || 'connected'}, ${on} of ${total} devices online`);
      else ts.set('offline', 'warn', d.error || 'Tailscale is not connected');
    } else if (fleet.error.devices) ts.set('unknown', 'warn');
    if (fleet.hub) {
      const c = fleet.jobCounts();
      jobs.set(c.running ? `${c.running} running${c.queued ? ` · ${c.queued}` : ''}` : c.queued ? `${c.queued} queued` : 'idle', c.failed && !c.running ? '' : '');
      jobs.el.dataset.live = c.running ? '1' : '';
    }
  }
  function status(ok) {
    const dot = conn.querySelector('.dot');
    dot.className = `dot ${ok ? 'on' : 'warn'}`;
    clear(conn.querySelector('.sb-conn-t'), ok ? 'Connected' : 'Reconnecting…');
  }

  const offs = [live.on('tick', readings), live.on('reset', () => readings(live.latest)), live.on('status', status), fleet.on(fleetState)];
  readings(live.latest); fleetState();
  return { el, destroy: () => offs.forEach((f) => f()) };
}
