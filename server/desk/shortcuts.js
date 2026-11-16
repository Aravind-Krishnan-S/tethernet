// Shortcuts (Shortcuts.cs): the panel only ever sends a shortcut id; what runs is what the signed-in user saved.
// A shortcut starts a program, address or file; presses keys or types text through the desk helper; runs a macro;
// or is a built-in (lock, monitor off, mute). Toggles remember or read their on / off state.
import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import * as native from './native/index.js';
import * as apps from '../apps.js';
import * as push from './push.js';
import { sleep, truthy } from './util.js';

const remembered = new Map(); // toggle id -> on, when no state key says otherwise

const home = (s) => (s === '~' || s.startsWith('~/') ? os.homedir() + s.slice(1) : s.replaceAll(' ~/', ' ' + os.homedir() + '/'));

function run(file, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 15_000, ...opts }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || '').trim().split('\n')[0] || (err.code === 'ENOENT' ? `${file} is not installed` : err.message)));
      else resolve(String(stdout));
    });
  });
}

// Start-Process does what Explorer's Run box does (programs, shell:AppsFolder ids, URLs, ms-settings:, files).
// The values travel in environment variables, so nothing in them is ever parsed as PowerShell.
const START_PS = `$ErrorActionPreference='Stop'; $p=@{ FilePath=$env:DESK_CMD }; if ($env:DESK_ARGS) { $p.ArgumentList=$env:DESK_ARGS }
if ($env:DESK_CWD) { $p.WorkingDirectory=$env:DESK_CWD }
try { Start-Process @p } catch { if ($env:DESK_CMD -in 'wt','wt.exe') { Start-Process powershell.exe } else { throw $_.Exception.Message } }`;

/** Splits "a 'b c' d" into words for programs started without a shell (Linux / macOS). */
const words = (s) => (s.match(/"[^"]*"|'[^']*'|\S+/g) || []).map((w) => w.replace(/^(["'])(.*)\1$/, '$2'));

async function start(sc) {
  const cmd = home(sc.cmd), args = sc.args ? home(sc.args) : '', cwd = sc.cwd ? home(sc.cwd) : '';
  if (process.platform === 'win32') {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', START_PS], { env: { ...process.env, DESK_CMD: cmd, DESK_ARGS: args, DESK_CWD: cwd } });
    return;
  }
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const isUri = /^[a-z][a-z0-9+.-]*:/i.test(cmd) && !cmd.startsWith('/');
  const child = isUri ? spawn(opener, [cmd], { detached: true, stdio: 'ignore' }) : spawn(cmd, words(args), { detached: true, stdio: 'ignore', cwd: cwd || undefined });
  await new Promise((resolve, reject) => { child.once('error', reject); child.once('spawn', resolve); });
  child.unref();
}

const MONITOR_OFF_PS = `Add-Type -Namespace Desk -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);'
[void][Desk.Win]::PostMessage([System.IntPtr]0xFFFF, 0x0112, [System.IntPtr]0xF170, [System.IntPtr]2)`;

async function builtin(cmd) {
  const win = process.platform === 'win32', mac = process.platform === 'darwin';
  switch (cmd) {
    case 'builtin:lock':
      if (win) return apps.lockWorkstation();
      if (mac) return void await run('pmset', ['displaysleepnow']);
      try { await run('loginctl', ['lock-session']); } catch { await run('xdg-screensaver', ['lock']); }
      return;
    case 'builtin:monitor-off':
      if (win) return void await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', MONITOR_OFF_PS]);
      if (mac) return void await run('pmset', ['displaysleepnow']);
      return void await run('xset', ['dpms', 'force', 'off']);
    case 'builtin:mute':
      return void await native.call('audio.set', { op: 'toggle' });
    default:
      return false;
  }
}

/** Runs one shortcut definition. Returns an error message or null (Shortcuts.Execute). */
export async function execute(sc, cfg, depth = 0) {
  try {
    switch (sc.cmd) {
      case 'builtin:keys': await native.call('keys.send', { combo: sc.args || '' }); break;
      case 'builtin:text': await native.call('keys.type', { text: sc.args || '' }); break;
      case 'builtin:macro':
        if (depth > 3) throw new Error('macros call each other too deeply');
        for (const step of sc.steps || []) {
          const i = step.indexOf(':');
          const [kind, value] = i > 0 ? [step.slice(0, i).trim().toLowerCase(), step.slice(i + 1).trim()] : ['keys', step.trim()];
          if (kind === 'keys') await native.call('keys.send', { combo: value });
          else if (kind === 'text') await native.call('keys.type', { text: value });
          else if (kind === 'wait') await sleep(Math.min(10_000, Math.max(0, parseInt(value, 10) || 0)));
          else if (kind === 'shortcut') {
            const other = cfg?.shortcuts.find((s) => s.id === value);
            if (!other) throw new Error(`no such shortcut: ${value}`);
            const err = await execute(other, cfg, depth + 1);
            if (err) throw new Error(err);
          } else throw new Error(`unknown macro step "${step}" (use keys:, text:, wait: or shortcut:)`);
          await sleep(40);
        }
        break;
      default:
        if ((await builtin(sc.cmd)) === false) await start(sc);
    }
    return null;
  } catch (e) {
    return e.message || String(e);
  }
}

/** On / off state of a toggle (Shortcuts.State); audio is the last audio snapshot or null. */
export function state(sc, audio) {
  if (sc.cmd === 'builtin:mute' && !sc.stateKey) return audio ? !!audio.muted : null;
  if (sc.stateKey) {
    const item = push.getValue(sc.stateKey);
    return item ? truthy(item.data) : false;
  }
  return remembered.get(sc.id) === true;
}

/** The toggles' states for /state (Shortcuts.States); null when there are none. */
export function states(cfg, audio) {
  let map = null;
  for (const sc of cfg.shortcuts) {
    if (!sc.toggle && sc.cmd !== 'builtin:mute') continue;
    const on = state(sc, audio);
    if (on !== null) (map ??= {})[sc.id] = on;
  }
  return map;
}

/** Runs a saved shortcut by id (Shortcuts.Run). Returns an error message or null. */
export async function runById(cfg, id, audio = null) {
  const sc = cfg.shortcuts.find((s) => s.id === id);
  if (!sc) return `no such shortcut: ${id}`;
  if (!sc.toggle) return execute(sc, cfg);
  if (sc.cmd === 'builtin:mute' && !audio) audio = await native.call('audio.snapshot', {}, 1500).catch(() => null);
  const on = state(sc, audio) ?? false;
  const target = on && sc.offCmd ? { label: sc.label, cmd: sc.offCmd, args: sc.offArgs, cwd: sc.cwd } : sc;
  const err = await execute(target, cfg);
  if (!err && !sc.stateKey && sc.cmd !== 'builtin:mute') remembered.set(sc.id, !on);
  return err;
}
