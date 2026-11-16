// Internet latency (PingMonitor.cs): one ping to the configured host every 5 s, a 5-minute average and the loss.
// Node has no raw ICMP, so this asks the system's ping program; the host is validated in config.js.
import { execFile } from 'node:child_process';
import * as config from './config.js';

const samples = [];
let snap = null;
let host = null;
let timer = null;
let busy = false;

function pingOnce(h) {
  const args = process.platform === 'win32' ? ['-n', '1', '-w', '2000', h] : ['-c', '1', '-W', '2', h];
  return new Promise((resolve) => {
    execFile('ping', args, { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      const m = /time[=<]\s*([\d.,]+)\s*ms/i.exec(String(stdout || ''));
      resolve(m ? Number(m[1].replace(',', '.')) : null);
    });
  });
}

export function sample(ms, h) {
  samples.push(ms);
  while (samples.length > 60) samples.shift();
  const ok = samples.filter((s) => s != null);
  snap = {
    host: h, ms,
    avgMs: ok.length ? Math.round((ok.reduce((a, b) => a + b, 0) / ok.length) * 10) / 10 : null,
    lossPct: Math.round((1000 * (samples.length - ok.length)) / samples.length) / 10,
  };
}

async function tick() {
  if (busy) return;
  busy = true;
  try {
    const h = config.get().ping.host;
    if (h !== host) { host = h; samples.length = 0; snap = null; } // a new target: don't mix two hosts
    if (h) { const ms = await pingOnce(h); if (host === h) sample(ms, h); }
  } finally { busy = false; }
}

export const snapshot = () => snap;
export function start() { if (!timer) { timer = setInterval(tick, 5000); timer.unref(); setTimeout(tick, 1000).unref(); } }
export function stop() { clearInterval(timer); timer = null; }
