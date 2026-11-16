// Turns cumulative GPU counters into Task Manager-style utilization, and adds NVIDIA sensors.
import { execFile } from 'node:child_process';
import { listOf } from './util.js';

const ENGINE_NAMES = {
  '3d': '3D', copy: 'Copy', videodecode: 'Video Decode', videoencode: 'Video Encode', videoprocessing: 'Video Processing',
  compute: 'Compute', cuda: 'CUDA', security: 'Security', graphics: 'Graphics', overlay: 'Overlay', vr: 'VR',
};
const engineName = (raw) => {
  const base = raw.toLowerCase().replace(/_\d+$/, '');
  return ENGINE_NAMES[base] || base.replace(/^./, (c) => c.toUpperCase());
};

const ENG_RE = /^pid_(\d+)_luid_(0x[0-9a-f]+_0x[0-9a-f]+)_phys_(\d+)_eng_(\d+)_engtype_(.+)$/i;
const MEM_RE = /^luid_(0x[0-9a-f]+_0x[0-9a-f]+)_phys_\d+$/i;
const PMEM_RE = /^pid_(\d+)_luid_(0x[0-9a-f]+_0x[0-9a-f]+)_phys_\d+$/i;

export const vendorName = (id) => ({ 4318: 'NVIDIA', 32902: 'Intel', 4098: 'AMD', 5140: 'Microsoft' }[id] || null);

let prev = null; // { t, eng: Map<key, ticks> }

/**
 * adapters: [{ name, luid, vendor, dedicated, shared }] from DXGI.
 * Returns { gpus: [...], procs: Map<pid, { gpu, gpuIdx, engine, gpuMem }> }.
 */
export function computeGpu(raw, adapters) {
  const out = { gpus: [], procs: new Map() };
  if (!raw || !adapters?.length) return out;

  const index = new Map(adapters.map((a, i) => [a.luid.toLowerCase(), i]));
  const gpus = adapters.map((a, i) => ({
    index: i, name: a.name.replace(/\(R\)|\(TM\)/g, '').replace(/\s+/g, ' ').trim(), vendor: vendorName(a.vendor),
    luid: a.luid.toLowerCase(), util: 0, engines: {},
    dedicated: { used: 0, total: Number(a.dedicated) || 0 },
    shared: { used: 0, total: Number(a.shared) || 0 },
  }));

  const eng = new Map();
  for (const [k, v] of listOf(raw.eng)) eng.set(k.toLowerCase(), v);
  const dt = prev ? raw.t - prev.t : 0; // 100 ns ticks, same unit as Running Time

  if (dt > 0) {
    const engineSum = new Map(); // `${gpu}|${phys}_${eng}` -> { gpu, type, pct }
    for (const [key, ticks] of eng) {
      const m = ENG_RE.exec(key);
      if (!m) continue;
      const gi = index.get(m[2]);
      if (gi === undefined) continue;
      const before = prev.eng.get(key);
      if (before === undefined) continue;
      const pct = Math.max(0, Math.min(100, ((ticks - before) / dt) * 100));
      if (!pct) continue;
      const type = engineName(m[5]);
      const ek = `${gi}|${m[3]}_${m[4]}`;
      const e = engineSum.get(ek) || { gi, type, pct: 0 };
      e.pct += pct;
      engineSum.set(ek, e);

      // A process's GPU figure is its busiest engine, like Task Manager's GPU column.
      const pid = Number(m[1]);
      const p = out.procs.get(pid) || { gpu: 0, gpuIdx: null, engine: null, gpuMem: 0 };
      if (pct > p.gpu) Object.assign(p, { gpu: pct, gpuIdx: gi, engine: type });
      out.procs.set(pid, p);
    }
    for (const e of engineSum.values()) {
      const g = gpus[e.gi];
      const pct = Math.min(100, e.pct);
      g.util = Math.max(g.util, pct);
      g.engines[e.type] = Math.max(g.engines[e.type] || 0, pct);
    }
  }

  for (const [k, ded, sh] of listOf(raw.mem)) {
    const m = MEM_RE.exec(k);
    const gi = m && index.get(m[1].toLowerCase());
    if (gi === undefined || gi === null) continue;
    gpus[gi].dedicated.used = ded;
    gpus[gi].shared.used = sh;
  }
  for (const [k, ded, sh] of listOf(raw.pmem)) {
    const m = PMEM_RE.exec(k);
    if (!m || index.get(m[2].toLowerCase()) === undefined) continue;
    const pid = Number(m[1]);
    const p = out.procs.get(pid) || { gpu: 0, gpuIdx: null, engine: null, gpuMem: 0 };
    p.gpuMem += ded + sh;
    out.procs.set(pid, p);
  }

  prev = { t: raw.t, eng };
  let nv = 0; // the n-th NVIDIA adapter is the n-th GPU nvidia-smi lists
  const nvIndex = new Map(); // nvidia-smi's GPU number -> this adapter's index
  for (const g of gpus) {
    if (g.vendor !== 'NVIDIA') continue;
    g.sensors = nvidiaSensors(g, nv);
    nvIndex.set(nv, g.index);
    nv++;
    // Windows' GPU counters have no compute engine for CUDA work (training, inference), so they show ~0 % while the GPU is
    // flat out. The driver knows the real figure: when it is higher than what Windows sees, that is compute.
    const u = g.sensors.util;
    if (Number.isFinite(u) && u > g.util) { g.engines.Compute = Math.max(g.engines.Compute || 0, u); g.util = u; }
  }
  // The same for processes: nvidia-smi pmon knows which program is using the GPU (python.exe training, say).
  if (Date.now() - smi.at < 10_000) {
    for (const [pid, sm] of smi.procs) {
      const gi = nvIndex.get(sm.gpu);
      if (gi === undefined) continue;
      const p = out.procs.get(pid) || { gpu: 0, gpuIdx: null, engine: null, gpuMem: 0 };
      if (sm.sm > p.gpu) Object.assign(p, { gpu: sm.sm, gpuIdx: gi, engine: 'Compute' });
      out.procs.set(pid, p);
    }
  }
  out.gpus = gpus;
  return out;
}

export function resetGpu() { prev = null; }

// --- nvidia-smi ---
// Asking the driver wakes a sleeping laptop GPU and keeps it awake, which costs battery.
// So we only ask while Windows already sees it working, and report "idle" otherwise.

let smi = { at: 0, data: [], procs: new Map(), busy: false, missing: false, lastActive: 0 };
const SMI_EVERY_MS = 2000; // while the GPU is busy; each of the two reads takes about 70 ms
const STAY_AWAKE_MS = 20_000;

const AWAKE_VRAM = 256 * 1024 * 1024; // memory in use means the GPU is powered anyway

const numOrNull = (s) => (s && !/N\/A|Not Supported/i.test(s) && Number.isFinite(Number(s)) ? Number(s) : null);

/** One line per GPU: utilization.gpu,temperature.gpu,power.draw,clocks.gr,clocks.max.gr,pstate,fan.speed */
export function parseSmiQuery(text) {
  return String(text).trim().split('\n').filter(Boolean).map((line) => {
    const [util, temp, power, clock, clockMax, pstate, fan] = line.split(',').map((x) => x.trim());
    return { util: numOrNull(util), temp: numOrNull(temp), power: numOrNull(power), clock: numOrNull(clock), clockMax: numOrNull(clockMax), pstate: pstate || null, fan: numOrNull(fan) };
  });
}

/** `nvidia-smi pmon -s u`: "# gpu pid type sm mem enc dec ..." -> Map<pid, { gpu, sm }> for programs actually using the GPU. */
export function parsePmon(text) {
  const out = new Map();
  for (const line of String(text).split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const f = line.trim().split(/\s+/);
    const gpu = Number(f[0]), pid = Number(f[1]), sm = numOrNull(f[3]);
    if (Number.isFinite(gpu) && Number.isFinite(pid) && sm != null && sm > 0) out.set(pid, { gpu, sm });
  }
  return out;
}

/** For tests: pretend nvidia-smi answered. */
export function setSmiForTest(data, procs = new Map()) { smi = { at: Date.now(), data, procs, busy: true, missing: false, lastActive: Date.now() }; }

function pollSmi() {
  smi.busy = true;
  const finish = () => { smi.busy = false; smi.at = Date.now(); };
  execFile('nvidia-smi', ['--query-gpu=utilization.gpu,temperature.gpu,power.draw,clocks.gr,clocks.max.gr,pstate,fan.speed', '--format=csv,noheader,nounits'],
    { windowsHide: true, timeout: 4000 }, (err, stdout) => {
      if (err) { if (err.code === 'ENOENT') smi.missing = true; return finish(); }
      smi.data = parseSmiQuery(stdout);
      execFile('nvidia-smi', ['pmon', '-c', '1', '-s', 'u'], { windowsHide: true, timeout: 4000 }, (err2, out2) => {
        smi.procs = err2 ? new Map() : parsePmon(out2);
        finish();
      });
    });
}

function nvidiaSensors(g, n = 0) {
  const now = Date.now();
  if (g.util >= 1 || g.dedicated.used > AWAKE_VRAM) smi.lastActive = now;
  const active = now - smi.lastActive < STAY_AWAKE_MS;
  if (!active) return { state: 'idle' };
  if (smi.missing) return { state: 'unavailable' };
  if (!smi.busy && now - smi.at > SMI_EVERY_MS) pollSmi();
  const d = smi.data[n];
  return d ? { state: 'active', ...d } : { state: 'active' };
}
