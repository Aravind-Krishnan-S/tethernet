import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import readline from 'node:readline';
import os from 'node:os';
import path from 'node:path';
import { db } from './db.js';
import { PS_DIR } from './config.js';
import { computeGpu, resetGpu } from './gpu.js';
import { helperTemps } from './power.js';
import { listOf } from './util.js';

const TICK_MS = 2000;
const LIVE_POINTS = 300; // 10 minutes of 2 s ticks
const SAMPLE_EVERY_MS = 10_000;
const APP_SAMPLE_EVERY_MS = 60_000;
const APP_KEEP = 25;

export const metrics = new EventEmitter();
metrics.setMaxListeners(100);

const cores = os.cpus().length;
let prevCpu = cpuTimes();
let prevTick = null; // { t, nics: Map<id, {rx, tx}>, disk, procCpu: Map<pid, seconds> }
let slow = { volumes: [], battery: null, gpus: [] };

export let latest = null;
export const live = []; // [t, cpu, memUsed, rx, tx, dread, dwrite, [gpuUtil...]]

const sampleAcc = newAcc();
const gpuAcc = new Map(); // gpu name -> { util, mem, n }
const appAcc = new Map(); // app -> { cpu, mem, gpu, gpuMem }
let appAccTicks = 0;
let lastSampleWrite = Date.now();
let lastAppWrite = Date.now();

const insertSample = db.prepare('INSERT OR REPLACE INTO samples VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
const insertApp = db.prepare('INSERT INTO app_samples (ts, app, cpu, mem, gpu, gpu_mem) VALUES (?, ?, ?, ?, ?, ?)');
const insertGpu = db.prepare('INSERT INTO gpu_samples VALUES (?, ?, ?, ?)');

export function systemInfo() {
  return {
    hostname: os.hostname(),
    platform: os.platform(),
    os: os.version(),
    release: os.release(),
    cpuModel: os.cpus()[0]?.model.trim(),
    cores,
    memTotal: os.totalmem(),
    uptime: os.uptime(),
    gpus: (latest?.gpus || []).map((g) => ({ index: g.index, name: g.name, vendor: g.vendor })),
  };
}

function cpuTimes() {
  let idle = 0, total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

// Armoury Crate stores its mode as a bit value (1 Windows, 2 Silent, 4 Performance, 8 Turbo, 16 Manual).
const ASUS_MODES = { 1: 'Windows', 2: 'Silent', 4: 'Performance', 8: 'Turbo', 16: 'Manual' };

function powerInfo(p) {
  if (!p) return null;
  return {
    onAc: !!p.ac,
    batterySaver: !!p.saver,
    mode: p.overlay?.name || null, // Windows "power mode"
    plan: p.plan || null, // the power plan; ASUS laptops name theirs after the fan mode
    fanMode: p.asusMode != null ? { name: ASUS_MODES[p.asusMode] || `Mode ${p.asusMode}`, source: 'Armoury Crate' } : null,
  };
}

function newAcc() {
  return { n: 0, cpu: 0, mem: 0, rx: 0, tx: 0, dread: 0, dwrite: 0 };
}

function handleTick(raw) {
  const t = raw.t;
  const now = cpuTimes();
  const dTotal = now.total - prevCpu.total;
  const cpu = dTotal > 0 ? Math.max(0, Math.min(100, (1 - (now.idle - prevCpu.idle) / dTotal) * 100)) : 0;
  prevCpu = now;

  const memTotal = os.totalmem();
  const memUsed = memTotal - os.freemem();
  if (raw.slow) slow = raw.slow;

  const procCpu = new Map();
  const dt = prevTick ? (t - prevTick.t) / 1000 : 0;
  const groups = new Map();
  const gpu = computeGpu(raw.gpu, slow.gpus);

  for (const [pid, name, desc, cpuSec, ws, title] of listOf(raw.procs)) {
    if (pid === 0) continue; // System Idle Process
    procCpu.set(pid, cpuSec);
    const before = prevTick?.procCpu.get(pid);
    const pct = dt > 0 && before !== undefined ? Math.max(0, ((cpuSec - before) / dt / cores) * 100) : 0;
    const gp = gpu.procs.get(pid);
    const key = desc || name;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { name: key, exe: name, cpu: 0, mem: 0, gpu: 0, gpuMem: 0, gpuIdx: null, procs: [] }));
    g.cpu += pct;
    g.mem += ws;
    if (gp) {
      if (gp.gpu > 0 && (g.gpuIdx === null || gp.gpu > 0.5)) g.gpuIdx = gp.gpuIdx;
      g.gpu = Math.min(100, g.gpu + gp.gpu);
      g.gpuMem += gp.gpuMem;
    }
    g.procs.push({ pid, cpu: pct, mem: ws, gpu: gp?.gpu || 0, gpuMem: gp?.gpuMem || 0, gpuIdx: gp?.gpuIdx ?? null, engine: gp?.engine || null, title: title || '' });
  }

  const rate = (cur, prev) => (prev !== undefined && dt > 0 ? Math.max(0, (cur - prev) / dt) : 0);
  // Only adapters seen last tick count; a newly connected adapter's lifetime total is not traffic.
  const nics = new Map(listOf(raw.nics).map(([id, r, s]) => [id, { rx: r, tx: s }]));
  let rx = 0, tx = 0;
  for (const [id, n] of nics) {
    const p = prevTick?.nics.get(id);
    if (!p) continue;
    rx += rate(n.rx, p.rx);
    tx += rate(n.tx, p.tx);
  }
  const dread = raw.disk ? rate(raw.disk.read, prevTick?.disk?.read) : 0;
  const dwrite = raw.disk ? rate(raw.disk.write, prevTick?.disk?.write) : 0;
  const first = !prevTick;
  prevTick = { t, nics, disk: raw.disk, procCpu };
  if (first) return; // rates need two ticks

  const apps = [...groups.values()];
  for (const g of apps) {
    g.procs.sort((a, b) => b.cpu - a.cpu || b.mem - a.mem);
    g.windows = g.procs.filter((p) => p.title).map((p) => ({ pid: p.pid, title: p.title }));
  }

  latest = {
    t, cpu, cores,
    mem: { used: memUsed, total: memTotal },
    net: { rx, tx },
    disk: { read: dread, write: dwrite },
    volumes: slow.volumes || [],
    battery: slow.battery,
    power: powerInfo(slow.power),
    uptime: os.uptime(),
    gpus: gpu.gpus,
    temps: helperTemps(), // { cpu, gpu, source } from the ASUS helper, or null
    apps: apps.sort((a, b) => b.cpu - a.cpu || b.mem - a.mem),
  };

  live.push([t, cpu, memUsed, rx, tx, dread, dwrite, gpu.gpus.map((g) => g.util)]);
  if (live.length > LIVE_POINTS) live.shift();

  // A failed history write must never stop the live view.
  try { record(latest); } catch (e) { console.error('history write failed:', e.message); }
  metrics.emit('tick', latest);
}

function transaction(fn) {
  db.exec('BEGIN');
  try { fn(); db.exec('COMMIT'); }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

function record(s) {
  const a = sampleAcc;
  a.n++; a.cpu += s.cpu; a.mem += s.mem.used; a.rx += s.net.rx; a.tx += s.net.tx;
  a.dread += s.disk.read; a.dwrite += s.disk.write;

  for (const gp of s.gpus) {
    let e = gpuAcc.get(gp.name);
    if (!e) gpuAcc.set(gp.name, (e = { util: 0, mem: 0, n: 0 }));
    e.util += gp.util; e.mem += gp.dedicated.used + gp.shared.used; e.n++;
  }

  appAccTicks++;
  for (const g of s.apps) {
    let e = appAcc.get(g.name);
    if (!e) appAcc.set(g.name, (e = { cpu: 0, mem: 0, gpu: 0, gpuMem: 0 }));
    e.cpu += g.cpu;
    e.mem += g.mem;
    e.gpu += g.gpu;
    e.gpuMem += g.gpuMem;
  }

  const now = Date.now();
  if (now - lastSampleWrite >= SAMPLE_EVERY_MS && a.n) {
    // Take the totals and reset first, so a failed write drops one sample instead of growing forever.
    const n = a.n, sum = { ...a };
    const gpuRows = [...gpuAcc];
    Object.assign(a, newAcc());
    gpuAcc.clear();
    lastSampleWrite = now;
    transaction(() => {
      insertSample.run(now, sum.cpu / n, sum.mem / n, s.mem.total, sum.rx / n, sum.tx / n, sum.dread / n, sum.dwrite / n, s.battery?.percent ?? null);
      for (const [name, e] of gpuRows) insertGpu.run(now, name, e.util / e.n, e.mem / e.n);
    });
  }

  if (now - lastAppWrite >= APP_SAMPLE_EVERY_MS && appAccTicks) {
    const n = appAccTicks;
    const rows = [...appAcc.entries()].map(([app, e]) => ({ app, cpu: e.cpu / n, mem: e.mem / n, gpu: e.gpu / n, gpuMem: e.gpuMem / n }));
    const keep = new Set([
      ...[...rows].sort((x, y) => y.cpu - x.cpu).slice(0, APP_KEEP),
      ...[...rows].sort((x, y) => y.mem - x.mem).slice(0, APP_KEEP),
      ...rows.filter((r) => r.gpu >= 0.1 || r.gpuMem > 64 * 1024 * 1024).sort((x, y) => y.gpu - x.gpu).slice(0, APP_KEEP),
    ]);
    appAcc.clear();
    appAccTicks = 0;
    lastAppWrite = now;
    transaction(() => { for (const r of keep) insertApp.run(now, r.app, r.cpu, r.mem, r.gpu, r.gpuMem); });
  }
}

let child = null;
export function startSampler() {
  child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(PS_DIR, 'sampler.ps1'),
    '-IntervalMs', String(TICK_MS), '-ParentPid', String(process.pid)], { windowsHide: true });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    if (!line.startsWith('{')) return;
    try { handleTick(JSON.parse(line)); } catch (e) { console.error('sampler parse error', e.message); }
  });
  child.stderr.on('data', (d) => console.error('[sampler]', String(d).trim()));
  child.on('exit', (code) => {
    console.error(`sampler exited (${code}); restarting in 3 s`);
    prevTick = null;
    resetGpu();
    setTimeout(startSampler, 3000);
  });
}

export function stopSampler() {
  child?.removeAllListeners('exit');
  child?.kill();
}

const RANGES = {
  '1h': { ms: 3_600_000, bucket: 10_000 },
  '6h': { ms: 6 * 3_600_000, bucket: 60_000 },
  '24h': { ms: 24 * 3_600_000, bucket: 5 * 60_000 },
  '7d': { ms: 7 * 86_400_000, bucket: 30 * 60_000 },
  '30d': { ms: 30 * 86_400_000, bucket: 2 * 3_600_000 },
};

export function history(range) {
  if (!RANGES[range]) range = '24h';
  const r = RANGES[range];
  const from = Date.now() - r.ms;
  const rows = db.prepare(`
    SELECT (ts / ?) * ? AS b, AVG(cpu) cpu, MAX(cpu) cpu_max, AVG(mem) mem, MAX(mem_total) mem_total,
           AVG(rx) rx, AVG(tx) tx, AVG(dread) dread, AVG(dwrite) dwrite
    FROM samples WHERE ts >= ? GROUP BY b ORDER BY b
  `).all(r.bucket, r.bucket, from);
  // GPU series line up with the same buckets; a GPU with no row in a bucket gets null.
  const gpuRows = db.prepare(`
    SELECT (ts / ?) * ? AS b, gpu, AVG(util) util, MAX(util) util_max, AVG(mem) mem
    FROM gpu_samples WHERE ts >= ? GROUP BY b, gpu
  `).all(r.bucket, r.bucket, from);
  const order = (latest?.gpus || []).map((g) => g.name);
  for (const row of gpuRows) if (!order.includes(row.gpu)) order.push(row.gpu);
  const byBucket = new Map();
  for (const row of gpuRows) {
    if (!byBucket.has(row.b)) byBucket.set(row.b, new Map());
    byBucket.get(row.b).set(row.gpu, row);
  }
  const gpus = order.map((name) => ({
    name,
    util: rows.map((x) => byBucket.get(x.b)?.get(name)?.util ?? null),
    utilMax: rows.map((x) => byBucket.get(x.b)?.get(name)?.util_max ?? null),
    mem: rows.map((x) => byBucket.get(x.b)?.get(name)?.mem ?? null),
  }));

  return {
    range, from, to: Date.now(), bucket: r.bucket,
    points: rows.map((x) => [x.b, x.cpu, x.cpu_max, x.mem, x.mem_total, x.rx, x.tx, x.dread, x.dwrite]),
    gpus,
  };
}

export function topApps(from, to, limit = 15) {
  const minutes = Math.max(1, (to - from) / 60_000);
  const rows = db.prepare(`
    SELECT app, SUM(cpu) cpu_sum, MAX(cpu) cpu_max, AVG(mem) mem_avg, MAX(mem) mem_max, COUNT(*) n,
           SUM(COALESCE(gpu, 0)) gpu_sum, MAX(gpu) gpu_max, AVG(gpu_mem) gpu_mem
    FROM app_samples WHERE ts > ? AND ts <= ? GROUP BY app
  `).all(from, to);
  // Average over the whole window (minutes absent = idle), so a 5-minute spike doesn't look like all-day use.
  const apps = rows.map((r) => ({
    name: r.app,
    cpu: r.cpu_sum / minutes,
    cpuMax: r.cpu_max,
    cpuMinutes: (r.cpu_sum / 100) * cores, // core-minutes of CPU time
    mem: r.mem_avg,
    memMax: r.mem_max,
    gpu: r.gpu_sum / minutes,
    gpuMax: r.gpu_max ?? 0,
    gpuMem: r.gpu_mem ?? 0,
    activeMinutes: r.n,
  }));
  return {
    from, to,
    byCpu: [...apps].sort((a, b) => b.cpu - a.cpu).slice(0, limit),
    byMem: [...apps].sort((a, b) => b.mem - a.mem).slice(0, limit),
    byGpu: apps.filter((a) => a.gpuMax > 0 || a.gpuMem > 0).sort((a, b) => b.gpu - a.gpu || b.gpuMem - a.gpuMem).slice(0, limit),
  };
}
