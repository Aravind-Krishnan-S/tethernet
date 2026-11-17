import crypto from 'node:crypto';
import os from 'node:os';
import { db, getSetting, setSetting } from './db.js';
import * as hubHealth from './hubhealth.js';

const httpError = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const now = () => Date.now();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const SHELLS = ['auto', 'powershell', 'cmd', 'sh', 'python'];
const OUTPUT_CAP = 200_000;
const ONLINE_MS = 25_000;
const LOST_MS = 60_000;

export const nodeId = (() => {
  let id = getSetting('hub.nodeId');
  if (!id) { id = crypto.randomUUID(); setSetting('hub.nodeId', id); }
  return id;
})();

// ---------- role: primary, or standby that takes over when the primary disappears ----------

const PRIMARY_URL = (process.env.TETHER_HUB_PRIMARY || '').replace(/\/+$/, '');
const SYNC_EVERY_MS = 10_000;
const TAKEOVER_AFTER = 3; // consecutive failed syncs (~30 s)

export const role = {
  mode: PRIMARY_URL ? 'standby' : 'primary',
  primaryUrl: PRIMARY_URL || null,
  active: !PRIMARY_URL, // a standby is inactive until the primary is gone
  lastSync: null,
  failures: 0,
  takeoverAt: null,
  error: null,
};

export function syncKey() {
  if (role.mode === 'standby') return process.env.TETHER_HUB_KEY || '';
  let k = getSetting('hub.syncKey');
  if (!k) { k = 'ts_' + crypto.randomBytes(24).toString('base64url'); setSetting('hub.syncKey', k); }
  return k;
}

export function checkSyncKey(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  const key = syncKey();
  if (!m || !key) throw httpError(401, 'Bad hub key.');
  const a = Buffer.from(sha(m[1])), b = Buffer.from(sha(key));
  if (!crypto.timingSafeEqual(a, b)) throw httpError(401, 'Bad hub key.');
}

/** Job and worker endpoints are served only by the active hub node. */
export function requireActive() {
  if (!role.active) {
    throw httpError(409, `This device is on standby. The hub is on ${role.primaryUrl}.`, { standby: true, primary: role.primaryUrl });
  }
}

// ---------- workers ----------

export function createWorker(name, { local = false } = {}) {
  name = String(name || '').trim().slice(0, 60);
  if (!name) throw httpError(400, 'Give the worker a name.');
  const id = crypto.randomUUID();
  const token = 'tw_' + crypto.randomBytes(24).toString('base64url');
  const t = now();
  db.prepare('INSERT INTO workers (id, name, token_hash, platform, shells, created, last_seen, updated_at, revoked, local) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, ?)')
    .run(id, name, sha(token), null, '[]', t, t, local ? 1 : 0);
  return { id, token };
}

export function revokeWorker(id) {
  db.prepare('UPDATE workers SET revoked = 1, updated_at = ? WHERE id = ?').run(now(), id);
  // Anything it was running is requeued for another worker.
  db.prepare("UPDATE jobs SET status = 'queued', worker_id = NULL, started = NULL, updated_at = ? WHERE worker_id = ? AND status = 'running'").run(now(), id);
}

/** Ask a device to measure itself again (it does so the next time it is idle). */
export function requestBenchmark(id) {
  db.prepare('UPDATE workers SET bench_requested = 1, updated_at = ? WHERE id = ? AND revoked = 0').run(now(), id);
}

export function authWorker(req) {
  const m = /^Bearer (tw_.+)$/.exec(req.headers.authorization || '');
  const w = m && db.prepare('SELECT * FROM workers WHERE token_hash = ? AND revoked = 0').get(sha(m[1]));
  if (!w) throw httpError(401, 'This worker’s token isn’t valid. Create a new worker in Tethernet.');
  return w;
}

// ---------- fans reported by each device (live only, not stored) ----------

const fansByWorker = new Map();
export function setFans(workerId, f) {
  if (!f || !Array.isArray(f.list)) return;
  fansByWorker.set(workerId, {
    list: f.list.slice(0, 12).map((x) => ({ name: String(x.name || 'Fan').slice(0, 40), rpm: Math.max(0, Number(x.rpm) || 0), percent: x.percent == null ? null : Number(x.percent) })),
    source: f.source ? String(f.source).slice(0, 40) : null, hint: f.hint ? String(f.hint).slice(0, 220) : null, at: now(),
  });
}
const freshFans = (id) => { const f = fansByWorker.get(id); return f && now() - f.at < 30_000 ? f : null; };

export function fans() {
  return db.prepare('SELECT id, name, local FROM workers WHERE revoked = 0 ORDER BY local DESC, name').all()
    .map((w) => ({ id: w.id, name: w.name, local: !!w.local, fans: freshFans(w.id) }));
}

export function workers() {
  const rows = db.prepare('SELECT * FROM workers WHERE revoked = 0 ORDER BY local DESC, name').all();
  const running = new Map(db.prepare("SELECT worker_id w, COUNT(*) n FROM jobs WHERE status = 'running' GROUP BY worker_id").all().map((r) => [r.w, r.n]));
  return rows.map((w) => ({
    id: w.id, name: w.name, platform: w.platform, shells: JSON.parse(w.shells || '[]'), local: !!w.local,
    lastSeen: w.last_seen || null, online: role.active && now() - w.last_seen < ONLINE_MS, running: running.get(w.id) || 0,
    profile: w.profile ? JSON.parse(w.profile) : null, benchRequested: !!w.bench_requested, fans: freshFans(w.id),
    ...hubHealth.decorate(w.id),
  }));
}

/** One poll does everything a worker needs: heartbeat, learn what to cancel, and claim the next job. */
export function poll(worker, { info = {}, running = [], want = true, profile = null } = {}) {
  requireActive();
  const t = now();
  const shells = Array.isArray(info.shells) ? info.shells.filter((s) => SHELLS.includes(s)) : [];
  db.prepare('UPDATE workers SET last_seen = ?, platform = ?, shells = ? WHERE id = ?')
    .run(t, String(info.platform || '').slice(0, 40), JSON.stringify(shells), worker.id);

  // The device's self-measured specs (see engine.js). Sent once after each benchmark.
  if (profile && typeof profile === 'object') {
    db.prepare('UPDATE workers SET profile = ?, bench_requested = 0, updated_at = ? WHERE id = ?').run(JSON.stringify(profile).slice(0, 4000), t, worker.id);
    worker = { ...worker, profile: 'set', bench_requested: 0 };
  }
  const benchmark = !worker.profile || !!worker.bench_requested;

  const mine = new Set((Array.isArray(running) ? running : []).map(String));
  const cancel = db.prepare("SELECT id FROM jobs WHERE worker_id = ? AND status = 'cancelling'").all(worker.id).map((r) => r.id);
  // Jobs the hub thinks are running here but the worker doesn't know about (it restarted): they're lost.
  for (const j of db.prepare("SELECT id FROM jobs WHERE worker_id = ? AND status = 'running'").all(worker.id)) {
    if (!mine.has(j.id)) lostOrRetry(j.id, 'The worker restarted while this was running.');
  }
  const gate = hubHealth.allowJobs(worker); // the device's own policy (schedule, battery, load) may say not now
  if (!want || !gate.ok) return { job: null, cancel, benchmark };

  let job = null;
  db.exec('BEGIN IMMEDIATE');
  try {
    const candidates = db.prepare("SELECT * FROM jobs WHERE status = 'queued' AND (target IS NULL OR target = ?) ORDER BY created LIMIT 20").all(worker.id);
    job = candidates.find((j) => j.shell === 'auto' || shells.includes(j.shell)) || null;
    if (job) {
      db.prepare("UPDATE jobs SET status = 'running', worker_id = ?, started = ?, updated_at = ? WHERE id = ?").run(worker.id, t, t, job.id);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return {
    job: job && { id: job.id, command: job.command, shell: job.shell, timeout_s: job.timeout_s, shard: job.shard ? JSON.parse(job.shard) : null, input: job.input ?? null },
    cancel, benchmark,
  };
}

export function appendOutput(worker, id, text) {
  const j = db.prepare('SELECT output, worker_id FROM jobs WHERE id = ?').get(id);
  if (!j || j.worker_id !== worker.id) return;
  let out = j.output + String(text || '');
  if (out.length > OUTPUT_CAP) out = '… earlier output trimmed …\n' + out.slice(-OUTPUT_CAP);
  db.prepare('UPDATE jobs SET output = ?, updated_at = ? WHERE id = ?').run(out, now(), id);
}

export function finishJob(worker, id, { exit, status }) {
  const j = db.prepare('SELECT status, worker_id FROM jobs WHERE id = ?').get(id);
  if (!j || j.worker_id !== worker.id) return;
  const final = j.status === 'cancelling' ? 'cancelled' : status === 'timeout' ? 'failed' : exit === 0 ? 'done' : 'failed';
  const t = now();
  db.prepare('UPDATE jobs SET status = ?, exit_code = ?, finished = ?, updated_at = ?, output = output || ? WHERE id = ?')
    .run(final, Number.isFinite(exit) ? exit : null, t, t, status === 'timeout' ? '\n[Stopped: it ran past its time limit]\n' : '', id);
  if (final === 'done') recordSpeed(id);
}

/** Remember how fast this device chewed through its shard, so the next recommendation can use real numbers. */
function recordSpeed(jobId) {
  const j = db.prepare('SELECT j.task_id, j.shard, j.worker_id, j.started, j.finished, t.signature FROM jobs j JOIN tasks t ON t.id = j.task_id WHERE j.id = ?').get(jobId);
  if (!j?.shard || !j.signature || !j.started) return;
  const items = JSON.parse(j.shard).items;
  const secs = (j.finished - j.started) / 1000;
  if (!(items > 0) || !(secs > 0.5)) return; // too quick to measure
  const rate = items / secs;
  const prev = db.prepare('SELECT rate, samples FROM task_stats WHERE signature = ? AND worker_id = ?').get(j.signature, j.worker_id);
  const blended = prev ? prev.rate * 0.5 + rate * 0.5 : rate;
  db.prepare('INSERT OR REPLACE INTO task_stats VALUES (?, ?, ?, ?, ?)').run(j.signature, j.worker_id, blended, (prev?.samples || 0) + 1, now());
}

function markLost(id, why) {
  const t = now();
  db.prepare("UPDATE jobs SET status = 'failed', finished = ?, updated_at = ?, output = output || ? WHERE id = ? AND status IN ('running','cancelling')")
    .run(t, t, `\n[${why}]\n`, id);
}

const MAX_ATTEMPTS = 2;
/** A shard that was running on a device that vanished goes back in the queue for any other device. Plain jobs just fail. */
function lostOrRetry(id, why) {
  const j = db.prepare('SELECT task_id, attempts, status FROM jobs WHERE id = ?').get(id);
  if (j?.task_id && j.status === 'running' && (j.attempts || 0) < MAX_ATTEMPTS) {
    db.prepare("UPDATE jobs SET status = 'queued', worker_id = NULL, target = NULL, started = NULL, attempts = attempts + 1, updated_at = ?, output = output || ? WHERE id = ?")
      .run(now(), `\n[${why} Moving this share to another device.]\n`, id);
    return;
  }
  markLost(id, why);
}

const REASSIGN_MS = Number(process.env.TETHER_REASSIGN_MS) || 30_000;

/** Runs on a timer: work stuck on a device that went silent is failed or moved so nothing hangs forever. */
export function reap() {
  if (!role.active) return;
  const t = now();
  const stale = db.prepare("SELECT j.id FROM jobs j JOIN workers w ON w.id = j.worker_id WHERE j.status IN ('running','cancelling') AND w.last_seen < ?").all(t - LOST_MS);
  for (const j of stale) lostOrRetry(j.id, 'The device went offline while this was running.');
  // A shard still waiting for a device that has gone offline is released to any device.
  db.prepare(`UPDATE jobs SET target = NULL, updated_at = ?, output = output || '[Its device is offline; any device can take this share.]\n'
    WHERE status = 'queued' AND task_id IS NOT NULL AND target IS NOT NULL
      AND target IN (SELECT id FROM workers WHERE last_seen < ?)`).run(t, t - REASSIGN_MS);
}

// ---------- jobs ----------

export function submitJob({ title, command, shell = 'auto', target = null, timeout_s = 600 }) {
  requireActive();
  command = String(command || '');
  if (!command.trim()) throw httpError(400, 'Enter a command to run.');
  if (command.length > 50_000) throw httpError(400, 'That command is too long.');
  if (!SHELLS.includes(shell)) throw httpError(400, 'Unknown shell.');
  if (target && !db.prepare('SELECT 1 FROM workers WHERE id = ? AND revoked = 0').get(target)) throw httpError(404, 'That worker no longer exists.');
  timeout_s = Math.max(5, Math.min(86_400, Number(timeout_s) || 600));
  const id = crypto.randomUUID(), t = now();
  db.prepare("INSERT INTO jobs (id, title, command, shell, target, status, created, timeout_s, updated_at, origin, output) VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, '')")
    .run(id, String(title || '').slice(0, 120) || command.split('\n')[0].slice(0, 80), command, shell, target || null, t, timeout_s, t, nodeId);
  return { id };
}

export function listJobs(limit = 60) {
  return db.prepare('SELECT id, title, shell, target, status, worker_id, created, started, finished, exit_code FROM jobs WHERE task_id IS NULL ORDER BY created DESC LIMIT ?').all(limit);
}

export function getJob(id) {
  const j = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!j) throw httpError(404, 'That job no longer exists.');
  return j;
}

export function cancelJob(id) {
  const j = getJob(id);
  const t = now();
  if (j.status === 'queued') db.prepare("UPDATE jobs SET status = 'cancelled', finished = ?, updated_at = ? WHERE id = ?").run(t, t, id);
  else if (j.status === 'running') db.prepare("UPDATE jobs SET status = 'cancelling', updated_at = ? WHERE id = ?").run(t, id);
  else throw httpError(409, 'That job has already finished.');
}

export function rerunJob(id) {
  const j = getJob(id);
  return submitJob({ title: j.title, command: j.command, shell: j.shell, target: j.target, timeout_s: j.timeout_s });
}

export function clearFinished() {
  db.prepare("DELETE FROM jobs WHERE task_id IS NULL AND status IN ('done','failed','cancelled')").run();
  // A finished task goes with all of its shares.
  const done = db.prepare("SELECT t.id FROM tasks t WHERE NOT EXISTS (SELECT 1 FROM jobs j WHERE j.task_id = t.id AND j.status IN ('queued','running','cancelling'))").all();
  for (const { id } of done) { db.prepare('DELETE FROM jobs WHERE task_id = ?').run(id); db.prepare('DELETE FROM tasks WHERE id = ?').run(id); }
}

// ---------- replication between hub nodes ----------

/** Everything a standby needs to take over: workers (hashed tokens), recent jobs, and the shared passcode. */
export function snapshot() {
  return {
    nodeId, at: now(),
    workers: db.prepare('SELECT * FROM workers').all(),
    tasks: db.prepare('SELECT * FROM tasks WHERE updated_at > ?').all(now() - 7 * 86_400_000),
    jobs: db.prepare('SELECT * FROM jobs WHERE updated_at > ? ORDER BY updated_at').all(now() - 7 * 86_400_000).map((j) => ({ ...j, output: j.output.slice(-20_000) })),
    settings: { passcode: getSetting('passcode'), favorites: getSetting('favorites', []) },
  };
}

const JOB_COLS = ['id', 'title', 'command', 'shell', 'target', 'status', 'worker_id', 'created', 'started', 'finished', 'exit_code', 'output', 'timeout_s', 'updated_at', 'origin', 'task_id', 'shard', 'input', 'attempts'];
const TASK_COLS = ['id', 'title', 'command', 'shell', 'kind', 'mode', 'signature', 'items', 'plan', 'created', 'updated_at', 'origin', 'timeout_s'];
const WORKER_COLS = ['id', 'name', 'token_hash', 'platform', 'shells', 'created', 'last_seen', 'updated_at', 'revoked', 'local', 'profile', 'bench_requested'];

/** Last write wins, per job and per worker, by updated_at. Safe to run in either direction. */
export function merge(snap, { settings = false } = {}) {
  const getJob = db.prepare('SELECT updated_at FROM jobs WHERE id = ?');
  const putJob = db.prepare(`INSERT OR REPLACE INTO jobs (${JOB_COLS.join(',')}) VALUES (${JOB_COLS.map(() => '?').join(',')})`);
  const getW = db.prepare('SELECT updated_at, last_seen FROM workers WHERE id = ?');
  const getT = db.prepare('SELECT updated_at FROM tasks WHERE id = ?');
  const putT = db.prepare(`INSERT OR REPLACE INTO tasks (${TASK_COLS.join(',')}) VALUES (${TASK_COLS.map(() => '?').join(',')})`);
  const putW = db.prepare(`INSERT OR REPLACE INTO workers (${WORKER_COLS.join(',')}) VALUES (${WORKER_COLS.map(() => '?').join(',')})`);
  db.exec('BEGIN');
  try {
    for (const w of snap.workers || []) {
      const mine = getW.get(w.id);
      if (!mine || (w.updated_at || 0) > (mine.updated_at || 0)) putW.run(...WORKER_COLS.map((c) => (c === 'last_seen' && mine ? mine.last_seen : w[c] ?? null)));
    }
    for (const t of snap.tasks || []) {
      const mine = getT.get(t.id);
      if (!mine || (t.updated_at || 0) > (mine.updated_at || 0)) putT.run(...TASK_COLS.map((c) => t[c] ?? null));
    }
    for (const j of snap.jobs || []) {
      const mine = getJob.get(j.id);
      if (!mine || (j.updated_at || 0) > (mine.updated_at || 0)) putJob.run(...JOB_COLS.map((c) => j[c] ?? null));
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if (settings && snap.settings) {
    if (snap.settings.passcode) setSetting('passcode', snap.settings.passcode);
    if (snap.settings.favorites) setSetting('favorites', snap.settings.favorites);
  }
}

async function hubFetch(path, init = {}) {
  const res = await fetch(role.primaryUrl + path, {
    ...init, signal: AbortSignal.timeout(8000),
    headers: { Authorization: `Bearer ${syncKey()}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 100)}`);
  return res.json();
}

async function syncOnce() {
  try {
    const snap = await hubFetch('/api/hub/snapshot');
    merge(snap, { settings: true });
    role.lastSync = now(); role.failures = 0; role.error = null;
    if (role.active) {
      // The primary is back: hand over everything that changed while it was away, then stand down.
      try { await hubFetch('/api/hub/merge', { method: 'POST', body: JSON.stringify(snapshotSince(role.takeoverAt)) }); }
      catch (e) { role.error = `Primary is back but didn't accept the handover yet (${e.message}); will retry.`; return; }
      role.active = false; role.takeoverAt = null;
      console.log('Primary hub is back; standing down.');
    }
  } catch (e) {
    role.failures++; role.error = e.message;
    if (!role.active && role.failures >= TAKEOVER_AFTER) {
      role.active = true; role.takeoverAt = now();
      console.log(`Primary hub unreachable; this device is now running the hub (${e.message}).`);
    }
  }
}

function snapshotSince(since) {
  const s = snapshot();
  s.jobs = db.prepare('SELECT * FROM jobs WHERE updated_at >= ?').all((since || 0) - 1000);
  s.workers = db.prepare('SELECT * FROM workers WHERE updated_at >= ?').all((since || 0) - 1000);
  s.tasks = db.prepare('SELECT * FROM tasks WHERE updated_at >= ?').all((since || 0) - 1000);
  return s;
}

export function startHub() {
  setInterval(reap, 15_000);
  if (role.mode !== 'standby') return;
  if (!process.env.TETHER_HUB_KEY) console.warn('TETHER_HUB_PRIMARY is set but TETHER_HUB_KEY is missing; this standby cannot sync.');
  syncOnce();
  setInterval(syncOnce, SYNC_EVERY_MS);
}

export function status() {
  const counts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM jobs GROUP BY status').all().map((r) => [r.status, r.n]));
  return {
    nodeId, host: os.hostname(), mode: role.mode, active: role.active, primaryUrl: role.primaryUrl,
    lastSync: role.lastSync, failures: role.failures, error: role.error, takeoverAt: role.takeoverAt, counts,
  };
}
