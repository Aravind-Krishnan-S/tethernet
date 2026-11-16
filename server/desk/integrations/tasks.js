// Control Deck tasks and development servers, push-to-talk leases and power confirmations, as PhoneBox's
// ControlDeck.Tasks.cs and ControlDeck.Leases.cs. A task runs only an executable shortcut the signed-in user
// configured, only processes it started are stopped, output keeps the latest 64 KiB, and every run has a deadline
// (30 minutes for a task, 24 hours for a server).
import { spawn, execFile } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import { audit } from '../../security.js';
import { shortcuts } from './util.js';

const WIN = process.platform === 'win32';
const jobs = new Map();   // action id -> { state, output, proc, done, stop() }

/** Splits a shortcut's argument string the way a shell would for plain quoting ("a b" 'c'). */
export function splitArgs(s) {
  const out = []; let cur = ''; let q = null; let any = false;
  for (const ch of String(s || '')) {
    if (q) { if (ch === q) q = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; any = true; continue; }
    if (/\s/.test(ch)) { if (cur || any) { out.push(cur); cur = ''; any = false; } continue; }
    cur += ch;
  }
  if (cur || any) out.push(cur);
  return out;
}

const home = (s) => (s === '~' || s?.startsWith('~/') ? os.homedir() + s.slice(1) : s);

function killTree(p) {
  if (!p || p.exitCode != null) return;
  if (WIN) execFile('taskkill.exe', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else { try { process.kill(-p.pid, 'SIGTERM'); } catch { try { p.kill('SIGTERM'); } catch { /* gone */ } } }
}

export const state = (id) => jobs.get(id)?.state || 'Not started';
export const output = (id) => jobs.get(id)?.output || 'No task output';
export const running = (id) => !!jobs.get(id) && !jobs.get(id).done;

/** Starts (or with stop=true stops) the task bound to `action`. → { ok, error? } */
export function start(action, stop, ctx) {
  const current = jobs.get(action.id);
  if (stop) {
    if (!current || current.done) return { ok: false, error: 'This task is not running' };
    current.stop('Stopped');
    audit(ctx?.client || 'session', 'desk.task.stop', `${action.id}`, ctx?.ip);
    return { ok: true };
  }
  if (current && !current.done) return { ok: false, error: 'This task is already running' };
  const sc = shortcuts().find((s) => s.id === action.target);
  // an executable, not a builtin or an address (https:, shell:, ms-settings:…); "C:\…" is a path
  if (!sc || !sc.cmd || /^[a-z][a-z0-9+.-]+:/i.test(String(sc.cmd))) return { ok: false, error: 'Choose an executable shortcut for this task' };
  const job = { state: 'Starting', output: '', done: false, proc: null, stop: null };
  jobs.set(action.id, job);
  const limitMs = action.kind === 'server' ? 24 * 3600_000 : 30 * 60_000;
  let p;
  try {
    // Windows: the argument string goes to the program untouched, as ProcessStartInfo(cmd, args) does; batch files
    // (npm.cmd…) need cmd.exe, which Node no longer adds by itself
    const cwd = home(sc.cwd) || os.homedir();
    if (WIN && /\.(cmd|bat)$/i.test(sc.cmd)) {
      p = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${sc.cmd}" ${sc.args || ''}`], { cwd, windowsHide: true, windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } else if (WIN) {
      p = spawn(home(sc.cmd), sc.args ? [sc.args] : [], { cwd, windowsHide: true, windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } else {
      p = spawn(home(sc.cmd), splitArgs(sc.args), { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    }
  } catch { job.state = 'Failed to start'; job.done = true; return { ok: false, error: 'The configured task could not be started' }; }
  job.proc = p;
  let out = '';
  const add = (d) => { out += d.toString(); if (out.length > 65536) out = out.slice(-65536); job.output = out; };
  p.stdout.on('data', add); p.stderr.on('data', add);
  let ending = null;
  const deadline = setTimeout(() => job.stop('Timed out'), limitMs);
  deadline.unref();
  job.stop = (why) => { ending = why; killTree(p); };
  p.on('spawn', () => { if (!job.done) job.state = 'Running'; });
  p.on('error', () => { clearTimeout(deadline); job.state = 'Failed to start'; job.done = true; });
  p.on('close', (code) => {
    clearTimeout(deadline);
    if (job.done) return;
    job.done = true;
    job.state = ending || (code === 0 ? 'Completed' : `Failed (${code ?? 'signal'})`);
  });
  audit(ctx?.client || 'session', 'desk.task.start', `${action.id}`, ctx?.ip);
  return { ok: true };
}

export function stopIfRunning(id) { const j = jobs.get(id); if (j && !j.done) j.stop('Stopped'); }
export function stopAll() { for (const j of jobs.values()) if (!j.done) j.stop('Stopped'); }

// ---------------------------------------------------------------- push-to-talk leases
/**
 * PTT leases share one original mute state per microphone, renew within 3 s, last at most 60 s and restore the
 * original state on release, expiry or disconnect. read(device) → muted | null, write(device, muted) → bool.
 */
export function microphoneLeases(read, write, now = Date.now) {
  const leases = new Map();
  const original = new Map();
  const restore = async (device) => {
    if ([...leases.values()].some((l) => l.device === device)) return;
    if (original.has(device) && await write(device, original.get(device))) original.delete(device);
  };
  return {
    async begin(device) {
      await this.sweep();
      if (leases.size >= 32 || !device) return null;
      if (!original.has(device)) {
        const muted = await read(device);
        if (muted == null) return null;
        original.set(device, muted);
      }
      if (!await write(device, false)) { await restore(device); return null; }
      const id = crypto.randomUUID().replace(/-/g, '');
      leases.set(id, { device, started: now(), expires: now() + 3000 });
      return id;
    },
    async renew(id) {
      await this.sweep();
      const l = leases.get(id);
      if (!l || now() - l.started >= 60_000) return false;
      l.expires = Math.min(now() + 3000, l.started + 60_000);
      return true;
    },
    async end(id) {
      const l = leases.get(id);
      if (!l) return false;
      leases.delete(id);
      await restore(l.device);
      return true;
    },
    async sweep(all = false) {
      for (const [id, l] of leases) if (all || l.expires <= now()) leases.delete(id);
      for (const d of [...original.keys()]) await restore(d);
    },
    get active() { return leases.size > 0 || original.size > 0; },
  };
}

/** Single-use hold nonces for power actions: valid 1.5–6 s after arming, for the armed action only. */
export function powerConfirmations(now = Date.now) {
  const pending = new Map();
  return {
    arm(action) {
      for (const [id, p] of pending) if (now() - p.at > 6000) pending.delete(id);
      if (pending.size >= 64) throw new Error('Too many pending confirmations');
      const nonce = crypto.randomUUID().replace(/-/g, '');
      pending.set(nonce, { action, at: now() });
      return nonce;
    },
    consume(nonce, action) {
      const p = pending.get(nonce);
      if (!p || p.action !== action) return false;
      const age = now() - p.at;
      if (age < 1500 || age > 6000) return false;
      pending.delete(nonce);
      return true;
    },
  };
}
