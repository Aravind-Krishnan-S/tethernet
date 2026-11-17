// Model library: inventory of models per device, downloads and deletes. Owner: the "models" worker (see docs/HUB-AI.md).
//
// SECURITY MODEL (read before changing anything):
//  * Deletes never use a path from the browser. The browser names a model; the hub finds it in ITS OWN fresh scan, then
//    requires: lstat says regular file (not a link), the real path is inside a known model folder (real paths compared),
//    and the name ends in .gguf. Ollama models are deleted only through Ollama's own API, only if Ollama lists them.
//  * Downloads: https only, huggingface hosts only (exact names / anchored patterns, no credentials in URLs, no custom
//    ports), the URL is built here from validated pieces, redirects are followed by hand and every hop is re-checked,
//    the body is counted (a server that lies about Content-Length is cut off), size capped, free space checked, written
//    to <name>.part with O_NOFOLLOW and renamed only after the size matches and the file starts with the GGUF magic.
//
// TEST HOOK: setTestOverrides({ base, hosts, freeBytes, dir, maxBytes, minFree, ollama }) lets tests point downloads and
// the search proxy at a local http server. `hosts` is a list of exact "host:port" strings that are allowed instead of the
// real Hugging Face names (and only then is plain http accepted). setTestOverrides(null) restores the real settings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { DATA_DIR } from './config.js';
import { getSetting, setSetting } from './db.js';
import { audit } from './security.js';
import * as auth from './auth.js';
import * as hub from './hub.js';
import { scanFull, modelRoots, setOllamaBase, getOllamaBase, ollamaNames, refreshOllamaNow } from '../worker/scan-models.js';

const GB = 2 ** 30;
const HF = 'https://huggingface.co';
const DEFAULTS = { base: HF, hosts: null, freeBytes: null, dir: null, maxBytes: 80 * GB, minFree: 2 * GB, ollama: null };
let T = { ...DEFAULTS };
/** Tests only. See the note at the top of this file. */
export function setTestOverrides(o) {
  T = { ...DEFAULTS, ...(o || {}) };
  setOllamaBase(T.ollama || 'http://127.0.0.1:11434');
  localCache = null;
}

const err = (status, message) => Object.assign(new Error(message), { status });
const ipOf = (req) => { try { return auth.clientIp(req); } catch { return null; } };

// ---------- validation ----------

const REPO_RE = /^[\w.-]{1,96}\/[\w.-]{1,96}$/;
const FILE_RE = /^(?:[\w.-]{1,96}\/)?[\w.-]{1,160}\.gguf$/i;
const dotsOnly = (s) => /^\.+$/.test(s);
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

export function validRepo(repo) {
  return typeof repo === 'string' && REPO_RE.test(repo) && !repo.split('/').some(dotsOnly);
}
export function validFile(file) {
  if (typeof file !== 'string' || !FILE_RE.test(file)) return false;
  const parts = file.split('/');
  if (parts.some(dotsOnly)) return false;
  return !RESERVED.test(parts[parts.length - 1]);
}

const HOST_RES = [
  /^huggingface\.co$/, /^cdn-lfs[\w-]*\.huggingface\.co$/, /^cdn-lfs[\w-]*\.hf\.co$/,
  /^(?:[a-z0-9-]+\.)+xethub\.hf\.co$/, /^cas-bridge\.xethub\.hf\.co$/,
];
/** May a download (or a redirect) go to this URL? */
export function urlAllowed(u) {
  if (!(u instanceof URL)) { try { u = new URL(u); } catch { return false; } }
  if (u.username || u.password) return false;
  if (T.hosts) return (u.protocol === 'https:' || u.protocol === 'http:') && T.hosts.includes(u.host);
  return u.protocol === 'https:' && !u.port && HOST_RES.some((re) => re.test(u.hostname));
}

// ---------- the hub's models folder ----------

/** `<data dir>/models`. grid.js should include it: see extraModelDirs(). */
export const modelsDir = () => T.dir || path.join(DATA_DIR, 'models');
/** Folders the hub knows beyond the usual ones. server/grid.js `modelFiles()` can spread this into its `dirs` list. */
export const extraModelDirs = () => [modelsDir()];

function freeBytesAt(dir) {
  if (T.freeBytes) return T.freeBytes(dir);
  let d = path.resolve(dir);
  for (let i = 0; i < 32; i++) {
    try { const s = fs.statfsSync(d); return s.bavail * s.bsize; } catch { const up = path.dirname(d); if (up === d) break; d = up; }
  }
  return null; // unknown
}

// ---------- inventory ----------

const KINDS = ['gguf', 'ollama'];
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const str = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, n);

/** A worker is semi-trusted: keep only known fields, sane types, no path separators in folder names. */
export function cleanItems(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const it of list) {
    if (out.length >= 500) break;
    if (!it || typeof it !== 'object' || !KINDS.includes(it.kind)) continue;
    const name = str(it.name, 200).trim();
    if (!name) continue;
    const q = str(it.quant, 20);
    out.push({
      kind: it.kind, name, sizeBytes: num(it.sizeBytes) ?? 0, modifiedAt: num(it.modifiedAt),
      dir: str(it.dir, 120).split(/[\\/]/).pop() || '', quant: /^[\w-]+$/.test(q) ? q : null,
      paramsB: num(it.paramsB) !== null && it.paramsB < 5000 ? it.paramsB : null,
    });
  }
  return out;
}

let inv = null; // { [workerId]: { at, items, dirs } }
const loadInv = () => { if (!inv) { const s = getSetting('models.inventory', {}); inv = s && typeof s === 'object' && !Array.isArray(s) ? s : {}; } return inv; };

/** Called on every worker poll with what the worker reported as info.models (undefined = unchanged, null = nothing found). */
export function recordInventory(worker, models) {
  try {
    if (models === undefined || !worker || !worker.id) return;
    const all = loadInv();
    const items = models && typeof models === 'object' ? cleanItems(models.items) : [];
    const dirs = models && Array.isArray(models.dirs) ? models.dirs.slice(0, 30).map((d) => str(d, 120).split(/[\\/]/).pop()).filter(Boolean) : [];
    const prev = all[worker.id];
    if (prev && JSON.stringify([prev.items, prev.dirs]) === JSON.stringify([items, dirs])) { prev.at = Date.now(); return; }
    all[worker.id] = { at: Date.now(), items, dirs };
    setSetting('models.inventory', all);
  } catch { /* an inventory problem must never break a worker poll */ }
}

// The hub PC reads its own folders directly (cached briefly; the scan is bounded to ~1.2 s).
let localCache = null;
function hubScan(force = false) {
  if (!force && localCache && Date.now() - localCache.at < 20_000) return localCache.r;
  let extra = [];
  try { extra = (getSetting('grid.modelDirs', []) || []).filter((d) => typeof d === 'string' && d); } catch { /* none */ }
  const r = scanFull({ extraDirs: [...extraModelDirs(), ...extra] });
  localCache = { at: Date.now(), r };
  return r;
}

let gridMod = null;
async function gridFiles() {
  try { gridMod ||= await import('./grid.js'); return gridMod.modelFiles() || []; } catch { return []; }
}

async function localItems() {
  const r = hubScan();
  const items = r.items.map(({ kind, name, sizeBytes, modifiedAt, dir, quant, paramsB, id }) => ({ kind, name, sizeBytes, modifiedAt, dir, quant, paramsB, id, deletable: true }));
  // Also what the grid already knows about (folders the user added there) that the scan did not see.
  const have = new Set(r.items.map((i) => i._path).filter(Boolean));
  const names = new Set(r.items.filter((i) => i.kind === 'ollama').map((i) => i.name));
  for (const g of await gridFiles()) {
    try {
      if (String(g.id).startsWith('ollama:')) { if (!names.has(g.name)) items.push({ kind: 'ollama', name: String(g.name), sizeBytes: g.size || 0, modifiedAt: null, dir: 'Ollama', quant: null, paramsB: null, deletable: false }); continue; }
      if (have.has(g.file)) continue;
      items.push({ kind: 'gguf', name: path.basename(g.file), sizeBytes: g.size || 0, modifiedAt: null, dir: path.basename(path.dirname(g.file)), quant: null, paramsB: null, deletable: false });
    } catch { /* skip */ }
  }
  return { items: items.slice(0, 500), dirs: r.dirs, at: localCache.at };
}

async function listDevices() {
  const rows = hub.workers();
  const out = [];
  const stored = loadInv();
  let sawLocal = false;
  for (const w of rows) {
    if (w.local) {
      sawLocal = true;
      const l = await localItems();
      out.push({ id: w.id, name: w.name, local: true, online: !!w.online, items: l.items, dirs: l.dirs, updatedAt: l.at });
    } else {
      const s = stored[w.id];
      out.push({ id: w.id, name: w.name, local: false, online: !!w.online, items: s ? s.items : [], dirs: s ? s.dirs : [], updatedAt: s ? s.at : null });
    }
  }
  if (!sawLocal) { const l = await localItems(); out.unshift({ id: 'hub', name: os.hostname(), local: true, online: true, items: l.items, dirs: l.dirs, updatedAt: l.at }); }
  return out;
}

// ---------- Hugging Face lookups ----------

async function getJson(url, limit = 2_000_000) {
  let res;
  try { res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json', 'User-Agent': 'Tethernet' } }); }
  catch { throw err(502, 'Couldn’t reach Hugging Face. Check this PC’s internet connection and try again.'); }
  if (res.status === 404) throw err(404, 'Hugging Face doesn’t have that.');
  if (!res.ok) throw err(502, `Hugging Face answered with an error (${res.status}). Try again in a minute.`);
  const reader = res.body.getReader(); const chunks = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > limit) { reader.cancel().catch(() => {}); throw err(502, 'Hugging Face sent too much data.'); } chunks.push(value); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw err(502, 'Hugging Face sent something unreadable.'); }
}

async function search(q) {
  q = str(q, 100).trim();
  if (!q) throw err(400, 'Type a model name to search for.');
  const u = `${T.base}/api/models?${new URLSearchParams({ search: q, filter: 'gguf', sort: 'downloads', limit: '20' })}`;
  const j = await getJson(u);
  const results = (Array.isArray(j) ? j : []).slice(0, 20).map((m) => ({ id: String(m.id || m.modelId || ''), downloads: num(m.downloads) ?? 0, likes: num(m.likes) ?? 0, updatedAt: m.lastModified ? Date.parse(m.lastModified) || null : null })).filter((m) => validRepo(m.id));
  return { results };
}

async function repoFiles(repo) {
  if (!validRepo(repo)) throw err(400, 'That doesn’t look like a model name. Use the form owner/name.');
  const j = await getJson(`${T.base}/api/models/${repo}/tree/main?recursive=true`);
  const files = (Array.isArray(j) ? j : []).filter((e) => e && e.type === 'file' && validFile(String(e.path))).slice(0, 300)
    .map((e) => ({ file: String(e.path), size: num(e.lfs?.size) ?? num(e.size) ?? 0 })).sort((a, b) => a.file.localeCompare(b.file));
  return { repo, files };
}

// ---------- downloads ----------

const downloads = []; // newest first, last 20
let active = null;
const publicView = (d) => ({ id: d.id, repo: d.repo, file: d.file, name: d.name, bytes: d.bytes, total: d.total, speed: Math.round(d.speed), eta: d.eta, state: d.state, error: d.error, startedAt: d.startedAt });

function fail(d, message) { d.state = 'failed'; d.error = message; d.speed = 0; d.eta = null; }

function fetchOnce(u, headers, d) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method: 'GET', headers: { 'User-Agent': 'Tethernet', Accept: '*/*', 'Accept-Encoding': 'identity', ...headers } }, resolve);
    d.req = req;
    req.setTimeout(30_000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

/** GET with redirects followed by hand; every hop must pass urlAllowed. */
async function getFollowing(start, headers, d) {
  let u = start;
  for (let hop = 0; hop < 6; hop++) {
    if (!urlAllowed(u)) throw err(400, 'The download tried to go to a website that isn’t allowed, so it was stopped.');
    let res;
    try { res = await fetchOnce(u, headers, d); } catch (e) { if (d.cancelled) throw err(499, 'cancelled'); throw err(502, 'Couldn’t reach the download site. Check the internet connection and try again.'); }
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      try { u = new URL(res.headers.location, u); } catch { throw err(502, 'The download site sent a bad redirect.'); }
      continue;
    }
    return res;
  }
  throw err(502, 'The download was redirected too many times.');
}

function removeQuiet(p) { try { fs.rmSync(p, { force: true }); } catch { /* gone */ } }

function openPart(part, append) {
  const C = fs.constants;
  const flags = C.O_WRONLY | C.O_CREAT | (append ? C.O_APPEND : C.O_TRUNC) | (C.O_NOFOLLOW || 0);
  const fd = fs.openSync(part, flags, 0o600);
  try { if (!fs.fstatSync(fd).isFile()) throw err(400, 'The temporary file isn’t a normal file.'); } catch (e) { fs.closeSync(fd); throw e; }
  return fd;
}

/** Validates, starts, and resolves with the download once the server has accepted it (headers checked). */
function startDownload(repo, file) {
  if (!validRepo(repo)) throw err(400, 'That doesn’t look like a model name. Use the form owner/name.');
  if (!validFile(file)) throw err(400, 'Only .gguf model files can be downloaded.');
  if (active) throw err(409, 'A download is already running. Wait for it to finish or cancel it.');
  const dir = modelsDir();
  fs.mkdirSync(dir, { recursive: true });
  const base = path.basename(file); // a subfolder in the repo is flattened away
  const final = path.join(dir, base), part = `${final}.part`;
  if (fs.existsSync(final)) throw err(409, 'You already have a file with that name in the models folder.');
  const url = new URL(`${T.base}/${repo}/resolve/main/${file.split('/').map(encodeURIComponent).join('/')}`);
  if (!urlAllowed(url)) throw err(400, 'That download address isn’t allowed.');

  const d = { id: crypto.randomBytes(6).toString('hex'), repo, file, name: base, bytes: 0, total: 0, speed: 0, eta: null, state: 'running', error: null, startedAt: Date.now(), cancelled: false, req: null, part };
  downloads.unshift(d); downloads.length = Math.min(downloads.length, 20);
  active = d;
  return new Promise((resolveReady, rejectReady) => {
    let ready = false;
    const accept = () => { ready = true; resolveReady(d); };
    (async () => {
      let append = false;
      try {
        // A leftover .part must be an ordinary file; anything else is removed (a link is unlinked, never followed).
        let have = 0;
        let st = null;
        try { st = fs.lstatSync(part); } catch { /* none */ }
        if (st) { if (st.isFile()) have = st.size; else if (st.isSymbolicLink()) fs.unlinkSync(part); else throw err(409, 'A folder is in the way of the temporary file in the models folder. Remove it and try again.'); }
        let res = await getFollowing(url, have ? { Range: `bytes=${have}-` } : {}, d);
        let startAt = 0, total;
        const fresh = async () => { removeQuiet(part); have = 0; res = await getFollowing(url, {}, d); };
        if (res.statusCode === 416) { res.resume(); await fresh(); }
        if (res.statusCode === 206 && have) {
          const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(res.headers['content-range'] || ''));
          if (m && Number(m[1]) === have) { startAt = have; total = Number(m[3]); append = true; } else { res.resume(); await fresh(); }
        }
        if (res.statusCode === 206 && !append) throw err(502, 'The download site answered in an unexpected way.');
        if (res.statusCode !== 200 && res.statusCode !== 206) { res.resume(); throw err(res.statusCode === 404 ? 404 : 502, res.statusCode === 404 ? 'That file wasn’t found on Hugging Face.' : res.statusCode === 401 || res.statusCode === 403 ? 'That model needs a Hugging Face login, which Tethernet doesn’t use. Pick one that’s open to everyone.' : `The download site refused (${res.statusCode}).`); }
        if (!append) { startAt = 0; const cl = Number(res.headers['content-length']); if (!Number.isFinite(cl) || cl <= 0 || res.headers['content-encoding']) { res.resume(); throw err(502, 'The download site didn’t say how big the file is, so it was stopped to be safe.'); } total = cl; }
        if (!Number.isFinite(total) || total <= 0) { res.resume(); throw err(502, 'The download site sent a bad size.'); }
        if (total > T.maxBytes) { res.resume(); throw err(400, `That file is bigger than ${Math.round(T.maxBytes / GB)} GB, which is the limit.`); }
        const free = freeBytesAt(dir);
        const need = total - startAt + T.minFree;
        if (free !== null && free < need) { res.resume(); throw err(400, `Not enough disk space. This file needs ${(need / GB).toFixed(1)} GB free (file plus a 2 GB safety margin); this PC has ${(free / GB).toFixed(1)} GB.`); }
        d.total = total; d.bytes = startAt;
        const fd = openPart(part, append);
        accept();
        await pump(d, res, fd, total, startAt);
        if (d.cancelled || d.state !== 'running') return;
        // Finish: size must match exactly, and it must really be a GGUF file.
        const st2 = fs.lstatSync(part);
        if (!st2.isFile() || st2.size !== total) { fail(d, 'The download ended early. Start it again to continue where it stopped.'); return; }
        const head = Buffer.alloc(4); const f2 = fs.openSync(part, 'r'); try { fs.readSync(f2, head, 0, 4, 0); } finally { fs.closeSync(f2); }
        if (head.toString('latin1') !== 'GGUF') { removeQuiet(part); fail(d, 'That file isn’t a real model file (it doesn’t start with GGUF), so it was deleted.'); return; }
        if (fs.existsSync(final)) { fail(d, 'A file with that name appeared in the models folder while downloading. The new file was kept as .part.'); return; }
        fs.renameSync(part, final);
        d.state = 'done'; d.speed = 0; d.eta = 0; d.bytes = total; localCache = null;
      } catch (e) {
        if (!ready) { if (!d.cancelled) fail(d, e.status ? e.message : 'The download couldn’t start.'); rejectReady(e.status ? e : err(500, 'The download couldn’t start.')); }
        else if (!d.cancelled) fail(d, e.status ? e.message : 'The download stopped because of a problem on this PC.');
      } finally {
        if (active === d) active = null;
        d.req = null;
      }
    })();
  });
}

function pump(d, res, fd, total, startAt) {
  return new Promise((resolve) => {
    let got = startAt, last = Date.now(), lastBytes = startAt, done = false;
    const finish = (message) => { if (done) return; done = true; try { fs.closeSync(fd); } catch { /* closed */ } if (message && !d.cancelled) fail(d, message); resolve(); };
    res.on('data', (chunk) => {
      if (done) return;
      got += chunk.length;
      if (got > total || got > T.maxBytes) { res.destroy(); finish('The download site sent more data than it promised, so it was stopped.'); return; }
      try { fs.writeSync(fd, chunk); } catch { res.destroy(); finish('Couldn’t write to the disk. It may be full.'); return; }
      d.bytes = got;
      const now = Date.now();
      if (now - last >= 500) { const inst = ((got - lastBytes) / (now - last)) * 1000; d.speed = d.speed ? d.speed * 0.6 + inst * 0.4 : inst; last = now; lastBytes = got; d.eta = d.speed > 0 ? Math.round((total - got) / d.speed) : null; }
    });
    res.on('end', () => finish(got < total ? 'The download ended early. Start it again to continue where it stopped.' : null));
    res.on('error', () => finish(d.cancelled ? null : 'The connection dropped. Start the download again to continue where it stopped.'));
    res.on('aborted', () => finish(d.cancelled ? null : 'The connection dropped. Start the download again to continue where it stopped.'));
    res.on('close', () => finish(got < total ? (d.cancelled ? null : 'The connection dropped. Start the download again to continue where it stopped.') : null));
  });
}

function cancelDownload(id) {
  const d = downloads.find((x) => x.id === id);
  if (!d) throw err(404, 'That download isn’t in the list any more.');
  if (d.state === 'running') { d.cancelled = true; try { d.req?.destroy(); } catch { /* gone */ } }
  d.state = 'cancelled'; d.error = null; d.speed = 0; d.eta = null;
  if (active === d) active = null; // free the slot right away; the old writer finishes in the background
  // Give the writer a moment to let go of the file, then remove it (Windows can't delete an open file).
  const rm = (n) => { try { fs.rmSync(d.part, { force: true }); } catch { if (n > 0) setTimeout(() => rm(n - 1), 200); } };
  rm(10);
  return d;
}

// ---------- deletes (hub PC only) ----------

function deleteRoots() {
  let extra = [];
  try { extra = (getSetting('grid.modelDirs', []) || []).filter((d) => typeof d === 'string' && d); } catch { /* none */ }
  return modelRoots({ extra: [...extraModelDirs(), ...extra] });
}

const inside = (root, p) => { const rel = path.relative(root, p); return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel); };

/** Throws unless `file` is a regular (non-link) .gguf file whose real path is inside one of `roots`. Returns the real path. */
export function checkDeletable(file, roots) {
  let st;
  try { st = fs.lstatSync(file); } catch { throw err(404, 'That file isn’t there any more.'); }
  if (st.isSymbolicLink() || !st.isFile()) throw err(400, 'That isn’t a normal model file, so it won’t be deleted.');
  const real = fs.realpathSync(file);
  if (!/\.gguf$/i.test(real)) throw err(400, 'Only .gguf model files can be deleted here.');
  const ok = roots.some((r) => { try { return inside(fs.realpathSync(r), real); } catch { return false; } });
  if (!ok) throw err(400, 'That file isn’t inside a model folder, so it won’t be deleted.');
  return real;
}

async function deleteModel(b, ip) {
  if (b.confirm !== true) throw err(400, 'Confirm the delete first.');
  const kind = b.kind;
  if (kind === 'gguf') {
    const r = hubScan(true);
    const wantId = typeof b.id === 'string' ? b.id : null;
    const hits = r.items.filter((i) => i.kind === 'gguf' && i._path && (wantId ? i.id === wantId : i.name === b.name && i.dir === b.dir));
    if (!hits.length) throw err(404, 'That model wasn’t found on this PC.');
    if (hits.length > 1) throw err(409, 'More than one model has that name. Refresh the list and try again.');
    const real = checkDeletable(hits[0]._path, deleteRoots());
    fs.unlinkSync(real);
    localCache = null;
    audit('session', 'model deleted', hits[0].name, ip);
    return { ok: true };
  }
  if (kind === 'ollama') {
    const name = String(b.name || '');
    if (!/^[\w.\-:\/@]{1,200}$/.test(name)) throw err(400, 'That isn’t a valid model name.');
    await refreshOllamaNow();
    const known = new Set([...hubScan(true).items.filter((i) => i.kind === 'ollama').map((i) => i.name), ...ollamaNames()]);
    if (!known.has(name)) throw err(404, 'Ollama doesn’t list that model.');
    let res;
    try { res = await fetch(`${getOllamaBase()}/api/delete`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name }), signal: AbortSignal.timeout(10_000) }); }
    catch { throw err(502, 'Couldn’t reach Ollama. Is it running?'); }
    if (!res.ok) throw err(502, `Ollama wouldn’t delete it (${res.status}).`);
    localCache = null;
    audit('session', 'model deleted', name, ip);
    return { ok: true };
  }
  throw err(400, 'Unknown kind of model.');
}

// ---------- routes ----------

export const routes = {
  'GET /api/models': async () => {
    const dir = modelsDir();
    const free = freeBytesAt(dir);
    return { devices: await listDevices(), dir, downloads: downloads.map(publicView), free: { gb: free === null ? null : Math.round((free / GB) * 10) / 10 } };
  },
  'GET /api/models/search': async (req, res, body, url) => search(url.searchParams.get('q')),
  'GET /api/models/files': async (req, res, body, url) => repoFiles(url.searchParams.get('repo')),
  'POST /api/models/download': async (req, res, b) => {
    b = b || {};
    const d = await startDownload(b.repo, b.file);
    audit('session', 'model download started', `${b.repo}/${b.file}`, ipOf(req));
    return { id: d.id };
  },
  'GET /api/models/downloads': async () => ({ downloads: downloads.map(publicView) }),
  'POST /api/models/downloads/cancel': async (req, res, b) => { const d = cancelDownload(String((b || {}).id || '')); return publicView(d); },
  'POST /api/models/delete': async (req, res, b) => deleteModel(b || {}, ipOf(req)),
};
