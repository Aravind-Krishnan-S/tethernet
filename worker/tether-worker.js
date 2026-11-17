#!/usr/bin/env node
// Tethernet worker: runs jobs sent from a Tethernet hub. No dependencies; needs Node 18+.
//
//   node tether-worker.js --hub https://your-pc.tailxxxx.ts.net --token tw_xxx [--hub https://standby...] [--name "My phone"]
//
// Give --hub more than once (or comma-separated) to list standby hubs; the worker uses the first that answers.
// --share-grid [--llama-dir <llama.cpp folder>] lends this device's memory for models too big for one device (Node 22+).
// Works on Windows, macOS, Linux and Android (Termux: `pkg install nodejs`).

import { spawn, spawnSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const args = process.argv.slice(2);
const opt = (name) => {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === `--${name}` && args[i + 1]) out.push(...args[++i].split(','));
    else if (args[i].startsWith(`--${name}=`)) out.push(...args[i].slice(name.length + 3).split(','));
  }
  return out.map((s) => s.trim()).filter(Boolean);
};

const HUBS = (opt('hub').length ? opt('hub') : (process.env.TETHER_HUB || '').split(',')).map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
const TOKEN = opt('token')[0] || process.env.TETHER_TOKEN;
const NAME = opt('name')[0] || os.hostname();
const SLOTS = Math.max(1, Number(opt('slots')[0]) || 1);
// ---- AI sharing (opt-in on this device) ----
const SHARE_AI = args.includes('--share-ai') || process.env.TETHER_SHARE_AI === '1';
const AI_SLOTS = Math.max(1, Number(opt('ai-slots')[0]) || 4);
const AI_MODELS = opt('ai-models'); // optional: only ever share these models
// Only these engine endpoints are ever reachable through the bridge: no model deletion, pulling, or admin calls.
const AI_PATHS = new Set(['/v1/chat/completions', '/v1/completions', '/v1/embeddings']);
let aiEngines = [];
// ---- Grid: lend this device's memory to one model too big for any single device (opt-in on this device) ----
const SHARE_GRID = args.includes('--share-grid') || process.env.TETHER_SHARE_GRID === '1';
const LLAMA_DIR = opt('llama-dir')[0] || process.env.TETHER_LLAMA_DIR || '';
const PARENT = Number(opt('parent')[0]) || 0; // set when Tethernet itself launches this worker: exit if it dies
const POLL_MS = 2000;
const OUTPUT_FLUSH_MS = 700;

if (!HUBS.length || !TOKEN) {
  console.error('Usage: node tether-worker.js --hub <url> [--hub <standby url>] --token <tw_…> [--name <name>] [--slots 1]');
  process.exit(2);
}

const WIN = process.platform === 'win32';
const have = (cmd, a = ['--version']) => { try { return spawnSync(cmd, a, { windowsHide: true, timeout: 5000 }).status === 0; } catch { return false; } };
const PYTHON = [WIN ? 'python' : 'python3', 'python'].find((p) => have(p));
const SHELLS = WIN ? ['powershell', 'cmd'] : ['sh'];
if (PYTHON) SHELLS.push('python');
// Optional plugins that live next to this file; a worker started without them simply reports nothing extra.
const plugin = async (file, fn) => { try { const m = await import(new URL(file, import.meta.url)); return () => { try { return m[fn]() ?? undefined; } catch { return undefined; } }; } catch { return () => undefined; } };
const collectHealth = await plugin('./health.js', 'collect');
const scanModels = await plugin('./scan-models.js', 'scan');
let modelsKey = '', modelsAt = 0;
const INFO = { name: NAME, platform: process.env.PREFIX?.includes('com.termux') ? 'android' : process.platform, shells: SHELLS };

function commandFor(shell, command) {
  if (shell === 'auto') shell = WIN ? 'powershell' : 'sh';
  switch (shell) {
    case 'powershell': return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]];
    case 'cmd': return ['cmd.exe', ['/d', '/s', '/c', command]];
    case 'python': return [PYTHON, ['-c', command]];
    default: return ['sh', ['-c', command]];
  }
}

const running = new Map(); // job id -> { child, cancelled }
let hubIndex = 0;
let lastRtt = null;

// ---------- self-measurement: tells the hub what this device can do, so it can recommend a fair split ----------

const KERNEL = `const { parentPort, workerData } = require('node:worker_threads');
let x = 0, n = 0; const end = performance.now() + workerData.ms;
while (performance.now() < end) { for (let i = 0; i < 20000; i++) x += Math.sqrt(i) * Math.sin(i); n += 20000; }
parentPort.postMessage(n / workerData.ms + (x === 42 ? 1e-9 : 0));`;

const kernelOnce = (ms) => new Promise((resolve) => {
  const w = new Worker(KERNEL, { eval: true, workerData: { ms } });
  w.once('message', resolve); w.once('error', () => resolve(0));
});

function cpuBusy(ms = 300) {
  const snap = () => os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.total += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, total: 0 });
  const a = snap();
  return new Promise((r) => setTimeout(() => { const b = snap(); const d = b.total - a.total; r(d > 0 ? Math.max(0, Math.min(1, 1 - (b.idle - a.idle) / d)) : 0); }, ms));
}

function gpuInfo() {
  try {
    const r = spawnSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 6000, encoding: 'utf8' });
    if (r.status !== 0) return null;
    const rows = r.stdout.trim().split('\n').map((l) => l.split(',').map((s) => s.trim()));
    const best = rows.sort((a, b) => Number(b[1]) - Number(a[1]))[0];
    return best ? { name: best[0], vramMb: Number(best[1]) || 0, count: rows.length } : null;
  } catch { return null; }
}

function batteryInfo() {
  try {
    if (process.platform === 'win32') {
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$b = Get-CimInstance Win32_Battery | Select-Object -First 1; if ($b) { \"$($b.EstimatedChargeRemaining),$($b.BatteryStatus)\" }"], { windowsHide: true, timeout: 8000, encoding: 'utf8' });
      const [pct, status] = r.stdout.trim().split(',').map(Number);
      return Number.isFinite(pct) ? { percent: pct, charging: status !== 1 } : null; // 1 = discharging
    }
    const dir = fs.readdirSync('/sys/class/power_supply').find((n) => /^BAT/i.test(n));
    if (!dir) return null;
    const base = path.join('/sys/class/power_supply', dir);
    return { percent: Number(fs.readFileSync(path.join(base, 'capacity'), 'utf8')), charging: !/discharging/i.test(fs.readFileSync(path.join(base, 'status'), 'utf8')) };
  } catch { return null; }
}

async function benchmark() {
  const busy = await cpuBusy(300);
  // Two rounds, keeping the better: another program stealing the CPU mid-test would otherwise make a device look slow.
  const threads = Math.min(os.cpus().length, 64);
  const round = async () => ({
    st: await kernelOnce(300),
    mt: (await Promise.all(Array.from({ length: threads }, () => kernelOnce(300)))).reduce((a, b) => a + b, 0),
  });
  const r1 = await round(), r2 = await round();
  const st = Math.max(r1.st, r2.st);
  // All cores together can't really be slower than one; a lower reading means the threads were fighting other work
  // (a busy or shared machine), so don't let that noise make the device look weak.
  const mt = Math.max(r1.mt, r2.mt, st);
  return {
    at: Date.now(), platform: INFO.platform, arch: process.arch, node: process.version,
    cores: os.cpus().length, memTotal: os.totalmem(), memFree: os.freemem(),
    st: Math.round(st), mt: Math.round(mt), busy: Math.round(busy * 100) / 100,
    gpu: gpuInfo(), battery: batteryInfo(), rttMs: lastRtt,
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- fan speeds ----------
// Windows only publishes fan speeds if the hardware vendor's driver does, and many laptops need administrator rights to read
// them. So this checks every source it can and reports why when it finds nothing.
//   1. a helper file written by something with the right access (see scripts/install-fan-helper.ps1)
//   2. LibreHardwareMonitor / OpenHardwareMonitor, if running (they expose fans over WMI)
//   3. Linux: /sys/class/hwmon

const FANS_FILE = process.env.TETHER_FANS_FILE || (process.platform === 'win32' ? path.join(process.env.ProgramData || 'C:\\ProgramData', 'Tether', 'fans.json') : null);
let fans = { list: [], source: null, hint: null };
let lhmTryAt = 0, lhmWorked = false;

function fansFromFile() {
  if (!FANS_FILE) return null;
  try {
    const st = fs.statSync(FANS_FILE);
    if (Date.now() - st.mtimeMs > 20_000) return null; // stale: the helper isn't running
    const j = JSON.parse(fs.readFileSync(FANS_FILE, 'utf8'));
    return (j.fans || []).filter((f) => Number.isFinite(Number(f.rpm))).map((f) => ({ name: String(f.name || 'Fan'), rpm: Math.round(Number(f.rpm)), percent: f.percent ?? null }));
  } catch { return null; }
}

function fansFromHwmon() {
  const out = [];
  try {
    for (const h of fs.readdirSync('/sys/class/hwmon')) {
      const dir = path.join('/sys/class/hwmon', h);
      let chip = h; try { chip = fs.readFileSync(path.join(dir, 'name'), 'utf8').trim(); } catch {}
      for (const f of fs.readdirSync(dir).filter((n) => /^fan\d+_input$/.test(n))) {
        const rpm = Number(fs.readFileSync(path.join(dir, f), 'utf8'));
        let label = `${chip} ${f.replace('_input', '')}`; try { label = fs.readFileSync(path.join(dir, f.replace('_input', '_label')), 'utf8').trim(); } catch {}
        if (Number.isFinite(rpm)) out.push({ name: label, rpm, percent: null });
      }
    }
  } catch { return null; }
  return out;
}

function fansFromLhm() {
  return new Promise((resolve) => {
    const script = "foreach ($ns in 'root\\LibreHardwareMonitor','root\\OpenHardwareMonitor') { try { Get-CimInstance -Namespace $ns -ClassName Sensor -Filter \"SensorType='Fan'\" -ErrorAction Stop | ForEach-Object { \"$($_.Name)|$($_.Value)\" }; break } catch {} }";
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = ''; const t = setTimeout(() => p.kill(), 8000);
    p.stdout.on('data', (d) => (out += d)); p.on('close', () => { clearTimeout(t); resolve(out.trim() ? out.trim().split(/\r?\n/).map((l) => { const [name, v] = l.split('|'); return { name, rpm: Math.round(Number(v)), percent: null }; }).filter((f) => Number.isFinite(f.rpm)) : null); });
    p.on('error', () => { clearTimeout(t); resolve(null); });
  });
}

async function readFans() {
  let list = null, source = null;
  if (process.platform === 'win32') {
    list = fansFromFile(); if (list) source = 'helper';
    // Looking for LibreHardwareMonitor costs a PowerShell start, so after a miss only retry every couple of minutes.
    if (!list && (lhmWorked || Date.now() - lhmTryAt > 120_000)) { lhmTryAt = Date.now(); list = await fansFromLhm(); lhmWorked = !!list; if (list) source = 'LibreHardwareMonitor'; }
  } else { list = fansFromHwmon(); if (list?.length) source = 'hwmon'; }
  if (list?.length) { fans = { list, source, hint: null }; return; }
  const hint = process.platform === 'win32'
    ? 'Windows doesn’t expose this device’s fan speeds. Run scripts/install-fan-helper.ps1 as administrator (ASUS), or run LibreHardwareMonitor.'
    : process.platform === 'linux' ? 'No fan sensors found in /sys/class/hwmon (the device may not report fans, or lm-sensors may need setting up).' : 'This system doesn’t expose fan speeds.';
  fans = { list: [], source: null, hint };
}

// ---------- AI engines on this device ----------

// Where each provider listens by default. Anything not listed can be added with --ai-url name=http://host:port.
// All of them are reached through the OpenAI-compatible /v1 API; Ollama also gets richer model details.
const PROVIDERS = [
  { kind: 'ollama', url: 'http://127.0.0.1:11434' },
  { kind: 'lmstudio', url: 'http://127.0.0.1:1234' },
  { kind: 'llamacpp', url: 'http://127.0.0.1:8080' }, // also LocalAI / llamafile: told apart below
  { kind: 'koboldcpp', url: 'http://127.0.0.1:5001' },
  { kind: 'jan', url: 'http://127.0.0.1:1337' },
  { kind: 'vllm', url: 'http://127.0.0.1:8000' },
  { kind: 'textgen', url: 'http://127.0.0.1:5000' }, // text-generation-webui, TabbyAPI
  { kind: 'gpt4all', url: 'http://127.0.0.1:4891' },
];

// Optional API keys for providers that require one: --ai-key kind=KEY (or TETHER_AI_KEY_<KIND>). Kept in memory only.
const AI_KEYS = Object.fromEntries(opt('ai-key').map((s) => { const i = s.indexOf('='); return i > 0 ? [s.slice(0, i), s.slice(i + 1)] : ['*', s]; }));
const keyFor = (kind) => AI_KEYS[kind] || process.env[`TETHER_AI_KEY_${String(kind).toUpperCase()}`] || AI_KEYS['*'] || null;
const authHeaders = (kind) => (keyFor(kind) ? { Authorization: `Bearer ${keyFor(kind)}` } : {});

function engineCandidates() {
  const given = opt('ai-url'); // kind=url, e.g. koboldcpp=http://127.0.0.1:5001
  let list;
  if (given.length) list = given.map((s) => { const i = s.indexOf('='); return i > 0 && !/^https?$/.test(s.slice(0, i)) ? { kind: s.slice(0, i), url: s.slice(i + 1) } : { kind: 'openai', url: s }; });
  else {
    let ollama = process.env.OLLAMA_HOST || PROVIDERS[0].url;
    if (!/^https?:\/\//.test(ollama)) ollama = `http://${ollama}`;
    list = [{ kind: 'ollama', url: ollama.replace('0.0.0.0', '127.0.0.1') }, ...PROVIDERS.slice(1)];
  }
  // Never treat a Tethernet hub as an engine: that would loop requests back into the gateway.
  const hubHosts = new Set(HUBS.map((h) => { try { return new URL(h).host; } catch { return h; } }));
  return list.map((c) => ({ ...c, url: c.url.replace(/\/+$/, '') })).filter((c) => { try { return !hubHosts.has(new URL(c.url).host); } catch { return false; } });
}

/** Several servers share a port or look alike; ask each a question only it answers. */
async function identify(c, get) {
  if (c.kind === 'llamacpp') {
    try { await get('/props'); return 'llamacpp'; } catch {}
    try { await get('/readyz'); return 'localai'; } catch {}
    return 'openai';
  }
  if (c.kind === 'vllm') { try { await get('/version'); return 'vllm'; } catch { return 'openai'; } }
  if (c.kind === 'koboldcpp') { try { const j = await get('/api/extra/version'); if (/kobold/i.test(JSON.stringify(j))) return 'koboldcpp'; } catch {} return 'openai'; }
  return c.kind;
}

const isEmbedding = (id) => /embed|bge-|e5-|minilm|gte-|nomic-embed/i.test(id);

async function detectEngines() {
  const found = [];
  for (const c of engineCandidates()) {
    const get = async (p) => { const r = await fetch(c.url + p, { headers: authHeaders(c.kind), signal: AbortSignal.timeout(1500) }); if (!r.ok) throw new Error(String(r.status)); const t = await r.text(); try { return JSON.parse(t); } catch { return t; } }; // some health checks answer plain text
    try {
      let models = [], version = null, loaded = [];
      let kind = c.kind;
      if (kind === 'ollama') {
        version = (await get('/api/version')).version;
        models = ((await get('/api/tags')).models || []).map((m) => ({ id: m.name, size: m.size, family: m.details?.family, params: m.details?.parameter_size, quant: m.details?.quantization_level }));
        try { loaded = ((await get('/api/ps')).models || []).map((m) => m.name); } catch {}
      } else {
        const j = await get('/v1/models'); // anything OpenAI-compatible answers this
        models = (j.data || j.models || []).map((m) => ({ id: m.id || m.name })).filter((m) => m.id);
        kind = await identify(c, get);
      }
      models = models.map((m) => ({ ...m, type: isEmbedding(m.id) ? 'embedding' : 'chat' }));
      if (AI_MODELS.length) models = models.filter((m) => AI_MODELS.includes(m.id));
      found.push({ kind, keyKind: c.kind, url: c.url, version, loaded, models: models.slice(0, 200) });
    } catch { /* not running, or needs a key we don't have */ }
  }
  return found;
}

/** Forwards one request from the hub to the local engine and streams the answer back. */
async function serveAi(req) {
  const ctl = new AbortController();
  let buf = Buffer.alloc(0), last = Date.now(), cancelled = false;
  const send = async (path, body) => { const r = await call(path, body); if (r?.cancel) { cancelled = true; ctl.abort(); } return r; };
  const flush = async () => { if (!buf.length) return; const data = buf.toString('base64'); buf = Buffer.alloc(0); last = Date.now(); await send('/api/worker/ai/chunk', { id: req.id, data }); };
  try {
    if (!AI_PATHS.has(req.path)) throw new Error('That endpoint is not shared.');
    const engine = aiEngines.find((e) => e.models.some((m) => m.id === req.model));
    if (!engine) throw new Error(`This device doesn't have ${req.model} any more.`);
    const res = await fetch(engine.url + req.path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders(engine.keyKind || engine.kind) }, body: req.body, signal: ctl.signal });
    await send('/api/worker/ai/begin', { id: req.id, status: res.status, headers: { 'content-type': res.headers.get('content-type') || 'application/json' } });
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf = Buffer.concat([buf, value]);
      if (Date.now() - last > 60 || buf.length > 32_768) await flush();
      if (cancelled) break;
    }
    await flush();
    await call('/api/worker/ai/end', { id: req.id });
  } catch (e) {
    if (!cancelled) { try { await call('/api/worker/ai/end', { id: req.id, error: e.message }); } catch {} }
  }
}

async function aiLoop() {
  let active = 0;
  let lastDetect = 0;
  let freed = null; // resolved when a request finishes, so a full worker picks up the next one at once
  for (;;) {
    if (Date.now() - lastDetect > 20_000) { aiEngines = await detectEngines(); lastDetect = Date.now(); }
    if (!aiEngines.some((e) => e.models.length)) { await sleep(1500); continue; }
    if (active >= AI_SLOTS) { await Promise.race([new Promise((r) => { freed = r; }), sleep(1500)]); continue; }
    try {
      const r = await call('/api/worker/ai/next', {}, 20_000);
      if (r.req) { active++; serveAi(r.req).finally(() => { active--; freed?.(); }); }
    } catch { await sleep(2000); }
  }
}

// ---------- grid: this device holds part of a big model for the hub ----------
// llama.cpp's rpc-server has no password, so it only ever listens on 127.0.0.1 here. The hub reaches it through
// WebSockets this worker opens to the hub with its own token: nothing on this device is opened to the network.

/** llama.cpp program, from --llama-dir or PATH. Newer builds call the RPC server ggml-rpc-server. */
function findLlama(...names) {
  for (const name of names) {
    const exe = WIN ? `${name}.exe` : name;
    if (LLAMA_DIR) { const p = path.join(LLAMA_DIR, exe); if (fs.existsSync(p)) return p; continue; }
    try {
      const r = spawnSync(WIN ? 'where' : 'which', [exe], { windowsHide: true, encoding: 'utf8', timeout: 5000 });
      const p = r.status === 0 && r.stdout.split(/\r?\n/)[0].trim();
      if (p) return p;
    } catch {}
  }
  return null;
}
const RPC_BIN = SHARE_GRID ? findLlama('ggml-rpc-server', 'rpc-server') : null;
const GRID_SPARES = 2; // sockets kept open so the hub can connect without waiting for a poll

let grid = { id: null, state: 'idle', error: null, child: null, port: 0, spares: 0, pipes: 0, sockets: new Set() };
let gpuMemAt = 0, gpuMem = null;

function gpuFree() {
  if (Date.now() - gpuMemAt < 15_000) return gpuMem;
  gpuMemAt = Date.now();
  try {
    const r = spawnSync('nvidia-smi', ['--query-gpu=name,memory.total,memory.free', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 6000, encoding: 'utf8' });
    gpuMem = r.status === 0 ? r.stdout.trim().split('\n').map((l) => { const [name, total, free] = l.split(',').map((s) => s.trim()); return { name, totalMb: Number(total) || 0, freeMb: Number(free) || 0 }; }) : null;
  } catch { gpuMem = null; }
  return gpuMem;
}

function gridInfo() {
  return {
    capable: !!RPC_BIN && typeof WebSocket === 'function',
    why: !RPC_BIN ? 'llama.cpp’s rpc-server wasn’t found (give --llama-dir).' : typeof WebSocket !== 'function' ? 'Needs Node 22 or newer.' : null,
    memFree: os.freemem(), memTotal: os.totalmem(), gpus: gpuFree(),
    id: grid.id, state: grid.state, error: grid.error, pipes: grid.pipes,
  };
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function waitPort(port, ms, failed) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (failed()) return false;
    const ok = await new Promise((r) => { const c = net.connect(port, '127.0.0.1', () => { c.destroy(); r(true); }); c.on('error', () => r(false)); });
    if (ok) return true;
    await sleep(300);
  }
  return false;
}

function stopGrid() {
  const g = grid;
  g.state = 'stopped';
  for (const ws of g.sockets) { try { ws.close(); } catch {} }
  if (g.child) killTree(g.child);
  grid = { id: null, state: 'idle', error: null, child: null, port: 0, spares: 0, pipes: 0, sockets: new Set() };
}

async function startGrid(want) {
  stopGrid();
  const g = grid = { id: want.id, state: 'starting', error: null, child: null, port: 0, spares: 0, pipes: 0, sockets: new Set() };
  const fail = (msg) => { if (grid === g) { g.state = 'failed'; g.error = msg; } };
  try {
    if (!RPC_BIN) throw new Error('llama.cpp’s rpc-server wasn’t found on this device. Start the worker with --llama-dir <folder>.');
    if (typeof WebSocket !== 'function') throw new Error('Lending memory needs Node 22 or newer on this device.');
    g.port = await freePort();
    const a = ['-H', '127.0.0.1', '-p', String(g.port), '-c']; // -c: keep received weights on disk, so the next load is quick
    if (want.cpu) a.push('-d', 'CPU'); // the hub's own GPU is used directly by llama-server
    g.child = spawn(RPC_BIN, a, { windowsHide: true, cwd: path.dirname(RPC_BIN), stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const keep = (d) => { tail = (tail + d).slice(-1500); };
    g.child.stdout.on('data', keep); g.child.stderr.on('data', keep);
    g.child.on('error', (e) => fail(`Couldn’t start rpc-server: ${e.message}`));
    g.child.on('exit', (code) => { if (g.state !== 'stopped') fail(`rpc-server stopped (exit ${code}). ${tail.trim().split(/\r?\n/).pop() || ''}`); });
    if (!(await waitPort(g.port, 30_000, () => g.state !== 'starting'))) return fail(g.error || 'rpc-server didn’t start listening.');
    g.state = 'ready';
    console.log(`Lending memory to the hub's grid model (session ${g.id.slice(0, 8)}).`);
    for (let i = 0; i < GRID_SPARES; i++) openPipe(g);
  } catch (e) { fail(e.message); }
}

/** One WebSocket to the hub, waiting until the hub's llama-server connects; then it carries that connection to rpc-server. */
function openPipe(g) {
  if (grid !== g || g.state !== 'ready') return;
  const url = `${HUBS[hubIndex].replace(/^http/, 'ws')}/ws/grid?session=${encodeURIComponent(g.id)}`;
  let ws;
  try { ws = new WebSocket(url, { headers: { Authorization: `Bearer ${TOKEN}` } }); } catch { return void setTimeout(() => openPipe(g), 3000); }
  ws.binaryType = 'arraybuffer';
  g.sockets.add(ws); g.spares++;
  let sock = null, inUse = false, closed = false;
  ws.onmessage = (e) => {
    if (inUse) return void sock.write(Buffer.from(e.data));
    if (e.data !== 'open') return;
    inUse = true; g.spares--; g.pipes++;
    openPipe(g); // keep a spare ready for the next connection
    sock = net.connect(g.port, '127.0.0.1');
    sock.setNoDelay(true);
    sock.on('data', (d) => {
      ws.send(d);
      if (ws.bufferedAmount > 8 << 20) { // the network is slower than rpc-server: wait instead of buffering without limit
        sock.pause();
        const t = setInterval(() => { if (ws.bufferedAmount < 1 << 20 || ws.readyState !== 1) { clearInterval(t); sock.resume(); } }, 20);
      }
    });
    sock.on('close', () => ws.close()); sock.on('error', () => ws.close());
  };
  ws.onerror = () => {};
  ws.onclose = () => {
    if (closed) return;
    closed = true;
    g.sockets.delete(ws);
    if (inUse) { g.pipes--; sock?.destroy(); } else { g.spares--; setTimeout(() => openPipe(g), 2000); } // hub restarted or refused: try again
  };
}

function syncGrid(want) {
  if (!SHARE_GRID) return;
  if (want?.id && want.id !== grid.id) startGrid(want);
  else if (!want?.id && grid.id) { console.log('Grid model stopped; memory released.'); stopGrid(); }
}

async function call(path, body, timeoutMs = 10_000) {
  let lastErr;
  for (let i = 0; i < HUBS.length; i++) {
    const hub = HUBS[(hubIndex + i) % HUBS.length];
    try {
      const t0 = performance.now();
      const res = await fetch(hub + path, {
        method: 'POST', signal: AbortSignal.timeout(timeoutMs),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(body),
      });
      if (res.status === 409) { lastErr = new Error(`${hub} is on standby`); continue; } // not the active hub
      if (res.status === 401) { console.error('This worker’s token was rejected. Create a new worker in Tethernet.'); process.exit(3); }
      if (!res.ok) { lastErr = new Error(`${hub}: ${res.status}`); continue; }
      if (HUBS[(hubIndex + i) % HUBS.length] !== HUBS[hubIndex]) console.log(`Now using hub ${hub}`);
      hubIndex = (hubIndex + i) % HUBS.length;
      lastRtt = Math.round(performance.now() - t0);
      return res.json();
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('No hub reachable');
}

function killTree(child) {
  try {
    if (WIN) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else process.kill(-child.pid, 'SIGKILL');
  } catch { try { child.kill('SIGKILL'); } catch {} }
}

/** A shard of a split task: write its slice of the data to a file and expose where it sits in the whole. */
function prepareShard(job) {
  const s = job.shard;
  if (!s) return { command: job.command, env: {}, dir: null };
  let dir = null, inputPath = '';
  if (job.input != null) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tether-shard-'));
    inputPath = path.join(dir, 'input.txt');
    fs.writeFileSync(inputPath, job.input);
  }
  const vals = { index: s.index, count: s.count, start: s.start ?? '', end: s.end ?? '', items: s.items, input: inputPath };
  let command = job.command;
  for (const [k, v] of Object.entries(vals)) command = command.split(`{${k}}`).join(String(v));
  const env = {
    TETHER_SHARD_INDEX: String(s.index), TETHER_SHARD_COUNT: String(s.count), TETHER_ITEMS: String(s.items),
    TETHER_START: String(s.start ?? ''), TETHER_END: String(s.end ?? ''), TETHER_INPUT: inputPath,
  };
  return { command, env, dir };
}

function run(job) {
  let shard;
  try { shard = prepareShard(job); } catch (e) { shard = { command: job.command, env: {}, dir: null, error: e.message }; }
  const [file, argv] = commandFor(job.shell, shard.command);
  const entry = { child: null, cancelled: false };
  running.set(job.id, entry);
  let buf = '';
  let timedOut = false;
  const flush = async () => {
    if (!buf) return;
    // Send in pieces the hub will accept; if it keeps failing, drop the oldest output rather than grow without bound.
    const text = buf.slice(0, 32_000); buf = buf.slice(text.length);
    try { await call('/api/worker/output', { id: job.id, text }); } catch { buf = (text + buf).slice(-500_000); }
  };
  const timer = setInterval(flush, OUTPUT_FLUSH_MS);
  let limit = null;

  const finish = async (exit) => {
    clearInterval(timer); clearTimeout(limit);
    for (let i = 0; i < 5; i++) {
      try { await flush(); await call('/api/worker/finish', { id: job.id, exit, status: timedOut ? 'timeout' : 'exited' }); break; }
      catch { await new Promise((r) => setTimeout(r, 2000)); }
    }
    running.delete(job.id);
    if (shard.dir) fs.rmSync(shard.dir, { recursive: true, force: true });
  };

  if (shard.error) buf += `Couldn’t prepare this share's data: ${shard.error}\n`;
  let child;
  try { child = spawn(file, argv, { windowsHide: true, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...shard.env } }); }
  catch (e) { buf += `Couldn’t start: ${e.message}\n`; return void finish(127); }
  entry.child = child;
  limit = setTimeout(() => { timedOut = true; killTree(child); }, job.timeout_s * 1000);
  const take = (d) => { buf += d.toString('utf8'); };
  child.stdout.on('data', take); child.stderr.on('data', take);
  child.on('error', (e) => { buf += `\n${e.message}\n`; });
  child.on('close', (code) => finish(code ?? 1));
}

async function loop() {
  console.log(`Tethernet worker "${NAME}" (${INFO.platform}; shells: ${SHELLS.join(', ')}) → ${HUBS.join(', ')}`);
  let warned = false;
  let profile = null; // measured, waiting to be sent with the next poll
  let benching = false;
  let lastBench = 0;
  let lastAiKey = '', lastAiAt = 0;
  if (SHARE_AI) { console.log('Sharing local AI engines with the hub (enabled on this device).'); aiLoop(); }
  if (SHARE_GRID) console.log(RPC_BIN ? `Can lend memory for grid models (llama.cpp: ${RPC_BIN}).` : 'Grid sharing is on, but llama.cpp’s rpc-server wasn’t found: give --llama-dir <folder>.');
  readFans().catch(() => {});
  setInterval(() => readFans().catch(() => {}), 8000);
  const startBench = () => {
    if (benching) return;
    benching = true;
    benchmark().then((p) => { profile = p; lastBench = Date.now(); }).catch((e) => console.error('benchmark failed:', e.message)).finally(() => { benching = false; });
  };
  for (;;) {
    if (PARENT) { try { process.kill(PARENT, 0); } catch { quit(); } }
    try {
      const sending = profile;
      // The engines list is only sent when it changes (or every minute), not on every 2 s poll.
      const aiKey = JSON.stringify(aiEngines);
      const sendAi = SHARE_AI && (aiKey !== lastAiKey || Date.now() - lastAiAt > 60_000);
      const health = collectHealth();
      let models; // the (slow) model scan is sent when it changes, or every five minutes
      if (Date.now() - modelsAt > 300_000) { models = scanModels(); modelsAt = Date.now(); const k = JSON.stringify(models ?? null); if (k === modelsKey) models = undefined; else modelsKey = k; }
      const info = { ...INFO, ...(health ? { health } : {}), ...(models !== undefined ? { models } : {}), fans, ...(SHARE_AI ? { aiSharing: true } : {}), ...(sendAi ? { ai: { engines: aiEngines } } : {}), ...(SHARE_GRID ? { grid: gridInfo() } : {}) };
      const r = await call('/api/worker/poll', { info, running: [...running.keys()], want: running.size < SLOTS, profile: sending });
      if (sendAi) { lastAiKey = aiKey; lastAiAt = Date.now(); }
      syncGrid(r.grid);
      if (sending && profile === sending) profile = null;
      // Measure when asked, on first connect, and every 30 minutes while idle (a busy device would score itself low).
      if ((r.benchmark || Date.now() - lastBench > 30 * 60_000) && !running.size) startBench();
      warned = false;
      for (const id of r.cancel || []) { const e = running.get(id); if (e) { e.cancelled = true; killTree(e.child); } }
      if (r.job) { run(r.job); continue; } // there may be more waiting
    } catch (e) {
      if (!warned) console.error(`Hub unreachable (${e.message}); retrying…`);
      warned = true;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

function quit() { for (const e of running.values()) killTree(e.child); stopGrid(); process.exit(0); }
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
loop();
