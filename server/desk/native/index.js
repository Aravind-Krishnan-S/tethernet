// The desk panel's native helper (see docs/DESK.md). On Windows one long-lived Windows PowerShell child compiles
// helper.cs in-process (Add-Type, cached as a DLL keyed by the source's hash) and answers JSON lines on stdio:
// {id, method, args} → {id, result} | {id, error}. It starts on the first call, restarts with a backoff when it
// crashes, and exits by itself when the hub does (its stdin closes). Linux and macOS use portable.js (shell tools).
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as portable from './portable.js';

const IS_WIN = process.platform === 'win32';
const CS = fileURLToPath(new URL('./helper.cs', import.meta.url));

/** False off Windows without the shell tools, or when the Windows helper keeps failing to start. Live binding. */
export let available = IS_WIN ? fs.existsSync(CS) : portable.available;

const REFS = ['System.Web.Extensions', 'System.Windows.Forms', 'System.Drawing', 'System.Management', 'PresentationCore', 'WindowsBase', 'System.Xaml', 'UIAutomationClient', 'UIAutomationTypes'];
// Compiled once per source version; later starts only load the DLL (about a second instead of several).
const BOOT = `
$ErrorActionPreference = 'Stop'
$src = $env:TETHER_DESK_CS; $dll = $env:TETHER_DESK_DLL
try {
  if (-not (Test-Path -LiteralPath $dll)) {
    $tmp = $dll + '.' + $PID + '.tmp.dll'
    Add-Type -TypeDefinition ([IO.File]::ReadAllText($src)) -ReferencedAssemblies @(${REFS.map((r) => `'${r}'`).join(',')}) -OutputAssembly $tmp -OutputType Library
    Move-Item -LiteralPath $tmp -Destination $dll -Force
  }
  if (-not ('TetherDesk.Helper' -as [type])) { [void][Reflection.Assembly]::LoadFrom($dll) }
} catch { [Console]::Error.WriteLine('desk helper: ' + $_.Exception.Message); exit 3 }
try { [void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime] } catch { }
[TetherDesk.Helper]::Run()
`;

let child = null;
let readyPromise = null;
let nextId = 1;
const pending = new Map();
let failures = 0;          // consecutive starts that never became ready
let crashes = 0;           // consecutive exits, for the restart backoff
let retryAt = 0;
let stderrTail = '';

function dllPath() {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(CS)).digest('hex').slice(0, 16);
  return path.join(os.tmpdir(), `tether-desk-helper-${hash}.dll`);
}

function powershell() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const exe = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(exe) ? exe : 'powershell.exe';
}

function failAll(message) {
  for (const [, p] of pending) { clearTimeout(p.timer); p.reject(new Error(message)); }
  pending.clear();
}

function start() {
  if (readyPromise) return readyPromise;
  if (Date.now() < retryAt) return Promise.reject(new Error('The desk helper is restarting; try again in a moment.'));
  readyPromise = new Promise((resolve, reject) => {
    let ready = false;
    const p = spawn(powershell(), ['-NoProfile', '-NonInteractive', '-MTA', '-EncodedCommand', Buffer.from(BOOT, 'utf16le').toString('base64')], {
      env: { ...process.env, TETHER_DESK_CS: CS, TETHER_DESK_DLL: dllPath() },
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    });
    child = p;
    stderrTail = '';
    // the hub's event loop must not wait for the helper: it ends with the hub (stdin closes)
    p.unref(); p.stdin.unref?.(); p.stdout.unref?.(); p.stderr.unref?.();
    // A first start compiles the C#; later ones only load the cached DLL.
    const bootTimer = setTimeout(() => { if (!ready) { try { p.kill(); } catch { /* gone */ } } }, 90_000);
    bootTimer.unref();
    let buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith('{')) continue;
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg.ready && !ready) { ready = true; failures = 0; clearTimeout(bootTimer); resolve(); continue; }
        const w = pending.get(msg.id);
        if (!w) continue;
        pending.delete(msg.id); clearTimeout(w.timer);
        if (msg.error != null) w.reject(new Error(msg.error)); else w.resolve(msg.result ?? null);
      }
    });
    p.stderr.setEncoding('utf8');
    p.stderr.on('data', (d) => { stderrTail = (stderrTail + d).slice(-2000); });
    p.stdin.on('error', () => { /* the helper died; 'exit' handles it */ });
    const gone = (why) => {
      if (child !== p) return;
      child = null; readyPromise = null;
      clearTimeout(bootTimer);
      failAll(`The desk helper stopped (${why}).`);
      if (!ready) {
        failures++;
        // a helper that cannot even start (no PowerShell, compile error, policy) is reported as unavailable
        if (failures >= 3) { available = false; console.error('desk helper unavailable:', stderrTail.trim() || why); }
        reject(new Error(stderrTail.trim().split('\n').pop() || `The desk helper could not start (${why}).`));
      }
      crashes++;
      retryAt = Date.now() + Math.min(30_000, 500 * 2 ** Math.min(crashes, 6));
    };
    p.on('error', (e) => gone(e.message));
    p.on('exit', (code) => gone(`exit ${code}`));
  });
  readyPromise.catch(() => {});
  return readyPromise;
}

const withTimeout = (promise, ms, message) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(message)), ms);
  promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

/** Starts the Windows helper (if needed) and waits up to timeoutMs for it; true when it answers. */
export async function ready(timeoutMs = 60_000) {
  if (!IS_WIN) return available;
  if (!available) return false;
  try { await withTimeout(start(), timeoutMs, 'The desk helper is still starting.'); return true; } catch { return false; }
}

/** Runs one helper method. Throws Error(message) when it fails, times out or is unavailable here. */
export async function call(method, args = {}, timeoutMs = 4000) {
  if (!IS_WIN) return portable.call(method, args, timeoutMs);
  if (!available) throw new Error(`${method}: the desk helper isn't available on this computer.`);
  const began = Date.now();
  await withTimeout(start(), timeoutMs, `${method}: the desk helper is still starting.`);
  const p = child;
  if (!p) throw new Error(`${method}: the desk helper stopped.`);
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const left = Math.max(250, timeoutMs - (Date.now() - began));
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method}: the desk helper did not answer in time.`)); }, left);
    pending.set(id, { resolve: (v) => { crashes = 0; resolve(v); }, reject, timer });
    try { p.stdin.write(JSON.stringify({ id, method, args }) + '\n'); } catch (e) { pending.delete(id); clearTimeout(timer); reject(e); }
  });
}

/** Ends the helper (the hub's stop()). */
export function stop() {
  if (!IS_WIN) return portable.stop();
  const p = child;
  child = null; readyPromise = null;
  failAll('The desk helper was stopped.');
  if (p) { try { p.stdin.end(); } catch { /* gone */ } setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, 1500).unref(); }
}

process.on('exit', () => { if (child) { try { child.kill(); } catch { /* gone */ } } });
