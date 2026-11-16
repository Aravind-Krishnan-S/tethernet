// Command widgets (CommandRunner.cs): the panel asks for a widget by page and widget id and gets cached output.
// Only the command saved in that widget's options runs; nothing from the request is executed. A command runs at
// most once per its interval (5 s – 1 day), and only while something is looking at the widget.
import { spawn, execFile } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import * as config from './config.js';
import { clamp } from './util.js';

const MAX_OUTPUT = 4000;
const CAPTURE = 64 * 1024;
const TIMEOUT_MS = 20_000;
const results = new Map(); // key -> { output, at, ok, running, durationMs }
const running = new Set();

function killTree(child) {
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } }
}

function runCommand(command) {
  const t0 = performance.now();
  const done = (output, ok) => ({ output, at: Date.now(), ok, running: false, durationMs: performance.now() - t0 });
  return new Promise((resolve) => {
    let child;
    try {
      child = process.platform === 'win32'
        ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
          "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; " + command], { windowsHide: true, cwd: os.homedir() })
        : spawn('/bin/sh', ['-lc', command], { cwd: os.homedir(), detached: true }); // login shell: the user's PATH
    } catch (e) { return resolve(done(e.message, false)); }
    const out = [], err = [];
    let outLen = 0, errLen = 0;
    child.stdout.on('data', (d) => { if (outLen < CAPTURE) { out.push(d); outLen += d.length; } });
    child.stderr.on('data', (d) => { if (errLen < CAPTURE) { err.push(d); errLen += d.length; } });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, TIMEOUT_MS);
    child.on('error', (e) => { clearTimeout(timer); resolve(done(e.message, false)); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (timedOut) return resolve(done(`timed out after ${TIMEOUT_MS / 1000} s`, false));
      // A process the command left running in the background may hold the pipe open: wait a moment, not for it.
      let settled = false;
      const finish = () => {
        if (settled) return; settled = true;
        let output = Buffer.concat(out).toString('utf8').slice(0, CAPTURE).trimEnd();
        const e = Buffer.concat(err).toString('utf8').slice(0, CAPTURE).trim();
        if (output === '' && e !== '') output = e;
        if (output.length > MAX_OUTPUT) output = output.slice(0, MAX_OUTPUT) + '…';
        resolve(done(output, code === 0));
      };
      child.on('close', finish);
      setTimeout(finish, 1000).unref?.();
    });
  });
}

/** The cached result of a command widget, starting a run when it is stale; null when there is no such widget. */
export function get(pageId, widgetId, force = false) {
  const page = config.get().pages.find((p) => p.id === pageId);
  const w = page?.widgets.find((x) => x.id === widgetId && x.type === 'command');
  if (!w) return null;
  const o = w.options || {};
  // an empty Linux / macOS command means "the same one"
  const unix = process.platform !== 'win32' && typeof o.commandUnix === 'string' && o.commandUnix.trim() ? o.commandUnix : null;
  const command = unix ?? (typeof o.command === 'string' ? o.command : '');
  const interval = clamp(Number.isFinite(o.interval) ? Math.trunc(o.interval) : 30, 5, 86400);
  const key = `${pageId}/${widgetId}:${crypto.createHash('sha1').update(command).digest('hex')}`;
  const cached = results.get(key);
  const stale = !cached || Date.now() - cached.at >= interval * 1000;
  if ((stale || force) && command.trim() !== '' && !running.has(key)) {
    running.add(key);
    runCommand(command).then((r) => results.set(key, r)).finally(() => running.delete(key));
  }
  const isRunning = running.has(key);
  return cached ? { ...cached, running: isRunning } : { output: command.trim() === '' ? '(no command)' : '', at: 0, ok: true, running: isRunning, durationMs: 0 };
}
