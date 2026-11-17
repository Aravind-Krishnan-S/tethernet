// Grid models: one model too big for any single device, its layers spread over several devices' memory.
//
// llama.cpp does the splitting: llama-server runs here on the hub, and every helper device runs llama.cpp's rpc-server,
// which lends that device's RAM or GPU. rpc-server has no password, so helpers only run it on their own 127.0.0.1.
// Each helper's worker opens WebSockets to this hub with its worker token (/ws/grid); llama-server connects to a local
// port here, and that connection is carried over one of those sockets. No device opens a port to the network.
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getSetting, setSetting } from './db.js';
import { workers } from './hub.js';
import { extraModelDirs } from './modellib.js';

const err = (status, message) => Object.assign(new Error(message), { status });
const now = () => Date.now();
const WIN = process.platform === 'win32';
const READY_MS = 90_000; // helpers starting rpc-server
const LOAD_MS = 60 * 60_000; // the first load sends every helper its share of the weights over the network
const CONNECT_MS = 30_000; // waiting for a helper's socket when llama-server connects
const MB = 1024 * 1024;

// ---------- llama.cpp ----------

export const llamaDir = () => process.env.TETHER_LLAMA_DIR || getSetting('grid.llamaDir', '') || '';

function findBin(...names) {
  const dir = llamaDir();
  for (const name of names) {
    const exe = WIN ? `${name}.exe` : name;
    if (dir) { const p = path.join(dir, exe); if (fs.existsSync(p)) return p; continue; }
    try {
      const r = spawnSync(WIN ? 'where' : 'which', [exe], { windowsHide: true, encoding: 'utf8', timeout: 5000 });
      const p = r.status === 0 && r.stdout.split(/\r?\n/)[0].trim();
      if (p) return p;
    } catch {}
  }
  return null;
}

let binCache = null;
function bins() {
  if (!binCache || now() - binCache.at > 30_000) {
    const server = findBin('llama-server');
    let build = null;
    if (server) {
      try { build = /build (\d+)/.exec(spawnSync(server, ['--version'], { windowsHide: true, encoding: 'utf8', timeout: 15_000 }).stderr || '')?.[1] || null; } catch {}
    }
    binCache = { at: now(), server, rpc: findBin('ggml-rpc-server', 'rpc-server'), build };
  }
  return binCache;
}

export function setLlamaDir(dir) {
  if (session && !['failed', 'stopped'].includes(session.status)) throw err(409, 'Stop the grid model before changing the llama.cpp folder.');
  dir = String(dir || '').trim().replace(/^"|"$/g, '');
  if (dir && !fs.existsSync(path.join(dir, WIN ? 'llama-server.exe' : 'llama-server'))) {
    throw err(400, `There’s no llama-server${WIN ? '.exe' : ''} in that folder. Pick the folder you unzipped llama.cpp into.`);
  }
  setSetting('grid.llamaDir', dir);
  binCache = null;
  return dir;
}

// ---------- model files on the hub ----------

/** GGUF files this hub can load: Ollama's downloads, LM Studio's folder, and any folders the user added. */
let modelCache = null;
export function modelFiles() {
  if (modelCache && now() - modelCache.at < 30_000) return modelCache.list;
  const list = [];
  const ollama = process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models');
  const walk = (dir, depth, fn) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth > 0) walk(p, depth - 1, fn); else if (e.isFile()) fn(p);
    }
  };
  // Ollama keeps each model as a manifest pointing at a GGUF blob.
  const manifests = path.join(ollama, 'manifests');
  walk(manifests, 4, (file) => {
    try {
      const [host, ns, model, tag] = path.relative(manifests, file).split(path.sep);
      if (!tag) return;
      const layer = (JSON.parse(fs.readFileSync(file, 'utf8')).layers || []).find((l) => /image\.model$/.test(l.mediaType));
      const blob = layer && path.join(ollama, 'blobs', String(layer.digest).replace(':', '-'));
      if (!blob || !fs.existsSync(blob)) return;
      const name = host === 'registry.ollama.ai' && ns === 'library' ? `${model}:${tag}` : `${host}/${ns}/${model}:${tag}`;
      list.push({ id: `ollama:${name}`, name, source: 'Ollama', file: blob, size: fs.statSync(blob).size });
    } catch {}
  });
  const dirs = [path.join(os.homedir(), '.lmstudio', 'models'), path.join(os.homedir(), '.cache', 'lm-studio', 'models'), ...getSetting('grid.modelDirs', []), ...extraModelDirs()];
  for (const dir of dirs) {
    walk(dir, 4, (file) => {
      const base = path.basename(file);
      // Skip vision projectors and the 2nd+ parts of split models (llama.cpp loads the rest from part 1).
      if (!/\.gguf$/i.test(base) || /^mmproj/i.test(base) || /-0000[2-9]-of-|-000[1-9]\d-of-/.test(base)) return;
      try {
        const name = base.replace(/\.gguf$/i, '');
        list.push({ id: `file:${file}`, name, source: dir.includes('lm') ? 'LM Studio' : path.basename(dir), file, size: fs.statSync(file).size });
      } catch {}
    });
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  modelCache = { at: now(), list };
  return list;
}

export function addModelDir(dir) {
  dir = String(dir || '').trim().replace(/^"|"$/g, '');
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw err(400, 'That folder doesn’t exist on the hub.');
  const dirs = getSetting('grid.modelDirs', []);
  if (!dirs.includes(dir)) setSetting('grid.modelDirs', [...dirs, dir].slice(-10));
  modelCache = null;
}

// ---------- helpers: what each device can lend (reported by its worker on every poll) ----------

const helpers = new Map(); // worker id -> report
export function report(worker, g) {
  if (!g || typeof g !== 'object') return;
  const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  helpers.set(worker.id, {
    capable: !!g.capable, why: g.why ? String(g.why).slice(0, 200) : null,
    memFree: n(g.memFree), memTotal: n(g.memTotal),
    gpus: Array.isArray(g.gpus) ? g.gpus.slice(0, 8).map((x) => ({ name: String(x.name || 'GPU').slice(0, 60), freeMb: n(x.freeMb), totalMb: n(x.totalMb) })) : [],
    id: g.id ? String(g.id) : null, state: String(g.state || 'idle').slice(0, 20), error: g.error ? String(g.error).slice(0, 300) : null,
    pipes: n(g.pipes), at: now(),
  });
}

/** What a device can hold: the hub's own GPU is used by llama-server directly, so the hub lends only its RAM. */
function lendable(w, h) {
  const ram = Math.max(0, h.memFree - 1024 * MB); // leave the device 1 GB to keep working
  const vram = w.local ? 0 : (h.gpus || []).reduce((a, g) => Math.max(a, Math.max(0, g.freeMb - 300) * MB), 0); // rpc-server lends one device
  return { bytes: vram || ram, kind: vram ? 'gpu' : 'ram' };
}

// ---------- the running model ----------

let session = null;
const spares = new Map(); // worker id -> idle sockets from that helper

/** What a worker is told on each poll: lend memory for this session, or nothing. */
export function instruction(worker) {
  if (!session || ['failed', 'stopped'].includes(session.status)) return null;
  const m = session.members.find((x) => x.id === worker.id);
  return m ? { id: session.id, cpu: !!m.local } : null;
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

function log(s, line) {
  s.log.push(line);
  if (s.log.length > 80) s.log.splice(0, s.log.length - 80);
}

function fail(s, message) {
  if (s.status === 'failed' || s.status === 'stopped') return;
  s.status = 'failed'; s.error = message; s.ended = now();
  teardown(s);
}

function teardown(s) {
  try { s.server?.kill(); } catch {}
  for (const m of s.members) { try { m.listener?.close(); } catch {} for (const c of m.open) c(); }
  for (const list of spares.values()) for (const ws of list) { try { ws.close(); } catch {} }
  spares.clear();
}

export function start({ model, devices = [], ctx = 8192 }) {
  if (session && !['failed', 'stopped'].includes(session.status)) throw err(409, 'A grid model is already running. Stop it first.');
  const b = bins();
  if (!b.server) throw err(400, 'Tethernet can’t find llama.cpp on the hub. Set its folder first.');
  const m = modelFiles().find((x) => x.id === model);
  if (!m) throw err(404, 'That model file isn’t on the hub any more.');
  const online = new Map(workers().filter((w) => w.online).map((w) => [w.id, w]));
  const members = [];
  for (const id of new Set((Array.isArray(devices) ? devices : []).map(String))) {
    const w = online.get(id), h = helpers.get(id);
    if (!w) throw err(400, 'One of the chosen devices went offline.');
    if (!h?.capable) throw err(400, `${w.name} can’t lend memory: ${h?.why || 'its worker wasn’t started with --share-grid.'}`);
    members.push({ id, name: w.name, local: w.local, listener: null, port: 0, conns: 0, open: new Set() });
  }
  ctx = Math.min(131072, Math.max(512, Number(ctx) || 8192));
  session = { id: crypto.randomUUID(), model: m, alias: `grid:${m.name}`, ctx, members, status: 'starting', error: null, log: [], server: null, port: 0, started: now(), ended: null, served: 0 };
  run(session).catch((e) => fail(session, e.message));
  return view();
}

export function stop() {
  if (!session || ['failed', 'stopped'].includes(session.status)) return;
  session.status = 'stopped'; session.ended = now();
  teardown(session);
}

async function run(s) {
  // 1. Every helper starts rpc-server (they hear about it on their next poll, within a couple of seconds).
  const end = now() + READY_MS;
  for (;;) {
    if (s.status !== 'starting') return;
    const waiting = s.members.filter((m) => { const h = helpers.get(m.id); return !(h && h.id === s.id && h.state === 'ready' && (spares.get(m.id) || []).length); });
    const broken = s.members.map((m) => [m, helpers.get(m.id)]).find(([, h]) => h && h.id === s.id && h.state === 'failed');
    if (broken) throw new Error(`${broken[0].name}: ${broken[1].error || 'couldn’t start lending memory.'}`);
    if (!waiting.length) break;
    if (now() > end) throw new Error(`${waiting.map((m) => m.name).join(', ')} didn’t get ready in time. Is the worker running with --share-grid?`);
    await new Promise((r) => setTimeout(r, 500));
  }
  // 2. A local port per helper, carried over that helper's sockets.
  for (const m of s.members) {
    m.listener = net.createServer((sock) => carry(s, m, sock));
    await new Promise((resolve, reject) => m.listener.once('error', reject).listen(0, '127.0.0.1', resolve));
    m.port = m.listener.address().port;
  }
  // 3. llama-server here, using this hub's GPU directly and every helper through --rpc.
  s.port = await freePort();
  const b = bins();
  const a = ['-m', s.model.file, '--host', '127.0.0.1', '--port', String(s.port), '-ngl', '999', '-c', String(s.ctx), '--alias', s.alias, '--no-webui'];
  if (s.members.length) a.push('--rpc', s.members.map((m) => `127.0.0.1:${m.port}`).join(','));
  log(s, `llama-server ${a.join(' ')}`);
  s.status = 'loading';
  s.server = spawn(b.server, a, { windowsHide: true, cwd: path.dirname(b.server), stdio: ['ignore', 'pipe', 'pipe'] });
  let partial = '';
  const take = (d) => {
    const lines = (partial + d).split(/\r?\n/);
    partial = lines.pop();
    for (const l of lines) if (l.trim() && !/^\s*$/.test(l)) log(s, l.slice(0, 300));
  };
  s.server.stdout.on('data', take); s.server.stderr.on('data', take);
  s.server.on('error', (e) => fail(s, `Couldn’t start llama-server: ${e.message}`));
  s.server.on('exit', (code) => {
    if (s.status === 'stopped') return;
    const why = [...s.log].reverse().find((l) => /error|failed|out of memory|unable|cannot/i.test(l));
    fail(s, `llama-server stopped (exit ${code})${why ? `: ${why.replace(/^[\d.]+ [A-Z] /, '')}` : '.'}`);
  });
  // 4. Ready once it answers /health (the first load copies each helper its share of the model).
  const loadEnd = now() + LOAD_MS;
  while (s.status === 'loading') {
    try {
      const r = await fetch(`http://127.0.0.1:${s.port}/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) { s.status = 'ready'; s.readyAt = now(); break; }
    } catch {}
    if (now() > loadEnd) throw new Error('Loading took too long.');
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** Carries one connection from llama-server to a helper's rpc-server over one of that helper's sockets. */
function carry(s, m, sock) {
  sock.setNoDelay(true);
  sock.pause();
  const until = now() + CONNECT_MS;
  const attach = () => {
    if (s.status === 'failed' || s.status === 'stopped') return sock.destroy();
    const list = spares.get(m.id) || [];
    let ws = null;
    while (list.length && !ws) { const x = list.shift(); if (x.readyState === 1) ws = x; }
    if (!ws) return now() > until ? sock.destroy() : void setTimeout(attach, 50);
    let done = false;
    const close = () => {
      if (done) return;
      done = true; m.conns--; m.open.delete(close);
      try { ws.close(); } catch {}
      sock.destroy();
    };
    m.conns++; m.open.add(close);
    ws.send('open');
    ws.on('message', (d, isBinary) => {
      if (!isBinary) return;
      if (!sock.write(d)) { ws.pause(); sock.once('drain', () => ws.resume()); }
    });
    sock.on('data', (d) => {
      ws.send(d);
      if (ws.bufferedAmount > 16 * MB) {
        sock.pause();
        const t = setInterval(() => { if (ws.bufferedAmount < 2 * MB || ws.readyState !== 1) { clearInterval(t); sock.resume(); } }, 10);
      }
    });
    ws.on('close', close); sock.on('close', close); sock.on('error', close);
    sock.resume();
  };
  attach();
}

/** A helper's worker opened a socket (/ws/grid): keep it until llama-server needs a connection to that helper. */
export function accepts(worker, sessionId) {
  return !!session && session.id === sessionId && !['failed', 'stopped'].includes(session.status) && session.members.some((m) => m.id === worker.id);
}
export function addSpare(worker, ws) {
  const list = spares.get(worker.id) || [];
  spares.set(worker.id, list);
  list.push(ws);
  ws.on('close', () => { const i = list.indexOf(ws); if (i >= 0) list.splice(i, 1); });
}

// ---------- serving /v1 ----------

export const servedModel = () => (session?.status === 'ready' ? session.alias : null);

/** Streams one OpenAI-style request to the grid model's llama-server. */
export async function forward(res, p, body) {
  const s = session;
  const ctl = new AbortController();
  res.on('close', () => ctl.abort());
  const r = await fetch(`http://127.0.0.1:${s.port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctl.signal });
  const type = r.headers.get('content-type') || 'application/json';
  const out = { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Tether-Device': 'grid' };
  if (/event-stream/.test(type)) { out['X-Accel-Buffering'] = 'no'; out.Connection = 'keep-alive'; }
  res.writeHead(r.status, out);
  let bytes = 0;
  try { for await (const c of r.body) { bytes += c.length; res.write(c); } } catch { /* client went away */ }
  if (!res.writableEnded) res.end();
  s.served++;
  return { status: r.status, bytes };
}

// ---------- what the UI shows ----------

export function view() {
  const b = bins();
  const ws = workers().filter((w) => w.online).map((w) => {
    const h = helpers.get(w.id);
    const fresh = h && now() - h.at < 30_000;
    const lend = fresh && h.capable ? lendable(w, h) : { bytes: 0, kind: null };
    return {
      id: w.id, name: w.name, local: w.local, platform: w.platform,
      capable: !!(fresh && h.capable), why: fresh ? h.why : 'Its worker isn’t lending memory (start it with --share-grid).',
      lend: lend.bytes, lendKind: lend.kind, memTotal: fresh ? h.memTotal : null, gpus: fresh ? h.gpus : [],
    };
  });
  // The hub's own GPU, used by llama-server directly.
  const local = ws.find((w) => w.local);
  const localGpu = local ? (local.gpus || []).reduce((a, g) => a + Math.max(0, g.freeMb - 300) * MB, 0) : 0;
  const s = session;
  return {
    llama: { dir: llamaDir(), fromEnv: !!process.env.TETHER_LLAMA_DIR, server: !!b.server, rpc: !!b.rpc, build: b.build },
    models: modelFiles().map(({ id, name, source, size }) => ({ id, name, source, size })),
    modelDirs: getSetting('grid.modelDirs', []),
    devices: ws, hubGpu: localGpu,
    session: s && {
      id: s.id, model: s.model.name, alias: s.alias, size: s.model.size, ctx: s.ctx, status: s.status, error: s.error,
      started: s.started, readyAt: s.readyAt || null, ended: s.ended, served: s.served,
      members: s.members.map((m) => {
        const h = helpers.get(m.id);
        return { id: m.id, name: m.name, local: m.local, conns: m.conns, state: h?.id === s.id ? h.state : 'waiting', error: h?.id === s.id ? h.error : null };
      }),
      log: s.log.slice(-25),
    },
  };
}

export function shutdown() { if (session) stop(); }
