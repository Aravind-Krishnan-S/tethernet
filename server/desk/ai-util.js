// Shared helpers for the desk panel's AI modules (quotas, sessions, GitHub, approvals): optional config/push
// imports, tool lookup, bounded process runs, file tails. Nothing here talks to the network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

// config.js / push.js / db.js are written by other parts of the desk; load them lazily so this module works without them
let cfgMod = null, pushMod = null, dbMod = null;
try { cfgMod = await import('./config.js'); } catch { /* not there yet */ }
try { pushMod = await import('./push.js'); } catch { /* not there yet */ }
try { dbMod = await import('../db.js'); } catch { /* standalone use */ }

/** The desk config, or {} when config.js is missing or throws. */
export function cfg() { try { return cfgMod?.get?.() || {}; } catch { return {}; } }
/** Emits a panel event (state.events); a no-op without push.js. */
export function emit(kind, data) { try { pushMod?.emitEvent?.(kind, data); } catch { /* the panel just won't see it */ } }
export function saved(key, fallback = null) { try { return dbMod?.getSetting?.(key, fallback) ?? fallback; } catch { return fallback; } }
export function save(key, value) { try { dbMod?.setSetting?.(key, value); } catch { /* cache only */ } }

/** The user's home, read each time so a test can point HOME/USERPROFILE somewhere else. */
export const home = () => os.homedir();
export const isWin = process.platform === 'win32';

/** Finds an executable on PATH (plus the usual Unix dirs), like ToolProcess.Find. */
export function findTool(name) {
  const exts = isWin ? ['.exe', ''] : [''];
  const dirs = (process.env.PATH || '').split(path.delimiter).map((d) => d.trim().replace(/^"|"$/g, '')).filter(Boolean);
  if (!isWin) dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin');
  for (const d of dirs) for (const e of exts) {
    const p = path.join(d, name + e);
    try { if (fs.statSync(p).isFile()) return p; } catch { /* next */ }
  }
  return null;
}

/** Runs a program with a deadline (the tree is killed on timeout). Resolves { code, out, err }; rejects when it can't start. */
export function run(file, args, { timeout = 15000, env, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { timeout, windowsHide: true, maxBuffer: 8 << 20, env: env ? { ...process.env, ...env } : process.env, cwd: cwd || os.tmpdir() },
      (err, out, errOut) => {
        if (err && (err.code === 'ENOENT' || err.code === 'EACCES')) return reject(err);
        if (err && err.killed) return reject(new Error(`${path.basename(file)} timed out`));
        resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(out || ''), err: String(errOut || '') });
      });
    child.stdin?.end();
  });
}

/** The last `bytes` bytes of a file as text (the first line may be partial), tolerant of a writer appending. */
export function tailText(file, bytes = 1 << 20) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}

/** Every file under `root` whose name matches `re`, with its stat (missing root = nothing). */
export function walk(root, re, out = []) {
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(root, e.name);
    if (e.isDirectory()) walk(p, re, out);
    else if (re.test(e.name)) { try { out.push({ path: p, name: e.name, stat: fs.statSync(p) }); } catch { /* vanished */ } }
  }
  return out;
}

export const str = (o, k) => (o && typeof o === 'object' && typeof o[k] === 'string' ? o[k] : null);
export const num = (o, k) => (o && typeof o === 'object' && typeof o[k] === 'number' && Number.isFinite(o[k]) ? o[k] : null);
export const obj = (o, k) => (o && typeof o === 'object' && o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) ? o[k] : null);
/** ISO-8601 (no zone = UTC) to unix ms, or null. */
export function isoMs(s) {
  if (typeof s !== 'string' || !s) return null;
  const t = Date.parse(/(Z|[+-]\d\d:?\d\d)$/i.test(s) || !/T/.test(s) ? s : s + 'Z');
  return Number.isFinite(t) ? t : null;
}
export const sevOf = (pct) => (pct >= 95 ? 'critical' : pct >= 80 ? 'warning' : 'normal');
