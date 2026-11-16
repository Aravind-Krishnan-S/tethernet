// Docker (or Podman) containers for the Docker widget, as PhoneBox's DockerMonitor.cs: `ps -a` every few seconds and
// `stats` every 15 seconds, only while a panel is asking. Start / stop / restart only when a Docker widget has
// "Allow start / stop" on, and only for a container the last listing showed.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audit } from '../../security.js';
import { controlAllowed, httpError } from './util.js';

const WIN = process.platform === 'win32';
let snap = { available: false, error: null, containers: [], updated: 0 };
let stats = new Map();
let statsAt = 0;
let lastAsked = 0;
let active = null;
let clis = null;
let refreshing = null;
let timer = null;

function findClis() {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  if (WIN) dirs.push('C:\\Program Files\\Docker\\Docker\\resources\\bin');
  else dirs.push('/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/Applications/Docker.app/Contents/Resources/bin');
  const found = [];
  for (const name of ['docker', 'podman']) {
    for (const d of dirs) {
      const f = path.join(d.trim(), name + (WIN ? '.exe' : ''));
      try { if (fs.statSync(f).isFile()) { found.push(f); break; } } catch { /* not here */ }
    }
  }
  return found;
}

const isPodman = (cli) => path.basename(cli, path.extname(cli)).toLowerCase() === 'podman';
const fmt = (cli) => (isPodman(cli) ? 'json' : '{{json .}}');

function run(cli, args, timeoutMs = 20_000) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    if (!WIN) {
      // GUI-started hubs often lack Homebrew in PATH, which podman / docker helpers need
      const parts = (env.PATH || '/usr/bin:/bin').split(':');
      for (const d of ['/opt/homebrew/bin', '/usr/local/bin']) if (!parts.includes(d)) parts.push(d);
      env.PATH = parts.join(':');
    }
    execFile(cli, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env, cwd: os.homedir() }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(stdout || ''), err: String(stderr || (err && !stdout ? err.message : '') || '') });
    });
  });
}

function* jsonItems(raw) {
  const t = String(raw || '').trim();
  if (!t) return;
  if (t.startsWith('[')) {
    try { const a = JSON.parse(t); if (Array.isArray(a)) { for (const x of a) if (x && typeof x === 'object') yield x; return; } } catch { /* lines */ }
  }
  for (const line of t.split('\n')) {
    const l = line.trim();
    if (!l.startsWith('{')) continue;
    try { const o = JSON.parse(l); if (o && typeof o === 'object') yield o; } catch { /* skip */ }
  }
}
const str = (o, k) => (typeof o?.[k] === 'string' ? o[k] : null);
const num = (o, k) => (typeof o?.[k] === 'number' ? o[k] : null);
const firstLine = (s) => String(s || '').split('\n').map((l) => l.trim()).find(Boolean) || null;

function fmtBytes(b) {
  if (b >= 1e9) return `${+(b / 1e9).toFixed(2)}GB`;
  if (b >= 1e6) return `${+(b / 1e6).toFixed(1)}MB`;
  if (b >= 1e3) return `${Math.round(b / 1e3)}kB`;
  return `${Math.round(b)}B`;
}

export function parseStats(raw) {
  const map = new Map();
  for (const j of jsonItems(raw)) {
    const id = str(j, 'ID') || str(j, 'id') || str(j, 'ContainerID') || str(j, 'Container') || '';
    if (!id) continue;
    let cpu = 0;
    const cs = str(j, 'CPUPerc') || str(j, 'cpu_percent') || str(j, 'avg_cpu');
    if (cs != null) cpu = parseFloat(cs.replace('%', '').trim()) || 0;
    else cpu = num(j, 'CPU') ?? num(j, 'AvgCPU') ?? 0;
    let mem = '';
    const ms = str(j, 'MemUsage') || str(j, 'mem_usage');
    if (ms != null) { const part = ms.split('/')[0].trim(); mem = part === '--' || part === '0B' ? '' : part; }
    else if (num(j, 'MemUsage') > 0) mem = fmtBytes(num(j, 'MemUsage'));
    map.set(id.slice(0, 12), { cpu, mem });
  }
  return map;
}

function project(j) {
  const labels = j.Labels;
  if (typeof labels === 'string') {
    const p = labels.split(',').find((l) => l.startsWith('com.docker.compose.project=') || l.startsWith('io.podman.compose.project='))?.split('=')[1];
    if (p) return p;
  } else if (labels && typeof labels === 'object') {
    const p = labels['com.docker.compose.project'] || labels['io.podman.compose.project'];
    if (p) return p;
  }
  return str(j, 'PodName') || null;
}

export function parseContainers(raw, st = new Map()) {
  const list = [];
  for (const j of jsonItems(raw)) {
    if (j.IsInfra === true) continue;
    const id = str(j, 'ID') || str(j, 'Id') || str(j, 'id') || '';
    if (!id) continue;
    const short = id.slice(0, 12);
    const names = Array.isArray(j.Names) ? j.Names.find((n) => typeof n === 'string' && n) : str(j, 'Names');
    const name = (names || str(j, 'Name') || short).replace(/^\//, '');
    let image = str(j, 'Image') || '';
    if (image.startsWith('docker.io/library/')) image = image.slice(18); else if (image.startsWith('docker.io/')) image = image.slice(10);
    const state = (str(j, 'State') || '').toLowerCase();
    let status = str(j, 'Status') || '';
    if (!status) {
      const started = num(j, 'StartedAt');
      if (state === 'running' && started > 0) {
        const s = Math.max(0, Math.floor(Date.now() / 1000) - started);
        status = s >= 86400 ? `Up ${Math.floor(s / 86400)} days` : s >= 3600 ? `Up ${Math.floor(s / 3600)} hours` : s >= 60 ? `Up ${Math.floor(s / 60)} minutes` : `Up ${s} seconds`;
      } else status = str(j, 'CreatedAt') || state;
    }
    const hs = str(j, 'HealthStatus') || str(j, 'Health') || str(j, 'Healthcheck');
    const s = st.get(short);
    list.push({ id: short, name, image, state, status, health: hs && hs.toLowerCase() !== 'none' ? hs : null, cpu: s ? s.cpu : null, mem: s ? s.mem : null, project: project(j) });
  }
  return list.sort((a, b) => (a.state === 'running' ? 0 : 1) - (b.state === 'running' ? 0 : 1) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

async function refreshCore() {
  clis ??= findClis();
  if (!clis.length) { snap = { available: false, error: 'Docker is not installed (no docker or podman command found)', containers: [], updated: Date.now() }; return; }
  let cli = active || clis[0];
  let r = await run(cli, ['ps', '-a', '--format', fmt(cli)]);
  if (r.code !== 0) {
    for (const alt of clis.filter((c) => c !== cli)) {
      const ar = await run(alt, ['ps', '-a', '--format', fmt(alt)]);
      if (ar.code === 0) { cli = active = alt; r = ar; break; }
    }
  } else active = cli;
  if (r.code !== 0) { snap = { available: true, error: firstLine(r.err) || 'docker ps failed', containers: snap.containers, updated: Date.now() }; return; }
  snap = { available: true, error: null, containers: parseContainers(r.out, stats), updated: Date.now() };
  if (Date.now() - statsAt > 15_000) {
    // stamped before the call so a slow stats does not make every later poll wait for it again
    statsAt = Date.now();
    const s = await run(cli, ['stats', '--no-stream', '--format', fmt(cli)]);
    if (s.code === 0) { stats = parseStats(s.out); snap = { available: true, error: null, containers: parseContainers(r.out, stats), updated: Date.now() }; }
  }
}

function refresh() {
  refreshing ??= refreshCore().catch((e) => { snap = { ...snap, error: e.message }; }).finally(() => { refreshing = null; });
  return refreshing;
}

/** Polls every 4 s while a panel asked within 30 s. */
function keepPolling() {
  lastAsked = Date.now();
  if (timer) return;
  timer = setInterval(() => {
    if (Date.now() - lastAsked > 30_000) { clearInterval(timer); timer = null; return; }
    refresh();
  }, 4000);
  timer.unref();
}

export const controlEnabled = () => controlAllowed((t) => t === 'docker');

export async function snapshot() {
  keepPolling();
  if (!snap.updated) await Promise.race([refresh(), new Promise((r) => setTimeout(r, 2000))]);
  return snap;
}

/** An error message, or null on success. */
export async function act(id, action, ctx) {
  if (!controlEnabled()) return "starting and stopping containers is turned off in the widget's settings";
  if (!['start', 'stop', 'restart'].includes(action)) return 'unknown action';
  if (!snap.containers.some((c) => c.id === id)) return 'unknown container';
  const cli = active || (clis ??= findClis())[0];
  if (!cli) return 'no docker or podman command found';
  const r = await run(cli, [action, id]);
  audit(ctx?.client || 'session', `desk.docker.${action}`, `${id} ${r.code === 0 ? 'ok' : 'failed'}`, ctx?.ip);
  statsAt = 0;
  // wait for an in-flight poll, then refresh, so the panel sees the new state right after
  try { await refreshing; await refresh(); } catch { /* shown on the next poll */ }
  return r.code === 0 ? null : firstLine(r.err) || `docker ${action} failed`;
}

export const routes = [
  ['GET', /^\/docker$/, async () => ({ snapshot: await snapshot(), control: controlEnabled() })],
  ['POST', /^\/docker\/([A-Za-z0-9_.-]{1,128})\/([a-z]+)$/, async (req, res, m, url, ctx) => {
    const error = await act(m[1], m[2], ctx);
    if (error) throw httpError(400, error);
    return { ok: true };
  }],
];

export function stop() { if (timer) { clearInterval(timer); timer = null; } }
