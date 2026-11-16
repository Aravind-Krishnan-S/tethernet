// Changing power settings on the laptop running the hub: Windows power mode and power plan (no admin needed), and the
// ASUS fan profile through the optional fan helper (admin, opt-in; see scripts/install-fan-helper.ps1 -AllowFanMode).
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const PS = path.join(ROOT, 'server', 'ps', 'power-set.ps1');

export const MODES = {
  efficiency: { guid: '961cc777-2547-4f9d-8174-7d86181b8a7a', name: 'Best power efficiency' },
  balanced: { guid: '00000000-0000-0000-0000-000000000000', name: 'Balanced' },
  performance: { guid: 'ded574b5-45a0-4f42-8737-46345c09c238', name: 'Best performance' },
};

// Values the ASUS firmware takes for its performance mode (the same ones G-Helper sends).
export const FAN_MODES = { balanced: 'Performance', turbo: 'Turbo', silent: 'Silent', manual: 'Manual' };

const HELPER_DIR = process.env.TETHER_FAN_DIR || path.join(process.env.ProgramData || 'C:\\ProgramData', 'Tether'); // TETHER_FAN_DIR: tests only
const ALLOW_FILE = path.join(HELPER_DIR, 'bin', 'allow-fan-mode');
const REQUEST_DIR = path.join(HELPER_DIR, 'requests');

function run(file, args, timeout = 15_000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout }, (err, stdout, stderr) => {
      if (err) return reject(httpError(500, String(stderr || err.message).trim().slice(0, 300) || 'Command failed'));
      resolve(String(stdout));
    });
  });
}

const onWindows = () => { if (process.platform !== 'win32') throw httpError(400, 'Power controls are only available on Windows for now.'); };

export async function setMode(key) {
  onWindows();
  const m = MODES[key];
  if (!m) throw httpError(400, 'Unknown power mode.');
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS, '-Mode', m.guid]);
  let r = {};
  try { r = JSON.parse(out.trim().split('\n').pop()); } catch { /* reported below */ }
  if (r.rc !== 0) throw httpError(500, 'Windows didn’t accept that power mode. Try it in Settings › System › Power & battery.');
  return { mode: m.name };
}

export async function plans() {
  if (process.platform !== 'win32') return [];
  const out = await run('powercfg.exe', ['/list']);
  return [...out.matchAll(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s+\(([^)]*)\)(\s*\*)?/gi)]
    .map((m) => ({ guid: m[1].toLowerCase(), name: m[2].trim(), active: !!m[3] }));
}

export async function setPlan(guid) {
  onWindows();
  const g = String(guid || '').toLowerCase();
  const plan = (await plans()).find((p) => p.guid === g);
  if (!plan) throw httpError(400, 'That power plan doesn’t exist on this computer.');
  await run('powercfg.exe', ['/setactive', plan.guid]);
  return { plan: plan.name };
}

// ---- turning fan profile control on or off ----
// One Windows administrator prompt switches it on. The startup task and the marker then stay (also after a restart or
// an update of Tethernet) until it is switched off here, which is one more prompt. The prompt is opened by PowerShell's
// Start-Process -Verb RunAs, and the result is read back from the installer (scripts/install-fan-helper.ps1).
const INSTALLER = path.join(ROOT, 'scripts', 'install-fan-helper.ps1');
const RESULT_FILE = path.join(HELPER_DIR, 'last-install.txt');
const ASK_MS = 150_000;  // Windows' own prompt gives up after about two minutes
const WORK_MS = 90_000;  // the installer itself takes about ten seconds
let request = null;      // { action: 'allow' | 'revoke', state, message, at, launchedAt }

const installerArgs = (action) => `-ExecutionPolicy Bypass -File "${INSTALLER}"${action === 'allow' ? ' -AllowFanMode' : action === 'remove' ? ' -Remove' : ''}`;
/** The same thing as a command to paste into an administrator PowerShell, if the prompt doesn't show. */
export const installerCommand = (action) => `powershell ${installerArgs(action)}`;
const LAUNCH = 'try { Start-Process -FilePath powershell.exe -Verb RunAs -ErrorAction Stop -ArgumentList $env:TETHERNET_ELEVATE_ARGS } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }';

function readResult() {
  try { return JSON.parse(fs.readFileSync(RESULT_FILE, 'utf8').replace(/^﻿/, '')); } catch { return null; }
}

/** What the UI shows about the latest request: asking -> working -> done, or cancelled / failed with the reason. */
function requestView() {
  if (!request) return null;
  const r = { action: request.action, state: request.state, message: request.message, at: request.at };
  if (r.state === 'asking' && Date.now() - request.at > ASK_MS) { r.state = 'failed'; r.message = 'Nobody answered the Windows prompt in time. Try again.'; }
  if (r.state === 'working') {
    const res = readResult();
    if (res && res.at >= request.at) { r.state = res.ok ? 'done' : 'failed'; r.message = res.message || null; }
    else if (Date.now() - request.launchedAt > WORK_MS) { r.state = 'failed'; r.message = 'Windows started the installer but it didn’t finish. You can run the command below yourself.'; }
  }
  return r;
}

/**
 * Opens the Windows administrator prompt for the installer. action: 'allow' (turn fan profile control on) or 'revoke'
 * (turn it off; fan speeds keep showing). Returns at once; the outcome shows up in fanStatus().request.
 * The launcher must NOT be spawned "detached": PowerShell never starts that way from the Tethernet app's window-less hub,
 * which is why the prompt used to never appear.
 */
export function elevateFan(action) {
  onWindows();
  if (!['allow', 'revoke'].includes(action)) throw httpError(400, 'Unknown action.');
  const now = requestView();
  if (now && ['asking', 'working'].includes(now.state)) throw httpError(409, 'Windows is already waiting for your answer. Look for the permission prompt, or the flashing shield in the taskbar.');
  if (!fs.existsSync(INSTALLER)) throw httpError(500, 'The fan helper installer is missing from this copy of Tethernet.');
  const req = (request = { action, state: 'asking', message: null, at: Date.now(), launchedAt: 0 });
  // TETHER_TEST_ELEVATE replaces the launcher in tests only, so they never open a real Windows prompt.
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', process.env.TETHER_TEST_ELEVATE || LAUNCH], {
    windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, TETHERNET_ELEVATE_ARGS: `-NoProfile ${installerArgs(action)}` },
  });
  let err = '';
  child.stderr.on('data', (d) => { err = (err + d).slice(-400); });
  child.on('error', (e) => { if (request === req) { req.state = 'failed'; req.message = `Couldn’t start PowerShell: ${e.message}`; } });
  child.on('close', (code) => {
    if (request !== req || req.state !== 'asking') return;
    if (code === 0) { req.state = 'working'; req.launchedAt = Date.now(); }
    else if (/cancel|declin/i.test(err)) { req.state = 'cancelled'; req.message = 'The Windows permission prompt was declined.'; }
    else { req.state = 'failed'; req.message = err.trim() || `Windows didn’t start the installer (exit ${code}).`; }
  });
  return requestView();
}

let lastTemps = null, lastTempsAt = 0;
/**
 * The laptop's own CPU and GPU temperature sensors, read by the ASUS helper (the same ones Armoury Crate and G-Helper show),
 * or null if the helper isn't installed or not running. Windows itself gives a normal program no CPU temperature.
 */
export function helperTemps() {
  if (process.platform !== 'win32') return null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(HELPER_DIR, 'fans.json'), 'utf8'));
    if (Date.now() - j.at > 30_000 || !j.temps) return null; // the helper isn't running
    const n = (v) => (Number.isFinite(v) && v > 0 && v < 125 ? v : null);
    lastTemps = { cpu: n(j.temps.cpu), gpu: n(j.temps.gpu), source: 'ASUS helper' };
    lastTempsAt = Date.now();
    return lastTemps;
  } catch {
    // the helper may be writing the file this very moment: keep the last reading for a few seconds rather than flicker
    return lastTemps && Date.now() - lastTempsAt < 10_000 ? lastTemps : null;
  }
}

const FIRMWARE_KEYS = { 0: 'balanced', 1: 'turbo', 2: 'silent' }; // the three modes every ASUS firmware has (as G-Helper uses them)

/** Fan control works only when an administrator installed the helper with -AllowFanMode. */
export function fanStatus() {
  if (process.platform !== 'win32') return { available: false, allowed: false };
  const installed = fs.existsSync(path.join(HELPER_DIR, 'bin', 'fan-helper.ps1'));
  const allowed = installed && fs.existsSync(ALLOW_FILE);
  let fresh = null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(HELPER_DIR, 'fans.json'), 'utf8'));
    if (Date.now() - j.at < 60_000) fresh = j; // otherwise the helper isn't running
  } catch { /* not installed yet */ }
  const manualValue = Number.isInteger(fresh?.manualValue) ? fresh.manualValue : null; // learned from the laptop itself, see fan-helper.ps1
  // The live profile as the laptop reports it, so a press of the fan key shows up here too. An older helper doesn't
  // report it, so fall back to the last profile it was asked for.
  let current = null;
  if (Number.isInteger(fresh?.perfNow)) {
    current = { key: FIRMWARE_KEYS[fresh.perfNow] ?? (manualValue != null && fresh.perfNow === manualValue ? 'manual' : null), value: fresh.perfNow, at: fresh.at };
  } else if (fresh?.perfMode?.key && fresh.perfMode.key !== 'learn-manual') current = { key: fresh.perfMode.key, at: fresh.perfMode.at };
  // What the helper last did for a request (a profile, learning Manual, or a refusal), while it is still news.
  const last = fresh?.perfMode && Date.now() - fresh.perfMode.at < 60_000 ? fresh.perfMode : null;
  return {
    available: true, installed, allowed, current, lastRequest: last, modes: FAN_MODES, manual: { learned: manualValue != null, value: manualValue },
    request: requestView(), commands: { allow: installerCommand('allow'), revoke: installerCommand('revoke') },
  };
}

/** Hands one word to the helper (which runs as SYSTEM and accepts only its few known words), then waits for its answer. */
async function askHelper(word) {
  const st = fanStatus();
  if (!st.allowed) throw httpError(409, 'Fan control isn’t turned on. An administrator needs to allow it first (see the fan profile setting).');
  const file = path.join(REQUEST_DIR, 'fan-mode.txt');
  const asked = Date.now();
  fs.writeFileSync(file, word);
  // The helper removes the request first and reports the result in fans.json a moment later, so wait for a report
  // made after this request rather than reading the file the instant the request disappears.
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const r = fanStatus().lastRequest;
    if (r && r.at >= asked) {
      if (r.error) throw httpError(500, r.error);
      return r;
    }
  }
  try { fs.unlinkSync(file); } catch { /* fine */ }
  // The helper keeps a short log of what went wrong: show its last line so the reason isn't a mystery.
  let why = '';
  try {
    const last = fs.readFileSync(path.join(HELPER_DIR, 'helper.log'), 'utf8').trim().split(/\r?\n/).pop();
    if (last) why = ` Its last note: ${last.slice(0, 160)}`;
  } catch { /* no log yet: an older helper */ }
  throw httpError(504, 'The fan helper didn’t respond. Is it running? (Task Scheduler › Tether Fan Helper). Turning fan control off and on again restarts it.' + why);
}

export async function setFan(key) {
  onWindows();
  if (!FAN_MODES[key]) throw httpError(400, 'Unknown fan profile.');
  if (key === 'manual' && fanStatus().manual?.learned === false) {
    throw httpError(409, 'Manual isn’t set up yet. Press your laptop’s fan key until Manual is selected, then choose Learn Manual.');
  }
  const r = await askHelper(key);
  if (r.key !== key) throw httpError(500, 'The laptop didn’t accept that fan profile.');
  return { fanMode: FAN_MODES[key] };
}

/**
 * Remembers the mode the laptop reports right now as "Manual", the one the ASUS fan key selects after Turbo and which
 * uses the manual profile set up in Armoury Crate. Its number isn't documented and differs between models, so it is read
 * from the laptop (after the fan key was pressed until Manual was selected) instead of being guessed.
 */
export async function learnManual() {
  onWindows();
  const r = await askHelper('learn-manual');
  if (r.key !== 'learn-manual') throw httpError(500, 'The laptop didn’t report a Manual mode.');
  return { value: r.value };
}
