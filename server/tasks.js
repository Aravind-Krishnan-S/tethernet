import crypto from 'node:crypto';
import { db } from './db.js';
import { requireActive, nodeId, SHELLS, workers, cancelJob } from './hub.js';
import { recommend, toCounts, KINDS } from './engine.js';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const now = () => Date.now();
const MAX_INPUT_BYTES = 5 * 1024 * 1024;
const MAX_ITEMS = 1_000_000_000;

export const signatureOf = (command, shell, kind) =>
  crypto.createHash('sha256').update(`${kind}|${shell}|${String(command).replace(/\s+/g, ' ').trim()}`).digest('hex').slice(0, 16);

/** Splits pasted text into items (lines), without a phantom empty last item. */
function toLines(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function createTask(b) {
  requireActive();
  const command = String(b.command || '');
  if (!command.trim()) throw httpError(400, 'Enter the command each device should run.');
  if (command.length > 50_000) throw httpError(400, 'That command is too long.');
  const shell = b.shell || 'auto';
  if (!SHELLS.includes(shell)) throw httpError(400, 'Unknown shell.');
  const kind = KINDS[b.kind] ? b.kind : 'cpu';
  const mode = ['range', 'lines', 'none'].includes(b.mode) ? b.mode : 'none';
  const timeout_s = Math.max(5, Math.min(86_400, Number(b.timeout_s) || 3600));

  let lines = null, start = 0, end = 0, items;
  if (mode === 'range') {
    start = Math.trunc(Number(b.start)); end = Math.trunc(Number(b.end));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw httpError(400, 'The range needs an end bigger than its start.');
    items = end - start;
    if (items > MAX_ITEMS) throw httpError(400, 'That range is too large.');
  } else if (mode === 'lines') {
    lines = toLines(b.lines);
    if (!lines.length) throw httpError(400, 'Paste or load the data to split (one item per line).');
    if (Buffer.byteLength(lines.join('\n')) > MAX_INPUT_BYTES) throw httpError(400, 'That data is over 5 MB. Split it into smaller tasks, or keep it on the devices and use a range.');
    items = lines.length;
  } else {
    items = 100; // no data to split: each device just gets its percentage of 100 "units"
  }

  // Shares: only devices with a positive percentage take part.
  const shares = (Array.isArray(b.split) ? b.split : []).map((s) => ({ worker: String(s.worker), pct: Number(s.pct) })).filter((s) => s.pct > 0);
  if (!shares.length) throw httpError(400, 'Give at least one device a share.');
  if (shares.some((s) => !Number.isFinite(s.pct))) throw httpError(400, 'Every share must be a number.');
  if (new Set(shares.map((s) => s.worker)).size !== shares.length) throw httpError(400, 'A device appears twice in the split.');
  const total = shares.reduce((a, s) => a + s.pct, 0);
  if (Math.abs(total - 100) > 0.6) throw httpError(400, `The shares add up to ${Math.round(total * 10) / 10}%, not 100%.`);
  const wmap = new Map(workers().map((w) => [w.id, w]));
  for (const s of shares) {
    const w = wmap.get(s.worker);
    if (!w) throw httpError(404, 'One of the chosen devices no longer exists.');
    if (shell !== 'auto' && w.shells.length && !w.shells.includes(shell)) throw httpError(400, `${w.name} can't run ${shell}. Choose another shell or leave that device out.`);
  }

  const counts = toCounts(items, shares.map((s) => s.pct));
  const plan = [];
  let offset = 0, idx = 0;
  const live = shares.map((s, i) => ({ ...s, items: counts[i] })).filter((s) => s.items > 0);
  for (const s of live) {
    plan.push({ index: idx++, worker: s.worker, name: wmap.get(s.worker).name, pct: s.pct, items: s.items,
      start: mode === 'range' ? start + offset : null, end: mode === 'range' ? start + offset + s.items : null, offset });
    offset += s.items;
  }
  if (!plan.length) throw httpError(400, 'There is too little data to give every device a share.');

  const id = crypto.randomUUID(), t = now();
  const title = String(b.title || '').trim().slice(0, 100) || command.split('\n')[0].slice(0, 80);
  db.exec('BEGIN');
  try {
    db.prepare('INSERT INTO tasks (id, title, command, shell, kind, mode, signature, items, plan, created, updated_at, origin, timeout_s) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, title, command, shell, kind, mode, signatureOf(command, shell, kind), items, JSON.stringify(plan), t, t, nodeId, timeout_s);
    const ins = db.prepare("INSERT INTO jobs (id, title, command, shell, target, status, created, timeout_s, updated_at, origin, output, task_id, shard, input, attempts) VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, '', ?, ?, ?, 0)");
    for (const p of plan) {
      const input = mode === 'lines' ? lines.slice(p.offset, p.offset + p.items).join('\n') + '\n' : null;
      ins.run(crypto.randomUUID(), `${title} · share ${p.index + 1} of ${plan.length}`, command, shell, p.worker, t, timeout_s, t, nodeId, id,
        JSON.stringify({ index: p.index, count: plan.length, start: p.start, end: p.end, items: p.items }), input);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { id, shards: plan.length, items };
}

function derive(counts, total) {
  const c = (k) => counts[k] || 0;
  if (c('running') + c('queued') + c('cancelling') > 0) return c('running') + c('cancelling') > 0 || c('done') > 0 ? 'running' : 'queued';
  if (c('failed') > 0) return 'failed';
  if (c('cancelled') > 0 && c('done') === 0) return 'cancelled';
  if (c('cancelled') > 0) return 'cancelled';
  return c('done') === total ? 'done' : 'running';
}

export function listTasks(limit = 30) {
  const tasks = db.prepare('SELECT * FROM tasks ORDER BY created DESC LIMIT ?').all(limit);
  const byTask = db.prepare('SELECT status, COUNT(*) n FROM jobs WHERE task_id = ? GROUP BY status');
  const span = db.prepare('SELECT MIN(started) s, MAX(finished) f FROM jobs WHERE task_id = ?');
  return tasks.map((t) => {
    const counts = Object.fromEntries(byTask.all(t.id).map((r) => [r.status, r.n]));
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const sp = span.get(t.id);
    const status = derive(counts, total);
    return { id: t.id, title: t.title, kind: t.kind, mode: t.mode, items: t.items, created: t.created, shell: t.shell, status, counts, total,
      done: counts.done || 0, startedAt: sp.s, finishedAt: ['done', 'failed', 'cancelled'].includes(status) ? sp.f : null };
  });
}

export function getTask(id) {
  const t = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  if (!t) throw httpError(404, 'That task no longer exists.');
  const names = new Map(workers().map((w) => [w.id, w.name]));
  const plan = JSON.parse(t.plan || '[]');
  const shards = db.prepare('SELECT id, status, worker_id, target, started, finished, exit_code, attempts, shard FROM jobs WHERE task_id = ?').all(id)
    .map((j) => { const s = JSON.parse(j.shard); const p = plan.find((x) => x.index === s.index) || {};
      return { id: j.id, index: s.index, items: s.items, start: s.start, end: s.end, pct: p.pct, planned: p.name, status: j.status,
        device: names.get(j.worker_id || j.target) || p.name || 'a device', moved: !!j.attempts || (!!p.worker && j.worker_id && j.worker_id !== p.worker),
        started: j.started, finished: j.finished, exit_code: j.exit_code, attempts: j.attempts }; })
    .sort((a, b) => a.index - b.index);
  return { ...t, plan, shards };
}

/** All shards' output in order, each under a heading, so the pieces read as one result. */
export function taskOutput(id) {
  const task = getTask(id);
  const out = db.prepare('SELECT shard, output FROM jobs WHERE task_id = ?').all(id)
    .map((j) => ({ s: JSON.parse(j.shard), output: j.output }))
    .sort((a, b) => a.s.index - b.s.index);
  const byIndex = new Map(task.shards.map((s) => [s.index, s]));
  return out.map(({ s, output }) => {
    const sh = byIndex.get(s.index);
    const range = s.start != null ? ` · items ${s.start}–${s.end - 1}` : ` · ${s.items} item${s.items === 1 ? '' : 's'}`;
    return `── Share ${s.index + 1} of ${s.count} · ${sh?.device}${range} · ${sh?.status} ──\n${output.trim() ? output.replace(/\r\n/g, '\n').trimEnd() + '\n' : '(no output)\n'}`;
  }).join('\n');
}

export function cancelTask(id) {
  getTask(id);
  for (const j of db.prepare("SELECT id FROM jobs WHERE task_id = ? AND status IN ('queued','running')").all(id)) cancelJob(j.id);
  db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now(), id);
}

/** Failed or cancelled shards go back in the queue for any device. */
export function retryFailed(id) {
  requireActive();
  getTask(id);
  const t = now();
  const n = db.prepare("UPDATE jobs SET status = 'queued', target = NULL, worker_id = NULL, started = NULL, finished = NULL, exit_code = NULL, output = '', attempts = 0, updated_at = ? WHERE task_id = ? AND status IN ('failed','cancelled')").run(t, id).changes;
  db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(t, id);
  return { retried: Number(n) };
}

export function deleteTask(id) {
  const active = db.prepare("SELECT 1 FROM jobs WHERE task_id = ? AND status IN ('queued','running','cancelling')").get(id);
  if (active) throw httpError(409, 'Stop the task before removing it.');
  db.prepare('DELETE FROM jobs WHERE task_id = ?').run(id);
  db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
}

/** The engine's suggestion for how to share a task, from device measurements and earlier runs of the same task. */
export function recommendSplit(b) {
  const kind = KINDS[b.kind] ? b.kind : 'cpu';
  const shell = SHELLS.includes(b.shell) ? b.shell : 'auto';
  const all = workers();
  const eligible = all.filter((w) => shell === 'auto' || !w.shells.length || w.shells.includes(shell));
  const skippedShell = all.filter((w) => !eligible.includes(w)).map((w) => ({ id: w.id, name: w.name, reason: `Can't run ${shell}` }));
  const signature = b.command ? signatureOf(b.command, shell, kind) : null;
  const observed = new Map(signature ? db.prepare('SELECT worker_id, rate FROM task_stats WHERE signature = ?').all(signature).map((r) => [r.worker_id, r.rate]) : []);
  let bytes = Number(b.bytes) || 0;
  if (b.mode === 'lines' && b.lines) bytes = Buffer.byteLength(String(b.lines));
  const r = recommend({ kind, workers: eligible, bytes, observed });
  r.excluded.push(...skippedShell);
  return { ...r, kind, signature, bytes, known: observed.size };
}

export { KINDS };
