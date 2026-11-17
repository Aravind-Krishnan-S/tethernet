// Capability engine: turns each device's measured specs into a recommended share of a task.
//
// Inputs are what a worker measures about itself (see worker/tether-worker.js: benchmark()):
//   cores, memTotal, memFree, st (single-core speed), mt (all-core speed), busy (0..1 load before the test),
//   gpu {name, vramMb}, battery {percent, charging}, rttMs (round trip to the hub), platform.
//
// A device's weight depends on the kind of work. The split is each weight over the total, rounded to whole
// percents. Devices that would get under MIN_SHARE are dropped (the overhead isn't worth it) and the rest
// renormalised. When a data size is given, no device is asked to hold more than half its free memory.

import { adjust } from './hubhealth.js';

export const KINDS = {
  cpu: 'CPU-heavy (uses all cores)',
  gpu: 'GPU-heavy (needs an NVIDIA GPU)',
  memory: 'Memory-heavy (big working data)',
};

const MIN_SHARE = 5;
const MEM_BUDGET = 0.5; // fraction of free memory a shard may use

const gb = (b) => (b / 1024 ** 3).toFixed(b >= 10 * 1024 ** 3 ? 0 : 1);

/** Whole percents that sum to exactly 100, by largest remainder. */
export function toPercents(weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return weights.map(() => 0);
  const raw = weights.map((w) => (w / total) * 100);
  const out = raw.map(Math.floor);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) { if (left-- <= 0) break; out[i]++; }
  return out;
}

/** Splits `items` into whole-item counts by percent, summing exactly to items. */
export function toCounts(items, pcts) {
  const total = pcts.reduce((a, b) => a + b, 0);
  if (!(total > 0) || items <= 0) return pcts.map(() => 0);
  const raw = pcts.map((p) => (p / total) * items);
  const out = raw.map(Math.floor);
  let left = items - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) { if (left-- <= 0) break; out[i]++; }
  return out;
}

function baseWeight(kind, p) {
  if (kind === 'gpu') return p.gpu?.vramMb ? p.gpu.vramMb : 0;
  if (kind === 'memory') return Math.max(0, p.memFree || 0);
  return Math.max(0, (p.mt || 0) * (1 - Math.min(0.9, (p.busy || 0) * 0.9)));
}

function conditions(p) {
  let m = 1; const why = [];
  const b = p.battery;
  if (b && !b.charging) {
    const f = b.percent < 20 ? 0.2 : b.percent < 50 ? 0.6 : 0.85;
    m *= f; why.push(`on battery at ${b.percent}%, so it's given less (×${f})`);
  }
  if (p.platform === 'android') { m *= 0.8; why.push('phones slow down under sustained load (×0.8)'); }
  if (p.rttMs > 200) { m *= 0.8; why.push(`slow link to the hub (${Math.round(p.rttMs)} ms, ×0.8)`); }
  if (p.busy > 0.5) why.push(`already ${Math.round(p.busy * 100)}% busy`);
  return { m, why };
}

function describe(w) {
  const p = w.profile;
  const bits = [`${p.cores} core${p.cores === 1 ? '' : 's'}`, `${gb(p.memFree)} of ${gb(p.memTotal)} GB memory free`];
  if (p.gpu) bits.push(`${p.gpu.name}${p.gpu.vramMb ? `, ${(p.gpu.vramMb / 1024).toFixed(0)} GB` : ''}`);
  return bits.join(' · ');
}

/**
 * workers: [{ id, name, profile, online, shells }]; observed: Map(workerId -> items per second) from earlier runs.
 * Returns { devices, excluded, notes, basis }.
 */
export function recommend({ kind = 'cpu', workers, bytes = 0, observed = new Map() }) {
  const excluded = [];
  const usable = [];
  for (const w of workers) {
    if (!w.online) { excluded.push({ id: w.id, name: w.name, reason: 'Offline' }); continue; }
    if (!w.profile) { excluded.push({ id: w.id, name: w.name, reason: 'Not measured yet — it benchmarks itself on its first connection' }); continue; }
    if (kind === 'gpu' && !w.profile.gpu) { excluded.push({ id: w.id, name: w.name, reason: 'No NVIDIA GPU found' }); continue; }
    usable.push(w);
  }

  const notes = [];
  if (!usable.length) return { devices: [], excluded, notes: ['No device can take this kind of work right now.'], basis: 'benchmark' };

  // Benchmark-based weight, then refine with what these devices really did last time.
  const rows = usable.map((w) => {
    const cond = conditions(w.profile);
    const bench = baseWeight(kind, w.profile);
    return { w, bench, cond, obs: observed.get(w.id) };
  });
  let basis = 'benchmark';
  const calib = rows.filter((r) => r.obs > 0 && r.bench > 0).map((r) => r.obs / r.bench).sort((a, b) => a - b);
  if (calib.length) {
    const factor = calib[Math.floor(calib.length / 2)];
    for (const r of rows) r.weight = (r.obs > 0 ? r.obs : r.bench * factor) * r.cond.m;
    basis = rows.every((r) => r.obs > 0) ? 'previous runs' : 'mixed';
  } else {
    for (const r of rows) r.weight = r.bench * r.cond.m;
  }

  // What the device is doing right now (hot, already loaded, or its own availability settings say no): see hubhealth.js
  for (const r of rows) {
    r.adj = adjust(r.w.id);
    if (r.adj.multiplier === 0) { excluded.push({ id: r.w.id, name: r.w.name, reason: r.adj.reason || 'Not available right now' }); r.weight = 0; r.skipNote = true; }
    else r.weight *= r.adj.multiplier;
  }
  let live = rows.filter((r) => r.weight > 0);
  for (const r of rows) if (!(r.weight > 0) && !r.skipNote) excluded.push({ id: r.w.id, name: r.w.name, reason: 'Nothing to contribute for this kind of work' });
  if (!live.length) return { devices: [], excluded, notes: ['No device can take this kind of work right now.'], basis };

  // Share out the work by weight; when we know the data size, no device holds more than half its free memory.
  // Water-filling: a device that hits its cap is fixed there and the rest share what's left in proportion.
  const allocate = (list) => {
    const weights = list.map((r) => r.weight);
    if (!(bytes > 0)) return { shares: weights, overflow: false };
    const caps = list.map((r) => Math.max(0, (r.w.profile.memFree * MEM_BUDGET) / bytes));
    const frac = list.map(() => 0);
    const fixed = new Set();
    let remaining = 1;
    for (;;) {
      const free = list.map((_, i) => i).filter((i) => !fixed.has(i));
      const wsum = free.reduce((a, i) => a + weights[i], 0);
      if (!free.length || !(wsum > 0)) return { shares: frac, overflow: remaining > 1e-6 };
      const over = free.filter((i) => (weights[i] / wsum) * remaining > caps[i]);
      if (!over.length) { for (const i of free) frac[i] = (weights[i] / wsum) * remaining; return { shares: frac, overflow: false }; }
      for (const i of over) { frac[i] = caps[i]; fixed.add(i); remaining -= caps[i]; }
    }
  };

  let alloc = allocate(live);
  let pct = toPercents(alloc.shares);
  // Drop tiny shares, then share out again among the rest.
  while (live.length > 1 && pct.some((p) => p < MIN_SHARE)) {
    const drop = pct.indexOf(Math.min(...pct));
    excluded.push({ id: live[drop].w.id, name: live[drop].w.name, reason: `Would only get ${pct[drop]}% — not worth the setup` });
    live = live.filter((_, i) => i !== drop);
    alloc = allocate(live); pct = toPercents(alloc.shares);
  }
  if (alloc.overflow) notes.push('This much data doesn’t fit comfortably in the free memory of the available devices. Use smaller chunks, or add a device with more memory.');

  const top = Math.max(...live.map((r) => r.weight));
  const devices = live.map((r, i) => {
    const p = r.w.profile;
    const reasons = [describe(r.w)];
    if (kind === 'cpu') reasons.push(`CPU speed ${(r.bench / Math.max(1, Math.max(...live.map((x) => x.bench))) * 100).toFixed(0)}% of the fastest here`);
    if (r.obs > 0) reasons.push(`did ${r.obs.toFixed(2)} items/s on a similar task before`);
    reasons.push(...r.cond.why);
    if (r.adj?.reason) reasons.push(r.adj.reason);
    const share = bytes > 0 ? (bytes * pct[i]) / 100 : 0;
    const fits = bytes > 0 ? share <= p.memFree * MEM_BUDGET + 1 : true;
    if (!fits) reasons.push('its share of the data is bigger than half its free memory');
    return { id: r.w.id, name: r.w.name, pct: pct[i], relative: r.weight / top, reasons, bytes: share, fits, detail: describe(r.w) };
  });
  if (bytes > 0 && devices.some((d, i) => alloc.shares[i] < (live[i].weight / live.reduce((a, r) => a + r.weight, 0)) - 0.005)) {
    notes.push('Some devices were given less than their speed deserves because of how much memory they have free.');
  }
  if (devices.length === 1) notes.push('Only one device is suitable, so there is nothing to split. Add another worker to share the load.');
  return { devices, excluded, notes, basis };
}
