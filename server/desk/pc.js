// PhoneBox's SystemMonitor and ProcessMonitor shapes, built from what Tethernet's sampler already measures
// (server/metrics.js), so the desk panel adds no second sampler.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import * as metrics from '../metrics.js';
import * as apps from '../apps.js';

const GB = 1024 ** 3;
const r1 = (v) => Math.round(v * 10) / 10;

const integratedByName = (name) => {
  const n = name.toLowerCase();
  if (n.includes('intel')) return !/\barc\s*(\(tm\)\s*)?[ab]\d{3}/i.test(name);
  if (n.includes('radeon') || n.startsWith('amd')) return /graphics\s*$/i.test(name) && !/\brx\s*\d{3,4}/i.test(name);
  return false;
};

function gpuInfo(g) {
  const s = g.sensors || {};
  const integrated = integratedByName(g.name) || (!g.dedicated?.total && g.shared?.total > 0);
  return {
    name: g.name,
    util: g.util ?? null,
    temp: s.temp ?? null,
    power: s.power ?? null,
    powerLimit: null,
    vramUsed: g.dedicated?.total ? r1(g.dedicated.used / GB) : null,
    vramTotal: g.dedicated?.total ? r1(g.dedicated.total / GB) : null,
    fan: s.fan ?? null,
    clock: s.clock ?? null,
    vendor: g.vendor ? g.vendor.toLowerCase() : null,
    source: s.state === 'active' && s.temp != null ? 'windows+nvidia-smi' : 'windows',
    integrated,
    hotSpot: null, memTemp: null, memClock: null,
    sharedUsed: g.shared?.total ? r1(g.shared.used / GB) : null,
    sharedTotal: g.shared?.total ? r1(g.shared.total / GB) : null,
    powerPct: null, fanRpm: null, tempMax: null, driver: null,
  };
}

/** SystemMonitor.Snapshot(): null until the sampler has two readings. */
export function snapshot() {
  const l = metrics.latest;
  if (!l) return null;
  // the main GPU first: discrete before integrated, then the most video memory (Gpus.Compose)
  const gpus = (l.gpus || []).map(gpuInfo).map((g, i) => [g, i])
    .sort((a, b) => (a[0].integrated - b[0].integrated) || ((b[0].vramTotal ?? 0) - (a[0].vramTotal ?? 0)) || (a[1] - b[1])).map(([g]) => g);
  return {
    cpu: r1(l.cpu),
    battery: l.battery ? { percent: Math.round(l.battery.percent), charging: [2, 6, 7, 8, 9].includes(l.battery.status) } : null, // laptops only; status 2 = on mains, 6-9 = charging
    cpuTemp: l.temps?.cpu ?? null, // from the ASUS helper (server/power.js helperTemps); null without it
    cpuName: os.cpus()[0]?.model.trim() || '',
    ramUsedGb: r1(l.mem.used / GB),
    ramTotalGb: r1(l.mem.total / GB),
    gpu: gpus[0] ?? null,
    netDownBps: Math.round(l.net.rx),
    netUpBps: Math.round(l.net.tx),
    disks: (l.volumes || []).filter((v) => v && v.size > 0).map((v) => ({ name: v.id, usedGb: r1((v.size - v.free) / GB), totalGb: r1(v.size / GB) })),
    uptimeSec: Math.round(os.uptime()),
    gpus,
  };
}

// ---------- processes ----------

// Processes Windows needs, or whose termination would break the session (ProcessMonitor.Protected), plus Tethernet's own.
const PROTECTED = new Set(['System', 'Idle', 'Registry', 'smss', 'csrss', 'wininit', 'winlogon', 'services', 'lsass', 'lsaiso',
  'svchost', 'dwm', 'fontdrvhost', 'sihost', 'ctfmon', 'explorer', 'taskhostw', 'audiodg', 'spoolsv',
  'Memory Compression', 'Secure System', 'LsaIso', 'conhost', 'dllhost', 'WUDFHost', 'SearchHost',
  'StartMenuExperienceHost', 'ShellExperienceHost', 'TextInputHost', 'LockApp', 'SecurityHealthService',
  'MsMpEng', 'NisSrv', 'smartscreen', 'RuntimeBroker', 'ApplicationFrameHost', 'SystemSettingsBroker',
  'tailscaled', 'tailscale-ipn'].map((s) => s.toLowerCase()));
export const isProtected = (name) => PROTECTED.has(String(name).toLowerCase());

/** Process groups by process name, from the sampler's last tick. */
function groups() {
  const map = new Map();
  for (const a of metrics.latest?.apps || []) {
    for (const p of a.procs) {
      const key = String(a.exe || a.name).toLowerCase();
      let g = map.get(key);
      if (!g) map.set(key, (g = { name: a.exe || a.name, title: a.name, count: 0, cpu: 0, mem: 0, gpu: 0, gpuMem: 0, procs: [] }));
      g.count++; g.cpu += p.cpu; g.mem += p.mem; g.gpu = Math.min(100, g.gpu + (p.gpu || 0)); g.gpuMem += p.gpuMem || 0; g.procs.push(p);
    }
  }
  return [...map.values()];
}

export function procs(top = 40) {
  const icons = iconIndex();
  const all = groups().map((g) => ({
    name: g.name, title: g.title || g.name, count: g.count, cpu: r1(g.cpu), memMb: Math.round(g.mem / 1048576),
    gpu: r1(g.gpu), gpuMb: Math.round(g.gpuMem / 1048576),
    locked: isProtected(g.name) || g.procs.some((p) => p.pid === process.pid), hasIcon: !!icons?.get(g.name.toLowerCase()) || !!icons?.get(String(g.title).toLowerCase()),
  })).sort((a, b) => b.cpu - a.cpu || b.memMb - a.memMb);
  // The list is cut by CPU, so a program that mostly uses the GPU (a training run, a game) could fall off it: the heaviest
  // GPU users get a place first (at most a quarter of the list), the rest is filled by CPU. Never more than `top` entries.
  const n = Math.min(200, Math.max(1, top));
  const gpuHeavy = all.filter((g) => g.gpu > 0 || g.gpuMb > 0).sort((a, b) => b.gpu - a.gpu || b.gpuMb - a.gpuMb).slice(0, Math.max(1, Math.floor(n / 4)));
  const keep = new Set(gpuHeavy.map((g) => g.name));
  const groupsOut = gpuHeavy.concat(all.filter((g) => !keep.has(g.name)).slice(0, n - gpuHeavy.length)).sort((a, b) => b.cpu - a.cpu || b.memMb - a.memMb);
  return { total: all.reduce((s, g) => s + g.count, 0), groupCount: all.length, groups: groupsOut };
}

export function detail(name) {
  const g = groups().find((x) => x.name.toLowerCase() === String(name).toLowerCase());
  const locked = isProtected(name);
  return {
    name, title: g?.title || name, locked,
    instances: (g?.procs || []).map((p) => ({
      pid: p.pid, cpu: r1(p.cpu), memMb: Math.round(p.mem / 1048576), gpu: r1(p.gpu || 0), gpuMb: Math.round((p.gpuMem || 0) / 1048576), startedAt: null, session: null,
      window: p.title || null, args: null, locked: locked || p.pid === process.pid,
    })).sort((a, b) => b.cpu - a.cpu || b.memMb - a.memMb),
  };
}

/** Ends every instance of a name (ProcessMonitor.Kill); { killed, failed, error }. */
export async function killName(name) {
  if (!String(name || '').trim()) return { killed: 0, failed: 0, error: 'no name given' };
  if (isProtected(name)) return { killed: 0, failed: 0, error: `${name} is protected and cannot be terminated` };
  const g = groups().find((x) => x.name.toLowerCase() === String(name).toLowerCase());
  if (!g) return { killed: 0, failed: 0, error: 'process not found' };
  let killed = 0, failed = 0;
  for (const p of g.procs) {
    if (p.pid === process.pid) { failed++; continue; }
    try { await apps.closeProcess(p.pid, true); killed++; } catch { failed++; }
  }
  return { killed, failed, error: killed === 0 ? 'access denied (it may be running as administrator)' : null };
}

/** Ends one process (ProcessMonitor.KillPid). Child processes are left to Windows: closeProcess ends the one pid. */
export async function killPid(pid) {
  if (pid === process.pid) return { killed: 0, failed: 0, error: 'that is Tethernet itself' };
  const g = groups().find((x) => x.procs.some((p) => p.pid === pid));
  if (!g) return { killed: 0, failed: 0, error: 'process not found' };
  if (isProtected(g.name)) return { killed: 0, failed: 0, error: `${g.name} is protected and cannot be terminated` };
  try { await apps.closeProcess(pid, true); return { killed: 1, failed: 0, error: null }; }
  catch (e) { return { killed: 0, failed: 1, error: 'could not terminate: ' + (e.message || 'access denied').split('\n')[0] }; }
}

// ---------- icons: Tethernet's Start menu app icons, matched by exe name or app name ----------

let iconMap = null;
let iconLoading = false;

function iconIndex() {
  if (iconMap || iconLoading || process.platform !== 'win32') return iconMap;
  iconLoading = true;
  apps.listApps().then(({ apps: list }) => {
    const m = new Map();
    for (const a of list) {
      if (!a.icon) continue;
      const exe = String(a.appId || '').split(/[\\/!]/).pop().replace(/\.exe$/i, '').toLowerCase();
      if (exe && !m.has(exe)) m.set(exe, a.icon);
      const n = String(a.name || '').toLowerCase();
      if (n && !m.has(n)) m.set(n, a.icon);
    }
    iconMap = m;
  }).catch(() => { iconMap = new Map(); }).finally(() => { iconLoading = false; });
  return iconMap;
}

/** The PNG for a process group, or null. */
export function iconFile(name) {
  const m = iconIndex();
  if (!m) return null;
  const key = String(name || '').toLowerCase();
  const g = groups().find((x) => x.name.toLowerCase() === key);
  const file = m.get(key) || (g && m.get(String(g.title).toLowerCase()));
  if (!file) return null;
  const full = path.join(apps.ICON_DIR, path.basename(file));
  return fs.existsSync(full) ? full : null;
}

/** Lower-case process names running now (rules: process-running). */
export function processNames() {
  return new Set(groups().map((g) => g.name.toLowerCase()));
}
