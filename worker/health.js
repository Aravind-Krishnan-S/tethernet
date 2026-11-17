// What this device reports about its own health on every poll. Owner: the "health" worker.
//
// collect() is called every 2 s from the poll loop, so it must be cheap and must never throw. Anything slow (starting
// nvidia-smi, PowerShell, pmset) runs in the background and its last answer is cached; the first call after start
// simply leaves those fields out. Plain Node only: no native modules, so Windows, Linux, macOS and Termux all work.
import os from 'node:os';
import fs from 'node:fs';
import { execFile } from 'node:child_process';

const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const ANDROID = !!process.env.PREFIX?.includes('com.termux');
const PLATFORM = ANDROID ? 'android' : process.platform;

const round = (v, d = 1) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const safe = (fn, fallback = null) => { try { const v = fn(); return v === undefined ? fallback : v; } catch { return fallback; } };

/**
 * Runs `fn` at most every `everyMs`, in the background, and remembers the last answer. `get()` never waits.
 * If it fails, `failEveryMs` (longer) spaces out the retries, so a PC without an NVIDIA GPU does not keep trying.
 */
function background(fn, everyMs, failEveryMs = everyMs) {
  let value, at = 0, running = false, failed = false;
  return () => {
    const wait = failed ? failEveryMs : everyMs;
    if (!running && Date.now() - at >= wait) {
      running = true; at = Date.now();
      Promise.resolve().then(fn).then((v) => { value = v; failed = v == null; }, () => { failed = true; })
        .finally(() => { running = false; at = Date.now(); });
    }
    return value;
  };
}
/** Runs a program and resolves with its output; rejects on error or after the timeout. Never opens a window. */
const run = (file, args, timeout = 4000) => new Promise((resolve, reject) => {
  try { execFile(file, args, { windowsHide: true, timeout, maxBuffer: 256 * 1024 }, (err, out) => (err ? reject(err) : resolve(String(out)))); } catch (e) { reject(e); }
});

// ---------- parsers (exported so they can be tested with canned output) ----------

/** `nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits` */
export function parseNvidiaSmi(text) {
  const gpus = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const p = line.split(',').map((s) => s.trim());
    if (p.length < 5 || !p[0]) continue;
    const n = (s) => { const v = Number(s); return Number.isFinite(v) ? v : null; }; // "[N/A]" becomes null
    gpus.push({ name: p[0].slice(0, 60), util: n(p[1]), memUsedMb: n(p[2]), memTotalMb: n(p[3]), temp: n(p[4]) });
    if (gpus.length >= 8) break;
  }
  return gpus;
}

/** PowerShell: Get-CimInstance Win32_Battery | Select EstimatedChargeRemaining, BatteryStatus | ConvertTo-Json */
export function parseWinBattery(text) {
  let j = null;
  try { j = JSON.parse(String(text).trim() || 'null'); } catch { return null; }
  if (Array.isArray(j)) j = j[0];
  if (!j || !Number.isFinite(Number(j.EstimatedChargeRemaining))) return null;
  // BatteryStatus: 1 discharging, 4 low, 5 critical; 2 on AC, 3 full, 6-9 charging, 11 partly charged.
  const status = Number(j.BatteryStatus);
  return { percent: clamp(Math.round(Number(j.EstimatedChargeRemaining)), 0, 100), charging: [2, 3, 6, 7, 8, 9, 11].includes(status) ? true : [1, 4, 5].includes(status) ? false : null };
}

/** macOS `pmset -g batt` */
export function parsePmset(text) {
  const t = String(text || '');
  const m = /(\d{1,3})%;\s*([A-Za-z ]+)/.exec(t);
  if (!m) return null;
  const state = m[2].trim().toLowerCase();
  return { percent: clamp(Number(m[1]), 0, 100), charging: state.startsWith('discharging') ? false : /charging|charged|finishing/.test(state) ? true : /ac power/i.test(t) ? true : null };
}

/** Termux:API `termux-battery-status` (JSON). Also gives the battery temperature, the best "device temperature" on a phone. */
export function parseTermuxBattery(text) {
  let j = null;
  try { j = JSON.parse(String(text).trim()); } catch { return null; }
  if (!j || !Number.isFinite(Number(j.percentage))) return null;
  const st = String(j.status || '').toUpperCase();
  return { percent: clamp(Math.round(Number(j.percentage)), 0, 100), charging: st === 'DISCHARGING' ? false : st === 'CHARGING' || st === 'FULL' ? true : null, temp: Number.isFinite(Number(j.temperature)) ? Number(j.temperature) : null };
}

// ---------- CPU ----------

const cpuTimes = () => {
  let idle = 0, total = 0;
  for (const c of os.cpus()) { const t = c.times; idle += t.idle; total += t.user + t.nice + t.sys + t.idle + t.irq; }
  return { idle, total };
};
let prevCpu = safe(cpuTimes), prevAt = Date.now(), lastCpu = null;

/** % busy since the previous call. Calls closer than 0.5 s apart reuse the last answer (a tiny interval is mostly noise). */
function cpuPercent() {
  const now = Date.now();
  if (now - prevAt < 500) return lastCpu;
  const cur = safe(cpuTimes);
  if (cur && prevCpu && cur.total > prevCpu.total) lastCpu = round(clamp(100 * (1 - (cur.idle - prevCpu.idle) / (cur.total - prevCpu.total)), 0, 100));
  else if (!cur) { // Android blocks /proc/stat, so os.cpus() is empty: estimate from the load average instead
    const l = os.loadavg()[0];
    lastCpu = l > 0 ? round(clamp((l / Math.max(1, os.availableParallelism?.() || os.cpus().length || 1)) * 100, 0, 100)) : null;
  }
  prevCpu = cur; prevAt = now;
  return lastCpu;
}

// ---------- slower things, cached ----------

const readNum = (f) => { const n = Number(fs.readFileSync(f, 'utf8').trim()); return Number.isFinite(n) ? n : null; };

/** Linux/Android: capacity and state of the first battery in /sys (instant, no process). */
function sysBattery() {
  const root = '/sys/class/power_supply';
  for (const d of safe(() => fs.readdirSync(root), [])) {
    if (!/^(BAT|battery)/i.test(d)) continue;
    const percent = safe(() => readNum(`${root}/${d}/capacity`));
    if (percent === null) continue;
    const st = safe(() => fs.readFileSync(`${root}/${d}/status`, 'utf8').trim().toLowerCase(), '');
    return { percent: clamp(Math.round(percent), 0, 100), charging: st === 'discharging' ? false : /charging|full/.test(st) ? true : null };
  }
  return null;
}

/** Linux: the CPU package temperature from the thermal zones (milli-degrees), preferring zones named like a CPU. */
function sysTemp() {
  const root = '/sys/class/thermal';
  const zones = safe(() => fs.readdirSync(root).filter((d) => d.startsWith('thermal_zone')).slice(0, 16), []);
  let best = null, any = null;
  for (const z of zones) {
    const raw = safe(() => readNum(`${root}/${z}/temp`));
    if (raw === null) continue;
    const c = raw > 1000 ? raw / 1000 : raw;
    if (!(c > 0 && c < 150)) continue;
    const type = safe(() => fs.readFileSync(`${root}/${z}/type`, 'utf8').trim().toLowerCase(), '');
    if (/x86_pkg|cpu|soc|core/.test(type)) best = Math.max(best ?? 0, c);
    any = Math.max(any ?? 0, c);
  }
  return best ?? any;
}

const battery = background(async () => {
  if (WIN) return parseWinBattery(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-CimInstance Win32_Battery | Select-Object EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress'], 8000));
  if (MAC) return parsePmset(await run('pmset', ['-g', 'batt']));
  const sys = sysBattery();
  if (sys) return sys;
  if (ANDROID) return parseTermuxBattery(await run('termux-battery-status', []));
  return null;
}, WIN ? 30_000 : 15_000, 10 * 60_000); // a desktop has no battery: do not keep asking
const nvidia = background(async () => {
  const gpus = parseNvidiaSmi(await run('nvidia-smi', ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu', '--format=csv,noheader,nounits'], 3000));
  return gpus.length ? gpus : null;
}, 10_000, 5 * 60_000);
const cached = (ms, fn) => { let at = 0, v = null; return () => { if (Date.now() - at >= ms) { at = Date.now(); v = safe(fn); } return v; }; };
const disk = cached(30_000, () => {
  const s = fs.statfsSync(os.homedir());
  const total = (s.blocks * s.bsize) / 1024 ** 3, free = (s.bavail * s.bsize) / 1024 ** 3;
  return total > 0 ? { freeGb: round(free), totalGb: round(total) } : null;
});
const linuxTemp = cached(10_000, () => (process.platform === 'linux' ? sysTemp() : null));

// ---------- the report ----------

/** Returns the small health object for this device (see docs/HUB-AI.md). Fields that cannot be read are null or missing. */
export function collect() {
  try {
    const total = os.totalmem(), free = os.freemem();
    const out = { at: Date.now(), cpu: safe(cpuPercent), platform: PLATFORM };
    const load = safe(() => os.loadavg()[0]);
    out.load1 = !WIN && load > 0 ? round(load, 2) : null; // Windows has no load average
    out.mem = total > 0 ? { usedPct: round(clamp(100 * (1 - free / total), 0, 100)), totalGb: round(total / 1024 ** 3) } : null;
    const b = safe(battery);
    out.battery = b ? { percent: b.percent, charging: b.charging } : null;
    const gpus = safe(nvidia) || [];
    const cpuT = ANDROID ? (b?.temp ?? null) : linuxTemp(); // on a phone the battery temperature stands in for the device temperature
    const gpuT = gpus.map((g) => g.temp).filter((t) => t != null).sort((x, y) => y - x)[0] ?? null;
    out.temps = cpuT != null || gpuT != null ? { cpu: cpuT, gpu: gpuT } : null;
    out.gpus = gpus;
    out.disk = disk();
    out.uptimeS = safe(() => Math.round(os.uptime()));
    return out;
  } catch { return null; }
}
