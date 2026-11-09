import pty from '@lydell/node-pty';
import crypto from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const SCROLLBACK = 200_000; // characters replayed when a phone reconnects
const ORPHAN_MS = 30 * 60_000; // keep a shell alive this long with nobody attached

const sessions = new Map();

function findShell() {
  const pwsh = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe');
  if (fs.existsSync(pwsh)) return { file: pwsh, name: 'PowerShell 7' };
  return { file: 'powershell.exe', name: 'Windows PowerShell' };
}

const SHELLS = {
  powershell: () => findShell(),
  cmd: () => ({ file: 'cmd.exe', name: 'Command Prompt' }),
};

export function list() {
  return [...sessions.values()].map((s) => ({
    id: s.id, name: s.name, shell: s.shell, created: s.created, attached: s.sockets.size, exited: s.exited,
  }));
}

export function create(kind = 'powershell', cols = 80, rows = 24) {
  const shell = (SHELLS[kind] || SHELLS.powershell)();
  const id = crypto.randomBytes(6).toString('hex');
  const p = pty.spawn(shell.file, [], {
    name: 'xterm-256color', cols, rows, cwd: os.homedir(), env: process.env, useConpty: true,
  });
  const n = [...sessions.values()].filter((s) => s.shell === shell.name).length + 1;
  const s = { id, pty: p, shell: shell.name, name: n > 1 ? `${shell.name} ${n}` : shell.name, created: Date.now(), buffer: '', sockets: new Set(), exited: false, orphanTimer: null };
  p.onData((d) => {
    s.buffer = (s.buffer + d).slice(-SCROLLBACK);
    for (const ws of s.sockets) ws.send(d);
  });
  p.onExit(({ exitCode }) => {
    s.exited = true;
    const msg = `\r\n\x1b[2m[Process exited with code ${exitCode}]\x1b[0m\r\n`;
    for (const ws of s.sockets) { ws.send(msg); ws.close(1000, 'exited'); }
    sessions.delete(id);
  });
  sessions.set(id, s);
  armOrphanTimer(s);
  return { id, name: s.name, shell: s.shell };
}

function armOrphanTimer(s) {
  clearTimeout(s.orphanTimer);
  if (s.sockets.size === 0) s.orphanTimer = setTimeout(() => kill(s.id), ORPHAN_MS);
}

export function kill(id) {
  const s = sessions.get(id);
  if (!s) return false;
  try { s.pty.kill(); } catch {}
  sessions.delete(id);
  return true;
}

/** Protocol: client sends "i<data>" for keystrokes and "r<cols>,<rows>" to resize; server sends raw output. */
export function attach(id, ws) {
  const s = sessions.get(id);
  if (!s) { ws.close(4404, 'This terminal has ended. Open a new one.'); return; }
  s.sockets.add(ws);
  clearTimeout(s.orphanTimer);
  if (s.buffer) {
    // A trimmed buffer can start mid escape sequence; replay from the first full line.
    const cut = s.buffer.length >= SCROLLBACK ? s.buffer.indexOf('\n') + 1 : 0;
    ws.send(s.buffer.slice(cut));
  }
  ws.on('message', (raw) => {
    const msg = raw.toString();
    if (msg[0] === 'i') s.pty.write(msg.slice(1));
    else if (msg[0] === 'r') {
      const [c, r] = msg.slice(1).split(',').map(Number);
      if (c > 1 && r > 1 && c < 1000 && r < 500) s.pty.resize(c, r);
    }
  });
  ws.on('close', () => { s.sockets.delete(ws); armOrphanTimer(s); });
}

export function killAll() {
  for (const id of sessions.keys()) kill(id);
}
