import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ROOT, DATA_DIR, PORT } from './config.js';
import { db } from './db.js';
import { createWorker } from './hub.js';
import { llamaDir } from './grid.js';

const TOKEN_FILE = path.join(DATA_DIR, 'local-worker.token');
let child = null;
let stopped = false;
let launch = null;

/** The hub's own computer is also a worker, so jobs can run here with no setup. */
export function startLocalWorker() {
  let token = fs.existsSync(TOKEN_FILE) ? fs.readFileSync(TOKEN_FILE, 'utf8').trim() : null;
  const valid = token && db.prepare('SELECT 1 FROM workers WHERE local = 1 AND revoked = 0').get();
  // Named after the machine, never "this laptop": the same name is shown on every device that views the hub.
  const name = `${os.hostname()} (hub)`;
  if (!valid) {
    db.prepare('DELETE FROM workers WHERE local = 1').run();
    const w = createWorker(name, { local: true });
    token = w.token;
    fs.writeFileSync(TOKEN_FILE, token, { mode: 0o600 });
  } else {
    db.prepare('UPDATE workers SET name = ?, updated_at = ? WHERE local = 1 AND name != ?').run(name, Date.now(), name);
  }
  launch = () => {
    if (stopped) return;
    // The hub's own memory can join grid models too; it only does so when you start one from this hub.
    const grid = ['--share-grid', ...(llamaDir() ? ['--llama-dir', llamaDir()] : [])];
    const me = child = spawn(process.execPath, [path.join(ROOT, 'worker', 'tether-worker.js'), '--hub', `http://127.0.0.1:${PORT}`, '--token', token, '--share-ai', ...grid, '--parent', String(process.pid), '--name', name],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    me.stderr.on('data', (d) => console.error('[local worker]', String(d).trim()));
    me.on('exit', (code) => { if (!stopped && child === me) setTimeout(launch, code === 3 ? 30_000 : 3000); });
  };
  launch();
}

/** Starts it again, e.g. after the llama.cpp folder changed. */
export function restartLocalWorker() {
  if (stopped || !child || !launch) return;
  const old = child;
  child = null;
  old.kill();
  launch();
}

export function stopLocalWorker() {
  stopped = true;
  child?.kill();
}
