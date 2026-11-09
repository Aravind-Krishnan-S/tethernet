import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, PS_DIR } from './config.js';
import { getSetting, setSetting } from './db.js';

export const ICON_DIR = path.join(DATA_DIR, 'icons');
fs.mkdirSync(ICON_DIR, { recursive: true });

let cache = null;
let loading = null;

function runPs(file, args = [], timeout = 120_000) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(PS_DIR, file), ...args],
      { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

function runPsCommand(command, timeout = 15_000) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout },
      (err, stdout) => (err ? reject(err) : resolve(stdout.trim())));
  });
}

export async function listApps({ refresh = false } = {}) {
  if (cache && !refresh) return cache;
  loading ??= runPs('apps.ps1', ['-IconDir', ICON_DIR])
    .then((out) => {
      const apps = JSON.parse(out.trim() || '[]');
      apps.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
      cache = { apps, loadedAt: Date.now() };
      return cache;
    })
    .finally(() => { loading = null; });
  return loading;
}

export function favorites() {
  return getSetting('favorites', []);
}

export function setFavorite(id, on) {
  const favs = new Set(favorites());
  on ? favs.add(id) : favs.delete(id);
  setSetting('favorites', [...favs]);
  return [...favs];
}

export async function launch(id) {
  const { apps } = await listApps();
  const app = apps.find((a) => a.id === id);
  if (!app) throw Object.assign(new Error('That app is no longer installed. Refresh the list and try again.'), { status: 404 });
  // shell:AppsFolder launches desktop and Store apps the same way the Start menu does.
  spawn('explorer.exe', [`shell:AppsFolder\\${app.appId}`], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  return app;
}

export async function closeProcess(pid, force) {
  pid = Number(pid);
  if (!Number.isInteger(pid) || pid <= 4) throw Object.assign(new Error('Invalid process id.'), { status: 400 });
  if (pid === process.pid) throw Object.assign(new Error('That’s Tethernet itself — ending it would cut off remote access.'), { status: 400 });
  if (force) {
    await runPsCommand(`Stop-Process -Id ${pid} -Force -ErrorAction Stop`);
    return { closed: true };
  }
  // Ask the window to close, like clicking X, so the app can save or prompt.
  const res = await runPsCommand(`$p = Get-Process -Id ${pid} -ErrorAction Stop; if ($p.CloseMainWindow()) { if ($p.WaitForExit(4000)) { 'closed' } else { 'pending' } } else { 'nowindow' }`);
  return { closed: res === 'closed', state: res };
}

export function lockWorkstation() {
  spawn('rundll32.exe', ['user32.dll,LockWorkStation'], { detached: true, stdio: 'ignore' }).unref();
}
