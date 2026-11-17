// Device health and scheduling policies for the Hub tab. Owner: the "health" worker (see docs/HUB-AI.md).
//
// Two jobs:
//   1. Remember what each worker last reported about itself (CPU, memory, battery, temperatures...) plus a short
//      history for sparklines. A worker is only semi-trusted, so everything is validated and clamped on the way in.
//   2. Apply a per-device policy ("only while charging", "not between 22:00 and 07:00", "pause above 80% CPU")
//      before the hub hands that device a new job. A job that is already running is never killed by policy.
//
// The decision logic (`evaluate`, `adjustFor`, `quietWindow`, `validatePolicy`, `sanitizeHealth`) is pure and takes
// the clock as an argument, so it can be tested without a hub. The rest wires it to the database and the routes.
import { db, getSetting, setSetting } from './db.js';
import { helperTemps } from './power.js';
import * as hub from './hub.js'; // only used inside functions, never at load time (hub.js imports this file too)

const httpError = (status, message) => Object.assign(new Error(message), { status });

// ---------- policy ----------

export const DEFAULT_POLICY = Object.freeze({
  enabled: true, onlyCharging: false, minBattery: 0, maxCpu: 100, maxTempC: 0, quiet: Object.freeze([]), maxJobs: null,
});
const POLICY_KEYS = Object.keys(DEFAULT_POLICY);
const MAX_QUIET_WINDOWS = 14;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const toMinutes = (s) => { const m = HHMM.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const isInt = (v) => typeof v === 'number' && Number.isInteger(v);

/**
 * Strict check of what a person submitted. `base` is what is saved now: fields left out keep their saved value,
 * so a client can send just the one setting it changed. Throws a 400 in plain words for the first mistake.
 */
export function validatePolicy(raw, base = DEFAULT_POLICY) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw httpError(400, 'The availability settings are missing.');
  for (const k of Object.keys(raw)) if (!POLICY_KEYS.includes(k)) throw httpError(400, `“${k.slice(0, 40)}” isn’t an availability setting.`);
  const p = { ...base, quiet: [...base.quiet] };
  if ('enabled' in raw) { if (typeof raw.enabled !== 'boolean') throw httpError(400, '“Allow jobs” must be on or off.'); p.enabled = raw.enabled; }
  if ('onlyCharging' in raw) { if (typeof raw.onlyCharging !== 'boolean') throw httpError(400, '“Only while charging” must be on or off.'); p.onlyCharging = raw.onlyCharging; }
  if ('minBattery' in raw) {
    if (!isInt(raw.minBattery) || raw.minBattery < 0 || raw.minBattery > 100) throw httpError(400, 'Minimum battery must be a whole number from 0 to 100.');
    p.minBattery = raw.minBattery;
  }
  if ('maxCpu' in raw) {
    // Below 10% nothing would ever run, which is better said by switching the device off.
    if (!isInt(raw.maxCpu) || raw.maxCpu < 10 || raw.maxCpu > 100) throw httpError(400, 'The CPU limit must be a whole number from 10 to 100 (100 means no limit).');
    p.maxCpu = raw.maxCpu;
  }
  if ('maxTempC' in raw) {
    if (!isInt(raw.maxTempC) || (raw.maxTempC !== 0 && (raw.maxTempC < 30 || raw.maxTempC > 110))) throw httpError(400, 'The temperature limit must be 0 (off) or a whole number from 30 to 110 °C.');
    p.maxTempC = raw.maxTempC;
  }
  if ('maxJobs' in raw) {
    if (raw.maxJobs !== null && (!isInt(raw.maxJobs) || raw.maxJobs < 1 || raw.maxJobs > 64)) throw httpError(400, 'The job limit must be empty (no limit) or a whole number from 1 to 64.');
    p.maxJobs = raw.maxJobs;
  }
  if ('quiet' in raw) {
    if (!Array.isArray(raw.quiet)) throw httpError(400, 'Quiet hours must be a list.');
    if (raw.quiet.length > MAX_QUIET_WINDOWS) throw httpError(400, `At most ${MAX_QUIET_WINDOWS} quiet-hours entries are allowed.`);
    p.quiet = raw.quiet.map((w, i) => {
      const n = i + 1;
      if (!w || typeof w !== 'object' || Array.isArray(w)) throw httpError(400, `Quiet hours entry ${n} is not valid.`);
      if (!Array.isArray(w.days) || !w.days.length || !w.days.every((d) => isInt(d) && d >= 0 && d <= 6)) throw httpError(400, `Quiet hours entry ${n}: pick at least one day.`);
      if (typeof w.from !== 'string' || toMinutes(w.from) === null || typeof w.to !== 'string' || toMinutes(w.to) === null) throw httpError(400, `Quiet hours entry ${n}: times must look like 22:00.`);
      if (w.from === w.to) throw httpError(400, `Quiet hours entry ${n}: the start and end times are the same. For all day, pick 00:00 to 23:59.`);
      return { days: [...new Set(w.days)].sort((a, b) => a - b), from: w.from, to: w.to };
    });
  }
  return p;
}

/** Lenient read of a stored policy: anything missing or damaged falls back to the default instead of failing. */
export function normalizePolicy(stored) {
  const out = { ...DEFAULT_POLICY, quiet: [] };
  if (!stored || typeof stored !== 'object') return out;
  for (const k of POLICY_KEYS) {
    if (!(k in stored)) continue;
    try { Object.assign(out, validatePolicy({ [k]: stored[k] }, out)); } catch { /* keep the default for this field */ }
  }
  return out;
}

/** The quiet-hours entry covering `date` (the hub's local time), or null. A window belongs to the day it starts on. */
export function quietWindow(quiet, date) {
  const m = date.getHours() * 60 + date.getMinutes();
  const day = date.getDay();
  const yesterday = (day + 6) % 7;
  for (const w of quiet || []) {
    const f = toMinutes(w.from), t = toMinutes(w.to);
    if (f === null || t === null || f === t) continue;
    if (f < t) { if (w.days.includes(day) && m >= f && m < t) return w; }
    else if ((w.days.includes(day) && m >= f) || (w.days.includes(yesterday) && m < t)) return w; // crosses midnight
  }
  return null;
}

// ---------- what a worker reports ----------

const STALE_S = 30; // a report older than this says nothing about the device right now (it polls every 2 s)
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, n);
const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v * 10) / 10 : null);
const temp = (v) => num(v, 1, 149);

/** Turns whatever a worker sent into the small, safe shape the rest of the hub relies on, or null. */
export function sanitizeHealth(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const mem = raw.mem && typeof raw.mem === 'object' ? { usedPct: num(raw.mem.usedPct, 0, 100), totalGb: num(raw.mem.totalGb, 0, 1e6) } : null;
  const b = raw.battery && typeof raw.battery === 'object' ? raw.battery : null;
  const battery = b && num(b.percent, 0, 100) !== null ? { percent: Math.round(b.percent), charging: typeof b.charging === 'boolean' ? b.charging : null } : null;
  const t = raw.temps && typeof raw.temps === 'object' ? { cpu: temp(raw.temps.cpu), gpu: temp(raw.temps.gpu) } : null;
  const gpus = (Array.isArray(raw.gpus) ? raw.gpus : []).slice(0, 8).filter((g) => g && typeof g === 'object').map((g) => ({
    name: clean(g.name, 60) || 'GPU', util: num(g.util, 0, 100), memUsedMb: num(g.memUsedMb, 0, 1e7), memTotalMb: num(g.memTotalMb, 0, 1e7), temp: temp(g.temp),
  }));
  const disk = raw.disk && typeof raw.disk === 'object' ? { freeGb: num(raw.disk.freeGb, 0, 1e7), totalGb: num(raw.disk.totalGb, 0, 1e7) } : null;
  return {
    at: now, // our clock, not the worker's: a wrong clock on a device must not make its report look fresh or ancient
    cpu: num(raw.cpu, 0, 100), load1: num(raw.load1, 0, 1e4),
    mem: mem && (mem.usedPct !== null || mem.totalGb !== null) ? mem : null,
    battery, temps: t && (t.cpu !== null || t.gpu !== null) ? t : null, gpus,
    disk: disk && (disk.freeGb !== null || disk.totalGb !== null) ? disk : null,
    uptimeS: num(raw.uptimeS, 0, 1e9), platform: clean(raw.platform, 20) || null,
  };
}

// ---------- the decision (pure) ----------

const hottest = (health, temps) => {
  const all = [temps?.cpu, temps?.gpu, ...(health?.gpus || []).map((g) => g.temp)].filter((v) => typeof v === 'number');
  return all.length ? Math.max(...all) : null;
};
const average = (a) => a.reduce((x, y) => x + y, 0) / a.length;
/** Average of the last 3 CPU readings, or null while there are fewer than 3 (one early spike must not block a device). */
export const recentCpu = (cpus) => { const last = (cpus || []).filter((v) => typeof v === 'number').slice(-3); return last.length === 3 ? average(last) : null; };

/**
 * Can this device take a new job right now?
 * in: { policy, health (sanitized or null), ageS, cpus: [recent cpu readings, oldest first], temps (override for health.temps),
 *       running (jobs running there now), date (a Date; the hub's local time) }
 * out: { ok: true } or { ok: false, why }. A device without a fresh report is judged only by the switch, quiet hours and
 * job limit, so old workers that report nothing are never stranded.
 */
export function evaluate({ policy, health = null, ageS = Infinity, cpus = [], temps = null, running = 0, date = new Date() }) {
  const p = policy || DEFAULT_POLICY;
  if (!p.enabled) return { ok: false, why: 'Turned off for this device in its availability settings.' };
  const q = quietWindow(p.quiet, date);
  if (q) return { ok: false, why: `Quiet hours until ${q.to}.` };
  if (p.maxJobs != null && running >= p.maxJobs) return { ok: false, why: `Already running ${running} job${running === 1 ? '' : 's'}, which is its limit.` };
  if (!health || ageS > STALE_S) return { ok: true };

  const b = health.battery; // no battery (a desktop) or unknown charging state never blocks: that would strand mains devices
  if (p.onlyCharging && b && b.charging === false) return { ok: false, why: `Only runs jobs while charging, and it is on battery (${b.percent}%).` };
  if (p.minBattery > 0 && b && b.percent < p.minBattery) return { ok: false, why: `Battery is at ${b.percent}%, below the ${p.minBattery}% minimum.` };
  const hot = hottest(health, temps || health.temps);
  if (p.maxTempC > 0 && hot !== null && hot > p.maxTempC) return { ok: false, why: `Running hot at ${Math.round(hot)} °C, above the ${p.maxTempC} °C limit.` };
  const cpu = recentCpu(cpus);
  if (p.maxCpu < 100 && cpu !== null && cpu > p.maxCpu) return { ok: false, why: `CPU has averaged ${Math.round(cpu)}% lately, above the ${p.maxCpu}% limit.` };
  return { ok: true };
}

/**
 * How much work the recommendation engine should give this device, from 0 to 1, with a plain reason.
 * Policy pauses count as 0; heat and load only reduce the share (the engine already measured idle load once, so these
 * are gentle). No usable report means 1.
 */
export function adjustFor({ gate, health, ageS = Infinity, cpus = [], temps = null }) {
  if (gate && !gate.ok) return { multiplier: 0, reason: gate.why };
  if (!health || ageS > STALE_S) return { multiplier: 1, reason: '' };
  let m = 1; const why = [];
  const hot = hottest(health, temps || health.temps);
  if (hot !== null) {
    if (hot >= 90) { m *= 0.3; why.push(`very hot (${Math.round(hot)} °C), so it will slow itself down`); }
    else if (hot >= 80) { m *= 0.6; why.push(`running hot (${Math.round(hot)} °C)`); }
    else if (hot >= 70) { m *= 0.85; why.push(`warm (${Math.round(hot)} °C)`); }
  }
  const cpu = recentCpu(cpus);
  if (cpu !== null) {
    if (cpu > 85) { m *= 0.6; why.push(`already ${Math.round(cpu)}% busy`); }
    else if (cpu > 60) { m *= 0.85; why.push(`${Math.round(cpu)}% busy`); }
  }
  return { multiplier: Math.round(m * 100) / 100, reason: why.join(', ') };
}

// ---------- state ----------

const HISTORY = 60;
const live = new Map(); // workerId -> { health, at, history: [{ t, cpu, mem, gpu }], local }
const policyKey = (id) => `health.policy.${id}`;
const getPolicy = (id) => normalizePolicy(getSetting(policyKey(id)));

/** Called on every worker poll with what the worker reported as info.health (may be undefined). */
export function record(worker, raw, now = Date.now()) {
  if (!worker?.id || raw === undefined || raw === null) return; // an old worker reports nothing: keep what we had
  const health = sanitizeHealth(raw, now);
  if (!health) return;
  let e = live.get(worker.id);
  if (!e) live.set(worker.id, e = { health, at: now, history: [], local: !!worker.local });
  e.health = health; e.at = now; e.local = !!worker.local;
  const sample = { t: now, cpu: health.cpu, mem: health.mem?.usedPct ?? null, gpu: health.gpus[0]?.util ?? null };
  const last = e.history[e.history.length - 1];
  if (last && now - last.t < 1000) e.history[e.history.length - 1] = sample; // a worker polling in a tight loop must not flood the history
  else e.history.push(sample);
  if (e.history.length > HISTORY) e.history.splice(0, e.history.length - HISTORY);
}

/** Temperatures: the worker's own, or for the hub PC itself the ASUS helper's reading when the worker has none. */
function tempsFor(e) {
  if (e.health.temps) return e.health.temps;
  if (!e.local) return null;
  try { const t = helperTemps(); return t ? { cpu: t.cpu, gpu: t.gpu } : null; } catch { return null; }
}
const runningCount = (id) => db.prepare("SELECT COUNT(*) n FROM jobs WHERE worker_id = ? AND status = 'running'").get(id).n;
const cpusOf = (e) => (e ? e.history.slice(-3).map((s) => s.cpu) : []);

function gateFor(id, now) {
  const e = live.get(id);
  const policy = getPolicy(id);
  const running = policy.maxJobs != null ? runningCount(id) : 0;
  return {
    policy, e,
    gate: evaluate({ policy, health: e?.health || null, ageS: e ? (now - e.at) / 1000 : Infinity, cpus: cpusOf(e), temps: e ? tempsFor(e) : null, running, date: new Date(now) }),
  };
}

/** The hub asks before handing a job to a worker: { ok: true } or { ok: false, why }. */
export function allowJobs(worker, now = Date.now()) {
  try { return gateFor(worker.id, now).gate; } catch { return { ok: true }; } // a bug here must never stop all work
}

/** Extra fields merged into each hub.workers() row. */
export function decorate(workerId, now = Date.now()) {
  const { policy, e, gate } = gateFor(workerId, now);
  const health = e ? { ...e.health, temps: tempsFor(e) } : null;
  return { health, healthAgeS: e ? Math.max(0, Math.round((now - e.at) / 1000)) : null, policy, gate };
}

/** For engine.js `recommend`: multiply the device's weight by `multiplier` and show `reason` (empty when nothing applies). */
export function adjust(workerId, now = Date.now()) {
  try {
    const { e, gate } = gateFor(workerId, now);
    return adjustFor({ gate, health: e?.health || null, ageS: e ? (now - e.at) / 1000 : Infinity, cpus: cpusOf(e), temps: e ? tempsFor(e) : null });
  } catch { return { multiplier: 1, reason: '' }; }
}

// ---------- routes ----------

const known = (id) => {
  const w = hub.workers().find((x) => x.id === id);
  if (!w) throw httpError(404, 'That device isn’t known to this hub.');
  return w;
};
const workerId = (b) => { if (!b || typeof b.worker !== 'string' || !b.worker) throw httpError(400, 'Say which device this is for.'); return b.worker; };

export const routes = {
  'GET /api/hub/health': async () => ({
    devices: hub.workers().map((w) => ({
      id: w.id, name: w.name, platform: w.platform, online: w.online, local: w.local, running: w.running,
      health: w.health ?? null, healthAgeS: w.healthAgeS ?? null, policy: w.policy ?? getPolicy(w.id), gate: w.gate ?? { ok: true },
      history: live.get(w.id)?.history ?? [],
    })),
  }),
  'POST /api/hub/policy': async (req, res, b) => {
    const id = workerId(b); known(id);
    const saved = validatePolicy(b.policy, getPolicy(id));
    setSetting(policyKey(id), saved);
    return saved;
  },
  'POST /api/hub/policy/reset': async (req, res, b) => {
    const id = workerId(b); known(id);
    db.prepare('DELETE FROM settings WHERE key = ?').run(policyKey(id));
    return { ...DEFAULT_POLICY, quiet: [] };
  },
};
