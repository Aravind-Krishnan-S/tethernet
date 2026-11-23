// "Your devices" as one list: Tailscale's devices, the hub's workers (they carry health and jobs), this PC's own live numbers
// and friends. Home, the device sheet, Activity and the scenes all read from here. Nothing new is asked of the server:
// /api/devices, /api/hub/status and /api/friends already exist.
import { api, store, osName } from './lib.js';
import { live } from './state.js';

export const GROUPS = [
  { key: 'pc', name: 'This PC' },
  { key: 'phones', name: 'Phones and tablets' },
  { key: 'computers', name: 'Other computers' },
  { key: 'servers', name: 'Servers' },
  { key: 'friends', name: 'Friends’ devices' },
];

const listeners = new Set();
let timers = [];
let tsData = null, hubData = null, friendData = null;
const friendDevs = new Map(); // friend id -> { status, devices, at } (asked only when the person taps; every look is logged on their hub)
const byKey = new Map();      // device key -> the (stable) device object

export const fleet = {
  devices: [],
  ready: false,
  tailnetOk: true,
  tailnetError: null,
  hub: null,        // /api/hub/status
  friends: null,    // /api/friends
  you: null,        // tailscale id of the device this browser is on

  on(fn) { listeners.add(fn); if (this.ready) fn(this); return () => listeners.delete(fn); },
  emit() { for (const fn of listeners) fn(this); },
  find(key) {
    if (key === 'self') return this.self();
    return byKey.get(key) || null;
  },
  self() { return this.devices.find((d) => d.self) || null; },
  localWorkerId() { return this.hub?.workers?.find((w) => w.local)?.id || null; },
  friendDevices(id) { return friendDevs.get(id) || null; },

  start() {
    this.stop();
    const run = (fn, ms) => { fn(); timers.push(setInterval(() => { if (!document.hidden) fn(); }, ms)); };
    run(loadTailscale, 25_000);
    run(loadHub, 4_000);
    run(loadFriends, 15_000);
    timers.push(live.on('tick', () => { if (this.ready) { rebuild(); fleet.emit(); } }));
    timers.push(live.on('system', () => { if (this.ready) { rebuild(); fleet.emit(); } }));
  },
  stop() {
    for (const t of timers) typeof t === 'function' ? t() : clearInterval(t);
    timers = [];
  },
  /** Reload everything now (after an action). */
  refresh() { return Promise.all([loadTailscale(), loadHub(), loadFriends()]); },

  /** Ask a friend's hub for its devices. The person tapped for this, so it is allowed to bother them if they chose "ask each time". */
  async askFriend(id) {
    const prev = friendDevs.get(id);
    const r = await api('/api/friends/view-devices', { id, request: prev?.request || null });
    friendDevs.set(id, { status: r.status, request: r.request || null, devices: r.devices || null, at: Date.now() });
    rebuild(); this.emit();
    return r;
  },

  /** Things that need a look: used by Home's status line and by Activity. */
  alerts() {
    const out = [];
    for (const r of this.friends?.requests || []) out.push({ id: `req-${r.id}`, level: 'ask', icon: 'users', title: `${r.name} wants to see your ${r.what}`, detail: 'Open Friends to answer.', link: '#/friends', ts: r.created });
    for (const d of this.devices) {
      if (d.kind === 'friend') continue;
      if (d.online && d.gate && d.gate.ok === false) out.push({ id: `pause-${d.key}`, level: 'warn', icon: 'hourglass', title: `${d.name} is paused`, detail: d.gate.why || 'It will take jobs again when conditions allow.', link: `#/device/${encodeURIComponent(d.key)}/health` });
      if (d.battery && d.battery.percent != null && d.battery.percent < 20 && !d.battery.onAc) out.push({ id: `bat-${d.key}`, level: 'warn', icon: 'battery-low', title: `${d.name} battery is low`, detail: `${d.battery.percent}% left and not charging.`, link: `#/device/${encodeURIComponent(d.key)}` });
      if (d.tempC != null && d.tempC >= 85) out.push({ id: `hot-${d.key}`, level: 'warn', icon: 'thermometer', title: `${d.name} is running hot`, detail: `${Math.round(d.tempC)} °C`, link: `#/device/${encodeURIComponent(d.key)}` });
    }
    if (hubData && hubData.mode === 'standby' && hubData.active) out.push({ id: 'standby', level: 'warn', icon: 'triangle-alert', title: 'A standby hub took over', detail: 'The primary hub isn’t reachable.', link: '#/hub' });
    if (tsData && tsData.ok === false) out.push({ id: 'tailnet', level: 'warn', icon: 'radio-tower', title: 'Tailscale isn’t connected on this PC', detail: tsData.error || `Tailscale is ${tsData.state}`, link: '#/devices' });
    return out;
  },
};

async function loadTailscale() {
  try { tsData = await api('/api/devices'); } catch { tsData = tsData || { ok: false, devices: [], error: 'Can’t reach the hub.' }; }
  done();
}
async function loadHub() {
  try { hubData = await api('/api/hub/status'); fleet.hub = hubData; } catch { /* keep the last */ }
  done();
}
async function loadFriends() {
  try { friendData = await api('/api/friends'); fleet.friends = friendData; } catch { /* keep the last */ }
  done();
}

function done() {
  if (!tsData && !hubData) return;
  rebuild();
  fleet.ready = true;
  fleet.emit();
}

const lc = (s) => String(s || '').toLowerCase();

function kindOf(os, name, self) {
  if (self) return 'computer';
  const o = lc(os), n = lc(name);
  if (o === 'ios' || o === 'android' || o === 'ipados' || /ipad|iphone|pixel|phone|tablet|galaxy/.test(n)) return 'phone';
  if (o === 'linux' || o === 'freebsd' || o === 'openbsd' || /server|nas|vps|pi$|raspberry/.test(n)) return 'server';
  return 'computer';
}

function iconFor(os, name, kind) {
  const o = lc(os), n = lc(name);
  if (/ipad|tablet/.test(n) || o === 'ipados') return 'tablet';
  if (/tv/.test(n)) return 'tv';
  if (kind === 'phone') return 'smartphone';
  if (kind === 'server') return 'server';
  if (kind === 'friend') return 'users';
  return 'laptop';
}

const defaultGroup = (kind, self) => (self ? 'pc' : { phone: 'phones', computer: 'computers', server: 'servers', friend: 'friends' }[kind]);

function put(key, fields) {
  let d = byKey.get(key);
  if (!d) { d = {}; byKey.set(key, d); }
  Object.assign(d, fields, { key });
  return d;
}

function rebuild() {
  const seen = new Set();
  const workers = hubData?.workers || [];
  const usedWorkers = new Set();
  const workerFor = (name, self) => {
    const w = (self && workers.find((x) => x.local)) || workers.find((x) => lc(x.name) === lc(name) && !usedWorkers.has(x.id));
    if (w) usedWorkers.add(w.id);
    return w || null;
  };

  for (const t of tsData?.devices || []) {
    const w = workerFor(t.name, t.self);
    const kind = kindOf(t.os, t.name, t.self);
    const d = put(t.id, {
      name: t.name, kind, group: defaultGroup(kind, t.self), icon: iconFor(t.os, t.name, kind), os: t.os, osName: osName(t.os),
      online: !!t.online, self: !!t.self, you: t.id === tsData.you, ips: t.ips || [], ip4: (t.ips || []).find((ip) => ip.includes('.')) || '', dns: t.dnsName,
      ts: t, worker: w, workerId: w?.id || null, lastSeen: t.lastSeen, location: t.location || null,
      connection: t.curAddr ? 'Direct' : t.relay ? `Through the ${String(t.relay).toUpperCase()} relay` : null,
    });
    seen.add(d.key);
  }
  fleet.you = tsData?.you || null;
  fleet.tailnetOk = tsData ? tsData.ok !== false : true;

  // Workers Tailscale doesn't know by name (a phone worker with its own label, or Tailscale not signed in).
  for (const w of workers) {
    if (usedWorkers.has(w.id)) continue;
    const kind = w.local ? 'computer' : kindOf(w.platform === 'android' ? 'android' : w.platform === 'win32' ? 'windows' : w.platform, w.name, false);
    const asSelf = w.local && ![...seen].some((k) => byKey.get(k).self);
    const d = put(`w:${w.id}`, {
      name: w.name, kind, group: defaultGroup(kind, asSelf), icon: iconFor(w.platform, w.name, kind), os: w.platform, osName: osName({ win32: 'windows', darwin: 'macos' }[w.platform] || w.platform || ''),
      online: !!w.online, self: !!asSelf, you: false, ips: [], ip4: '', dns: '', ts: null, worker: w, workerId: w.id, lastSeen: w.lastSeen, location: null, connection: null,
    });
    seen.add(d.key);
  }

  // The hub PC always exists, even before Tailscale or its worker answer.
  if (![...seen].some((k) => byKey.get(k).self)) {
    const name = live.system?.hostname || hubData?.host || 'This PC';
    put('self', { name, kind: 'computer', group: 'pc', icon: 'laptop', os: 'windows', osName: osName('windows'), online: true, self: true, you: false, ips: [], ip4: '', dns: '', ts: null, worker: null, workerId: null, lastSeen: null, location: null, connection: null });
    seen.add('self');
  }

  // Friends: one tile per friend's hub, or one per device once they've been asked.
  for (const f of friendData?.friends || []) {
    const asked = friendDevs.get(f.id);
    if (asked?.status === 'ok' && asked.devices?.length) {
      asked.devices.forEach((fd, i) => {
        const d = put(`f:${f.id}:${i}`, {
          name: fd.name, kind: 'friend', group: 'friends', icon: iconFor(fd.os, fd.name, /android|ios/i.test(fd.os) ? 'phone' : 'computer'), os: fd.os, osName: osName(fd.os),
          online: !!fd.online, self: false, you: false, ips: [], ip4: '', dns: '', ts: null, worker: null, workerId: null, lastSeen: fd.lastSeen || null, location: null, connection: null,
          friend: { id: f.id, name: f.name, hub: !!fd.hub },
        });
        seen.add(d.key);
      });
    } else {
      const d = put(`f:${f.id}`, {
        name: f.name, kind: 'friend', group: 'friends', icon: 'users', os: '', osName: '', online: !!(f.youCanReachThem && !f.lastError), self: false, you: false, ips: [], ip4: '', dns: '', ts: null, worker: null, workerId: null,
        lastSeen: f.lastSeen || null, location: null, connection: null, friend: { id: f.id, name: f.name, hub: true, pendingList: asked?.status === 'pending' || asked?.status === 'ask', denied: asked?.status === 'denied', canLook: !!f.youCanReachThem },
      });
      seen.add(d.key);
    }
  }

  // Live numbers: this PC from the metrics socket, everyone else from their worker's health report.
  for (const k of seen) {
    const d = byKey.get(k);
    d.battery = null; d.tempC = null; d.cpu = null; d.memPct = null; d.running = d.worker?.running || 0; d.gate = d.worker?.gate || null; d.health = d.worker?.health || null; d.uptimeS = null;
    if (d.self && live.latest) {
      const s = live.latest, b = s.battery;
      if (b && b.percent != null) { const charging = [6, 7, 8, 9].includes(b.status); d.battery = { percent: b.percent, charging, onAc: charging || b.status === 2, minutes: b.minutes }; }
      d.tempC = s.temps?.cpu ?? null; d.cpu = s.cpu; d.memPct = s.mem ? (s.mem.used / s.mem.total) * 100 : null; d.uptimeS = s.uptime ?? live.system?.uptime ?? null;
      d.online = true;
    } else if (d.health) {
      const hl = d.health;
      if (hl.battery && hl.battery.percent != null) d.battery = { percent: hl.battery.percent, charging: hl.battery.charging === true, onAc: hl.battery.charging === true };
      d.tempC = hl.temps?.cpu ?? hl.temps?.gpu ?? null; d.cpu = hl.cpu ?? null; d.memPct = hl.mem?.usedPct ?? null; d.uptimeS = hl.uptimeS ?? null;
    }
  }

  // Forget devices that vanished (a revoked worker, a friend removed).
  for (const k of [...byKey.keys()]) if (!seen.has(k)) byKey.delete(k);

  const order = (a, b) => (b.self - a.self) || (b.online - a.online) || a.name.localeCompare(b.name);
  fleet.devices = [...byKey.values()].sort(order);
}

// ---------- layout: groups, names and order, remembered ----------

export function loadLayout() {
  const l = store.get('homeLayout', null);
  return { names: l?.names || {}, order: l?.order || {}, groupOf: l?.groupOf || {} };
}
export function saveLayout(l) { store.set('homeLayout', l); }

export function groupName(layout, key) { return layout.names[key] || GROUPS.find((g) => g.key === key)?.name || key; }

/** [{ key, name, devices }] for every group, devices in the saved order. */
export function arrange(devices, layout) {
  const groups = GROUPS.map((g) => ({ key: g.key, name: groupName(layout, g.key), devices: [] }));
  const at = (k) => groups.find((g) => g.key === k);
  for (const d of devices) (at(layout.groupOf[d.key]) || at(d.group)).devices.push(d);
  for (const g of groups) {
    const ord = layout.order[g.key] || [];
    const rank = (d) => { const i = ord.indexOf(d.key); return i < 0 ? 1e6 : i; };
    g.devices.sort((a, b) => rank(a) - rank(b)); // stable: unranked ones keep the default order
  }
  return groups;
}
