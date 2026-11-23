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

/**
 * Turns the display off (the computer keeps running; moving the mouse or pressing a key wakes it). Nothing is locked, closed or
 * changed. Windows: SC_MONITORPOWER = 2 broadcast to every window; macOS and Linux have their own one-liners.
 */
export function screenOff() {
  if (process.platform === 'win32') {
    return runPsCommand("Add-Type -Namespace Tn -Name W -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool PostMessage(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);'; [void][Tn.W]::PostMessage([System.IntPtr]0xFFFF, 0x0112, [System.IntPtr]0xF170, [System.IntPtr]2)");
  }
  const [cmd, args] = process.platform === 'darwin' ? ['pmset', ['displaysleepnow']] : ['xset', ['dpms', 'force', 'off']];
  return new Promise((resolve, reject) => { spawn(cmd, args, { stdio: 'ignore' }).once('error', reject).once('exit', () => resolve()); });
}

export function lockWorkstation() {
  spawn('rundll32.exe', ['user32.dll,LockWorkStation'], { detached: true, stdio: 'ignore' }).unref();
}

/**
 * Puts text on this computer's clipboard (the "Send clipboard" quick action: copy on the phone, paste on the laptop).
 * The text goes in over stdin, as UTF-8, so quotes and symbols survive. Returns the number of characters set.
 */
export function setClipboard(text) {
  const t = String(text ?? '');
  if (!t) throw Object.assign(new Error('There is nothing to send.'), { status: 400 });
  if (t.length > 50_000) throw Object.assign(new Error('That is too much text for the clipboard (50,000 characters at most). Send it as a file instead.'), { status: 413 });
  const [cmd, args] = process.platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false); Set-Clipboard -Value ([Console]::In.ReadToEnd())']]
    : process.platform === 'darwin' ? ['pbcopy', []] : [null, null];
  if (!cmd) throw Object.assign(new Error('Sending the clipboard isn’t supported on this computer yet.'), { status: 501 });
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { windowsHide: true, timeout: 15_000 }, (err) => (err ? reject(err) : resolve(t.length)));
    child.stdin.on('error', () => {}); // a failed start is reported by the callback above
    child.stdin.end(t, 'utf8');
  });
}
