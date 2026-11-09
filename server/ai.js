import crypto from 'node:crypto';
import { db, getSetting, setSetting } from './db.js';
import { requireActive, workers } from './hub.js';
import * as grid from './grid.js';

const err = (status, message, type = 'invalid_request_error') => Object.assign(new Error(message), { status, aiType: type });
const now = () => Date.now();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const ONLINE_MS = 25_000;
const BEGIN_TIMEOUT_MS = 30_000;
const POLL_WAIT_MS = 15_000;
const MAX_QUEUE = 8;
const MAX_BODY = 8 * 1024 * 1024;
export const PATHS = new Set(['/v1/chat/completions', '/v1/completions', '/v1/embeddings']);

// ---------- what each device offers (reported by its worker, kept in memory) ----------

const devices = new Map(); // worker id -> { engines, at, aiSharing, queue: [], waiter, active: Set, served, totalMs }
function dev(id) {
  let d = devices.get(id);
  if (!d) devices.set(id, (d = { engines: [], at: 0, aiSharing: false, queue: [], waiter: null, active: new Set(), served: 0, totalMs: 0 }));
  return d;
}

export function report(worker, info = {}) {
  const d = dev(worker.id);
  d.aiSharing = !!info.aiSharing;
  if (info.ai && Array.isArray(info.ai.engines)) {
    d.engines = info.ai.engines.slice(0, 6).map((e) => ({
      kind: String(e.kind || 'openai').slice(0, 20), url: String(e.url || '').slice(0, 100), version: e.version ? String(e.version).slice(0, 30) : null,
      loaded: (e.loaded || []).slice(0, 20).map(String),
      models: (e.models || []).slice(0, 200).map((m) => ({ id: String(m.id).slice(0, 120), size: Number(m.size) || null, params: m.params || null, quant: m.quant || null, family: m.family || null, type: m.type === 'embedding' ? 'embedding' : 'chat' })),
    }));
    d.at = now();
  }
  if (!d.aiSharing) d.engines = [];
}

// ---------- switches: off by default, per device and per model ----------

const cfg = () => getSetting('ai.cfg', { devices: {} });
const saveCfg = (c) => setSetting('ai.cfg', c);

export function setDeviceEnabled(id, enabled) {
  const c = cfg(); c.devices[id] = { ...(c.devices[id] || { off: [] }), enabled: !!enabled }; saveCfg(c);
}
export function setModelEnabled(id, model, enabled) {
  const c = cfg(); const d = (c.devices[id] ||= { enabled: false, off: [] });
  d.off = (d.off || []).filter((m) => m !== model);
  if (!enabled) d.off.push(model);
  saveCfg(c);
}

// ---------- the pool ----------

function pool() {
  const c = cfg();
  const byModel = new Map();
  for (const w of workers()) {
    const d = devices.get(w.id);
    const s = c.devices[w.id];
    if (!w.online || !d?.aiSharing || !s?.enabled) continue;
    for (const e of d.engines) for (const m of e.models) {
      if ((s.off || []).includes(m.id)) continue;
      if (!byModel.has(m.id)) byModel.set(m.id, []);
      byModel.get(m.id).push({ worker: w.id, name: w.name, engine: e.kind, type: m.type });
    }
  }
  return byModel;
}

export function models() {
  const list = [...pool()].map(([id, devs]) => ({ id, object: 'model', created: 0, owned_by: 'tether', tether_type: devs[0].type || 'chat', tether_devices: devs.map((d) => d.name) }));
  const g = grid.servedModel();
  if (g) list.unshift({ id: g, object: 'model', created: 0, owned_by: 'tether', tether_type: 'chat', tether_devices: ['grid'] });
  return list;
}

/** Least busy device first; among equals, the one that has been answering fastest. */
function rank(cands) {
  return [...cands].sort((a, b) => {
    const da = dev(a.worker), db_ = dev(b.worker);
    const la = da.active.size + da.queue.length, lb = db_.active.size + db_.queue.length;
    if (la !== lb) return la - lb;
    const avgA = da.served ? da.totalMs / da.served : 0, avgB = db_.served ? db_.totalMs / db_.served : 0;
    return avgA - avgB;
  });
}

// ---------- requests relayed to devices ----------

const jobs = new Map(); // id -> job

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '', over = false;
    req.on('data', (c) => { if (over) return; raw += c; if (raw.length > MAX_BODY) { over = true; reject(err(413, 'Request too large.')); } });
    req.on('end', () => { if (!over) resolve(raw); });
    req.on('error', reject);
  });
}

function openai(res, status, message, type = 'invalid_request_error') {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ error: { message, type, code: status } }));
}

function logUsage(client, cand, model, started, status, bytes) {
  const ms = now() - started;
  try { db.prepare('INSERT INTO ai_usage VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(now(), client, cand.worker, cand.name, model, ms, status, bytes); } catch {}
  if (status >= 200 && status < 300 && cand.worker !== 'grid') { const d = dev(cand.worker); d.served++; d.totalMs += ms; }
}

/** Sends the request to one device and waits for it to start answering. Resolves the job, or null if it didn't. */
function dispatch(cand, path, body, model) {
  const d = dev(cand.worker);
  if (d.queue.length >= MAX_QUEUE) return Promise.resolve(null);
  const job = { id: crypto.randomUUID(), worker: cand.worker, path, body, model, began: false, ended: false, cancelled: false, status: 0, headers: {}, onChunk: null, onEnd: null, pending: [], bytes: 0 };
  jobs.set(job.id, job);
  d.queue.push(job);
  if (d.waiter) { const w = d.waiter; d.waiter = null; w(); }
  return new Promise((resolve) => {
    job.onBegin = () => resolve(job);
    setTimeout(() => {
      if (job.began) return;
      job.cancelled = true; // if the device picks it up late, it is told to stop
      d.queue = d.queue.filter((j) => j !== job);
      jobs.delete(job.id);
      resolve(null);
    }, BEGIN_TIMEOUT_MS);
  });
}

export async function proxy(req, res, path, { client }) {
  const raw = await readBody(req);
  let body;
  try { body = JSON.parse(raw); } catch { return openai(res, 400, 'The request body must be JSON.'); }
  let model = String(body.model || '');
  if (!model) return openai(res, 400, 'Say which model to use ("model").');
  // "name@device" pins the request to one device.
  let pin = null;
  const at = model.lastIndexOf('@');
  if (at > 0) { pin = model.slice(at + 1).toLowerCase(); model = model.slice(0, at); }
  pin = pin || String(req.headers['x-tether-device'] || '').toLowerCase() || null;

  try { requireActive(); } catch (e) { return openai(res, 503, e.message, 'server_error'); }
  if (model === grid.servedModel()) {
    // The model spread over several devices: llama-server on this hub answers it.
    const started = now(), cand = { worker: 'grid', name: 'grid' };
    try {
      const r = await grid.forward(res, path, JSON.stringify({ ...body, model }));
      logUsage(client, cand, model, started, r.status, r.bytes);
    } catch (e) {
      logUsage(client, cand, model, started, 502, 0);
      if (!res.headersSent) return openai(res, 502, `The grid model couldn't answer: ${e.message}`, 'server_error');
      res.end();
    }
    return;
  }
  let cands = pool().get(model) || [];
  if (pin) cands = cands.filter((c) => c.name.toLowerCase() === pin || c.worker === pin);
  if (!cands.length) {
    const msg = pin ? `${model} isn't being shared by ${pin} right now.` : `No device is sharing a model called "${model}". Turn sharing on for a device that has it.`;
    return openai(res, 404, msg, 'model_not_found');
  }
  const forwarded = JSON.stringify({ ...body, model });
  const started = now();

  let job = null, used = null;
  for (const cand of rank(cands)) {
    job = await dispatch(cand, path, forwarded, model);
    if (job) { used = cand; break; } // otherwise that device was busy or silent; try the next
  }
  if (!job) return openai(res, 503, `The devices sharing ${model} didn't respond in time.`, 'server_error');

  const d = dev(used.worker);
  if (job.ended && job.error && !job.bytes) {
    // The device failed before sending anything: report it as an error, not an empty answer.
    jobs.delete(job.id);
    logUsage(client, used, model, started, 502, 0);
    return openai(res, 502, `${used.name} couldn't answer: ${job.error}`, 'server_error');
  }
  d.active.add(job.id);
  const out = { 'Content-Type': job.headers['content-type'] || 'application/json', 'Cache-Control': 'no-store', 'X-Tether-Device': used.name };
  if (/event-stream/.test(out['Content-Type'])) { out['X-Accel-Buffering'] = 'no'; out.Connection = 'keep-alive'; }
  res.writeHead(job.status || 200, out);
  for (const c of job.pending) res.write(c);
  job.pending = [];
  job.onChunk = (buf) => res.write(buf);

  await new Promise((resolve) => {
    const finish = () => resolve();
    job.onEnd = (error) => {
      if (error && !res.writableEnded) {
        // Tell the client the stream failed rather than silently stopping.
        if (/event-stream/.test(out['Content-Type'])) res.write(`data: ${JSON.stringify({ error: { message: error, type: 'server_error' } })}\n\n`);
      }
      finish();
    };
    res.on('close', () => { if (!job.ended) { job.cancelled = true; finish(); } }); // client went away: tell the device to stop
    if (job.ended) finish();
  });
  d.active.delete(job.id);
  jobs.delete(job.id);
  logUsage(client, used, model, started, job.status || 200, job.bytes);
  if (!res.writableEnded) res.end();
}

export async function handleV1(req, res, url, { client }) {
  const p = url.pathname;
  if (req.method === 'GET' && p === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ object: 'list', data: models() }));
  }
  if (req.method === 'POST' && PATHS.has(p)) return proxy(req, res, p, { client });
  return openai(res, 404, `Unknown endpoint ${req.method} ${p}.`);
}

// ---------- device side of the relay (bearer token = the device's worker token) ----------

/** The device asks for work; waits up to 15 s so requests start immediately. */
export async function next(worker) {
  requireActive();
  const d = dev(worker.id);
  d.at = d.at || now();
  const take = () => { while (d.queue.length) { const j = d.queue.shift(); if (!j.cancelled) return j; } return null; };
  let j = take();
  if (!j) {
    await new Promise((resolve) => { d.waiter = resolve; setTimeout(() => { if (d.waiter === resolve) d.waiter = null; resolve(); }, POLL_WAIT_MS); });
    j = take();
  }
  return { req: j && { id: j.id, path: j.path, body: j.body, model: j.model } };
}

function mine(worker, id) {
  const j = jobs.get(id);
  return j && j.worker === worker.id ? j : null;
}

export function begin(worker, b) {
  const j = mine(worker, String(b.id));
  if (!j) return { cancel: true };
  j.began = true; j.status = Number(b.status) || 200; j.headers = b.headers || {};
  j.onBegin?.();
  return { cancel: j.cancelled };
}

export function chunk(worker, b) {
  const j = mine(worker, String(b.id));
  if (!j) return { cancel: true };
  const buf = Buffer.from(String(b.data || ''), 'base64');
  j.bytes += buf.length;
  if (j.onChunk) j.onChunk(buf); else j.pending.push(buf);
  return { cancel: j.cancelled };
}

export function end(worker, b) {
  const j = mine(worker, String(b.id));
  if (!j) return { ok: true };
  j.ended = true;
  if (b.error) j.error = String(b.error);
  if (!j.began) { j.status = 502; j.began = true; j.onBegin?.(); }
  j.onEnd?.(j.error || null);
  return { ok: true };
}

// ---------- API keys ----------

export function createKey(name) {
  name = String(name || '').trim().slice(0, 60);
  if (!name) throw err(400, 'Give the key a name, such as the app that will use it.');
  const key = 'tk_' + crypto.randomBytes(24).toString('base64url');
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO api_keys (id, name, hash, created, last_used, revoked) VALUES (?, ?, ?, ?, NULL, 0)').run(id, name, sha(key), now());
  return { id, key };
}
export function revokeKey(id) { db.prepare('UPDATE api_keys SET revoked = 1 WHERE id = ?').run(id); }

export function authKey(req) {
  const m = /^Bearer (tk_.+)$/.exec(req.headers.authorization || '');
  if (!m) return null;
  const row = db.prepare('SELECT * FROM api_keys WHERE hash = ? AND revoked = 0').get(sha(m[1]));
  if (row && now() - (row.last_used || 0) > 60_000) db.prepare('UPDATE api_keys SET last_used = ? WHERE id = ?').run(now(), row.id);
  return row || null;
}

// ---------- what the UI shows ----------

export function status() {
  const c = cfg();
  const list = workers().map((w) => {
    const d = devices.get(w.id);
    const s = c.devices[w.id] || { enabled: false, off: [] };
    const off = new Set(s.off || []);
    return {
      id: w.id, name: w.name, online: w.online, enabled: !!s.enabled,
      optedIn: !!d?.aiSharing, // the device's own worker was started with --share-ai
      active: d ? d.active.size + d.queue.length : 0, served: d?.served || 0, avgMs: d?.served ? Math.round(d.totalMs / d.served) : null,
      engines: (d?.engines || []).map((e) => ({ kind: e.kind, url: e.url, version: e.version, loaded: e.loaded, models: e.models.map((m) => ({ ...m, enabled: !off.has(m.id) })) })),
    };
  });
  return {
    devices: list,
    models: models(),
    keys: db.prepare('SELECT id, name, created, last_used FROM api_keys WHERE revoked = 0 ORDER BY created DESC').all(),
    usage: db.prepare('SELECT ts, client, device, model, ms, status, bytes FROM ai_usage ORDER BY ts DESC LIMIT 30').all(),
  };
}
