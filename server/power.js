// Changing power settings on the laptop running the hub: Windows power mode and power plan (no admin needed), and the
// ASUS fan profile through the optional fan helper (admin, opt-in; see scripts/install-fan-helper.ps1 -AllowFanMode).
import { execFile } from 'node:child_process';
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
export const FAN_MODES = { balanced: 'Performance', turbo: 'Turbo', silent: 'Silent' };

const HELPER_DIR = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Tether');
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

/** Fan control works only when an administrator installed the helper with -AllowFanMode. */
export function fanStatus() {
  if (process.platform !== 'win32') return { available: false, allowed: false };
  const installed = fs.existsSync(path.join(HELPER_DIR, 'bin', 'fan-helper.ps1'));
  const allowed = installed && fs.existsSync(ALLOW_FILE);
  let current = null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(HELPER_DIR, 'fans.json'), 'utf8'));
    if (j.perfMode && Date.now() - j.at < 60_000) current = j.perfMode;
  } catch { /* helper not running */ }
  return { available: true, installed, allowed, current, modes: FAN_MODES };
}

/** Hands the request to the helper (which runs as SYSTEM and accepts only these three words), then waits for it. */
export async function setFan(key) {
  onWindows();
  if (!FAN_MODES[key]) throw httpError(400, 'Unknown fan profile.');
  const st = fanStatus();
  if (!st.allowed) throw httpError(409, 'Fan control isn’t turned on. An administrator needs to allow it first (see the fan profile setting).');
  const file = path.join(REQUEST_DIR, 'fan-mode.txt');
  const asked = Date.now();
  fs.writeFileSync(file, key);
  // The helper removes the request first and reports the result in fans.json a moment later, so wait for a report
  // made after this request rather than reading the file the instant the request disappears.
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const now = fanStatus().current;
    if (now && now.at >= asked) {
      if (now.key === key) return { fanMode: FAN_MODES[key] };
      throw httpError(500, now.error || 'The laptop didn’t accept that fan profile.');
    }
  }
  try { fs.unlinkSync(file); } catch { /* fine */ }
  throw httpError(504, 'The fan helper didn’t respond. Is it running? (Task Scheduler › Tether Fan Helper)');
}
