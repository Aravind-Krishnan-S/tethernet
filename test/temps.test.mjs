// CPU temperature: read by the ASUS helper (admin only), passed on by the hub to the Live page and the desk panel.
// The helper is faked with a status file in a temporary folder (TETHER_FAN_DIR); nothing real is read or changed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') { console.log('Skipped: the ASUS helper is Windows-only.'); process.exit(0); }
const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'temps');
const PORT = 7805, BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };

fs.rmSync(TMP, { recursive: true, force: true });
const FANDIR = path.join(TMP, 'helper');
fs.mkdirSync(FANDIR, { recursive: true });

// what the helper would write: a status file, rewritten every 300 ms
let temps = { cpu: 66, gpu: 64 }, stale = false;
const write = () => {
  const f = path.join(FANDIR, 'fans.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify({ at: stale ? Date.now() - 120_000 : Date.now(), source: 'ASUS helper', fans: [], temps }));
  try { fs.renameSync(f + '.tmp', f); } catch { /* being read: next time */ }
};
write();
const timer = setInterval(write, 300);

const hub = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
  env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: path.join(TMP, 'data'), TETHER_FAN_DIR: FANDIR, TETHER_NO_LOCAL_WORKER: '1' }, stdio: 'ignore',
});
let cookie = '';
const req = async (method, p, body) => {
  const res = await fetch(BASE + p, { method, headers: { Origin: BASE, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null) };
};
const cpuTemp = async () => (await req('GET', '/api/desk/state')).json?.pc?.cpuTemp;
const until = async (pred, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await pred(); if (v) return v; await sleep(300); } return null; };

try {
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/auth/state'); break; } catch { await sleep(300); } }
  await req('POST', '/api/auth/setup', { passcode: 'temps-test-passcode' });

  ok(await until(async () => (await cpuTemp()) === 66), 'the helper’s CPU temperature reaches the desk panel’s state (cpuTemp)', String(await cpuTemp()));
  temps = { cpu: 71, gpu: 64 };
  ok(await until(async () => (await cpuTemp()) === 71), 'it follows the sensor');
  temps = { cpu: 200, gpu: null }; // an implausible reading is dropped, not shown
  ok(await until(async () => (await cpuTemp()) === null), 'an implausible reading (200 °C) is ignored');
  temps = { cpu: 58, gpu: null };
  ok(await until(async () => (await cpuTemp()) === 58), 'and a sane one is back');
  stale = true; // the helper stopped: the file stops being refreshed
  ok(await until(async () => (await cpuTemp()) === null), 'a helper that stopped (old file) shows no temperature');
} catch (e) { fails++; console.error('FAIL threw', e); }
finally { clearInterval(timer); hub.kill(); }
console.log(fails ? `\n${fails} temperature check(s) failed` : '\nAll temperature checks passed');
process.exit(fails ? 1 : 0);
