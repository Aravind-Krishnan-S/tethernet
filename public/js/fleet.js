// One shared, lightweight poll of what the cockpit needs everywhere: the tailnet's devices, the hub (workers and jobs),
// and waiting friend requests. The status bar, the Overview, the command bar and the inspector all read from here.
import { api, osIcon } from './lib.js';
import { live } from './state.js';

const listeners = new Set();
let timers = [];
let running = false;

export const fleet = {
  devices: null, // /api/devices
  hub: null, // /api/hub/status
  requests: 0, // friend requests waiting for an answer
  error: { devices: null, hub: null },
  loaded: { devices: false, hub: false },

  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  emit() { for (const fn of listeners) { try { fn(this); } catch (e) { console.error(e); } } },

  start() {
    if (running) return;
    running = true;
    const every = (fn, ms) => { fn(); timers.push(setInterval(() => { if (!document.hidden) fn(); }, ms)); };
    every(() => this.loadDevices(), 15_000);
    every(() => this.loadHub(), 4_000);
    every(() => this.loadFriends(), 10_000);
  },
  stop() {
    running = false;
    timers.forEach(clearInterval);
    timers = [];
    this.devices = null; this.hub = null; this.requests = 0; this.loaded = { devices: false, hub: false };
  },
  async loadDevices() {
    try { this.devices = await api('/api/devices'); this.error.devices = null; }
    catch (e) { this.error.devices = e.message; }
    this.loaded.devices = true;
    if (running) this.emit();
  },
  async loadHub() {
    try { this.hub = await api('/api/hub/status'); this.error.hub = null; }
    catch (e) { this.error.hub = e.message; }
    this.loaded.hub = true;
    if (running) this.emit();
  },
  async loadFriends() {
    try { const f = await api('/api/friends'); this.friends = f; this.requests = (f.requests || []).length; }
    catch { /* friends are optional */ }
    if (running) this.emit();
  },
  refresh() { return Promise.all([this.loadDevices(), this.loadHub()]); },

  /** Jobs that are being worked on right now. */
  jobCounts() {
    const c = this.hub?.counts || {};
    return { running: (c.running || 0) + (c.cancelling || 0), queued: c.queued || 0, failed: c.failed || 0 };
  },

  /**
   * One row per device, merging the tailnet list, the hub's workers and (for this computer) the live readings.
   * Workers that aren't on the tailnet list still get a row, so nothing the hub knows about is hidden.
   */
  rows() {
    const dev = this.devices?.devices || [];
    const workers = this.hub?.workers || [];
    const used = new Set();
    const lower = (s) => String(s || '').toLowerCase();
    const rows = dev.map((d) => {
      const w = (d.self ? workers.find((x) => x.local) : null) || workers.find((x) => !used.has(x.id) && lower(x.name) === lower(d.name));
      if (w) used.add(w.id);
      return build(d, w);
    });
    for (const w of workers) if (!used.has(w.id)) rows.push(build(null, w));
    if (!rows.some((r) => r.self) && live.system) rows.unshift(build(null, null, true));
    return rows.sort((a, b) => (b.self - a.self) || (b.online - a.online) || a.name.localeCompare(b.name));
  },

  row(id) { return this.rows().find((r) => r.id === id) || null; },
};

function build(d, w, synthSelf = false) {
  const self = synthSelf || !!d?.self || !!w?.local;
  const l = self ? live.latest : null;
  const hh = w?.health || null;
  const online = synthSelf ? true : d ? !!d.online : !!w?.online;
  const os = d?.os || (w?.platform === 'win32' ? 'windows' : w?.platform) || (self ? 'windows' : '');
  const battery = l?.battery && l.battery.percent != null
    ? { percent: l.battery.percent, charging: [6, 7, 8, 9].includes(l.battery.status) || l.battery.status === 2 }
    : hh?.battery ? { percent: hh.battery.percent, charging: !!hh.battery.charging } : null;
  const gpu = l?.gpus?.length ? Math.max(...l.gpus.map((g) => g.util || 0)) : hh?.gpus?.length ? Math.max(...hh.gpus.map((g) => g.util || 0)) : null;
  const temps = l?.temps ? [l.temps.cpu, ...(l.gpus || []).map((g) => g.temp)] : hh?.temps ? [hh.temps.cpu, hh.temps.gpu, ...(hh.gpus || []).map((g) => g.temp)] : [];
  const hot = temps.filter((t) => typeof t === 'number');
  const name = d?.name || w?.name || live.system?.hostname || 'This computer';
  return {
    id: d ? `dev:${d.id}` : w ? `worker:${w.id}` : 'self',
    name, self, you: !!d && d.id === fleet.devices?.you, online,
    os, kind: osIcon(os), device: d, worker: w,
    ip: d?.ips?.find((ip) => ip.includes('.')) || '',
    conn: d ? (d.self ? 'Hub' : d.curAddr ? 'Direct' : d.relay ? `${String(d.relay).toUpperCase()} relay` : d.online ? 'Tailscale' : '') : (w ? 'Worker' : ''),
    lastSeen: d?.lastSeen || w?.lastSeen || null,
    location: d?.location || null,
    cpu: l ? l.cpu : typeof hh?.cpu === 'number' ? hh.cpu : null,
    mem: l ? (l.mem.used / l.mem.total) * 100 : typeof hh?.mem?.usedPct === 'number' ? hh.mem.usedPct : null,
    gpu, battery,
    temp: hot.length ? Math.max(...hot) : null,
    running: w?.running || 0,
    gate: w?.gate && w.gate.ok === false ? (w.gate.why || 'paused') : null,
  };
}
