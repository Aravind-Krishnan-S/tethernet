// Grid models: what a helper device reports, and who may open the hub's helper sockets.
// (Running a real model needs llama.cpp; that path is checked by hand, see docs.)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'grid');
const PORT = 7797, BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };

let cookie = '';
const req = async (method, p, body, headers = {}) => {
  const res = await fetch(BASE + p, { method, headers: { Origin: BASE, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null) };
};
const poll = (token, info) => fetch(BASE + '/api/worker/poll', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ info, want: false }) }).then((r) => r.json());
/** Resolves with the HTTP status the hub answers a helper-socket upgrade with (101 = accepted). */
const upgrade = (q, token) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/grid${q}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  ws.on('open', () => { ws.close(); resolve(101); });
  ws.on('unexpected-response', (r, res) => resolve(res.statusCode));
  ws.on('error', () => resolve(0));
});

const llamaless = path.join(TMP, 'no-llama');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(llamaless, { recursive: true });
const hub = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
  env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: path.join(TMP, 'data'), TETHER_LLAMA_DIR: llamaless }, stdio: ['ignore', 'pipe', 'pipe'],
});
let log = ''; hub.stdout.on('data', (d) => { log += d; }); hub.stderr.on('data', (d) => { log += d; });

try {
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/auth/state'); break; } catch { await sleep(300); } }
  ok((await req('GET', '/api/grid')).status === 401, 'grid page needs a session');
  await req('POST', '/api/auth/setup', { passcode: 'grid-test-passcode' });

  let v = (await req('GET', '/api/grid')).json;
  ok(v && v.llama.server === false && v.llama.fromEnv === true, 'reports llama.cpp missing on the hub', JSON.stringify(v?.llama));
  ok(Array.isArray(v.models) && Array.isArray(v.devices), 'lists model files and devices');
  ok(v.session === null, 'nothing running at first');

  const bad = await req('POST', '/api/grid/llama', { dir: path.join(TMP, 'nowhere') });
  ok(bad.status === 400, 'refuses a folder without llama-server', JSON.stringify(bad.json));

  // A helper reports what it can lend.
  const w = (await req('POST', '/api/hub/workers', { name: 'helper-sim' })).json;
  const r = await poll(w.token, { platform: 'linux', shells: ['sh'], grid: { capable: true, memFree: 12 * 2 ** 30, memTotal: 16 * 2 ** 30, gpus: [{ name: 'Sim GPU', freeMb: 7000, totalMb: 8192 }], state: 'idle' } });
  ok('grid' in r && r.grid === null, 'a helper is told nothing while no model runs', JSON.stringify(r));
  v = (await req('GET', '/api/grid')).json;
  const d = v.devices.find((x) => x.name === 'helper-sim');
  ok(d && d.capable && d.lendKind === 'gpu' && d.lend > 6 * 2 ** 30, 'a helper with a GPU lends its GPU memory', JSON.stringify(d));

  const lazy = (await req('POST', '/api/hub/workers', { name: 'not-sharing' })).json;
  await poll(lazy.token, { platform: 'linux', shells: ['sh'] });
  v = (await req('GET', '/api/grid')).json;
  ok(v.devices.find((x) => x.name === 'not-sharing')?.capable === false, 'a device that didn’t opt in can’t be picked');

  // Starting needs llama.cpp on the hub, and only devices that opted in.
  const m = v.models[0]?.id || 'ollama:none';
  let s = await req('POST', '/api/grid/start', { model: m, devices: [d.id] });
  ok(s.status === 400 || s.status === 404, 'won’t start without llama.cpp', JSON.stringify(s.json));

  // Helper sockets: only a member of the running session, with its own token.
  ok(await upgrade('?session=x') === 401, 'helper socket refuses no token');
  ok(await upgrade('?session=x', 'tw_forged') === 401, 'helper socket refuses a forged token');
  ok(await upgrade('?session=x', w.token) === 401, 'helper socket refuses a real worker when no model runs');
  const sessionSock = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/grid?session=x`, { headers: { Cookie: cookie, Origin: BASE } });
    ws.on('open', () => { ws.close(); resolve(101); }); ws.on('unexpected-response', (q, res) => resolve(res.statusCode)); ws.on('error', () => resolve(0));
  });
  ok(sessionSock === 401, 'a browser session can’t open a helper socket');
  ok((await req('POST', '/api/grid/stop', {})).status === 200, 'stop is harmless when nothing runs');

  // The grid model never shows up in /v1 unless it's running.
  const models = (await req('GET', '/v1/models')).json;
  ok(!models.data.some((x) => String(x.id).startsWith('grid:')), 'no grid model listed while none runs');
} catch (e) { ok(false, 'unexpected error', e.stack); }
finally {
  hub.kill();
  if (fails) console.log(log.slice(-2000));
  console.log(fails ? `${fails} failed` : 'all grid checks passed');
  process.exit(fails ? 1 : 0);
}
