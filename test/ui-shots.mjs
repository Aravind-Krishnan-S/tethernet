// Screenshot tool for design work (not part of the test suite). Starts a throwaway hub FROM A GIVEN CHECKOUT on its own port,
// signs in, opens each route in headless Edge at desktop and phone size, saves PNGs and prints every JavaScript error.
//
//   node test/ui-shots.mjs <repoDir> <outDir> <port> [routes]
//   routes: comma list of app routes (live,files,hub,ai,remote,terminal,apps,history,devices,friends,security,setup,more),
//           or "desk" for the desk panel (/desk/). Default: live,hub,ai,devices,desk
//
// Closes the whole browser tree and the hub when done and removes its temp folders.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [repoDir, outDir, portArg, routeArg] = process.argv.slice(2);
if (!repoDir || !outDir || !portArg) { console.error('usage: node test/ui-shots.mjs <repoDir> <outDir> <port> [routes]'); process.exit(2); }
const PORT = Number(portArg), DEBUG = PORT + 1000, BASE = `http://127.0.0.1:${PORT}`;
const routes = (routeArg || 'live,hub,ai,devices,desk').split(',').map((s) => s.trim()).filter(Boolean);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const edgePath = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
if (!edgePath) { console.error('Edge not found'); process.exit(2); }
const WebSocket = (await import(pathToFileURL(createRequire(path.join(path.resolve(repoDir), 'package.json')).resolve('ws')).href)).default;
fs.mkdirSync(outDir, { recursive: true });

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-shot-data-'));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-edge-'));
const hub = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
  cwd: path.resolve(repoDir), env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: data, TETHER_NO_LOCAL_WORKER: '1', TETHER_BIND: '127.0.0.1' }, stdio: 'ignore',
});
const edge = spawn(edgePath, ['--headless=new', `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1280,800', 'about:blank'], { stdio: 'ignore' });
const errors = [];
try {
  for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/auth/state'); break; } catch { await sleep(300); } }
  await fetch(BASE + '/api/auth/setup', { method: 'POST', headers: { Origin: BASE, 'Content-Type': 'application/json' }, body: JSON.stringify({ passcode: 'ui-shots-passcode' }) });
  let target; for (let i = 0; i < 60 && !target; i++) { await sleep(250); try { target = (await (await fetch(`http://127.0.0.1:${DEBUG}/json`)).json()).find((t) => t.type === 'page'); } catch { /* starting */ } }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => ws.on('open', r));
  let id = 0; const waiting = new Map();
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value || a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  const ev = async (e) => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.result?.value;
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: BASE + '/' }); await sleep(1500);
  await ev(`fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({passcode:'ui-shots-passcode'})}).then(r=>r.status)`);
  let n = 0;
  const sizes = [['desktop', { width: 1280, height: 800, mobile: false }], ['phone', { width: 390, height: 844, mobile: true }]];
  for (const route of routes) {
    for (const [label, m] of sizes) {
      await send('Emulation.setDeviceMetricsOverride', { ...m, deviceScaleFactor: 1 });
      const url = route === 'desk' ? `${BASE}/desk/?s=${++n}` : `${BASE}/?s=${++n}#/${route}`;
      await send('Page.navigate', { url }); await sleep(route === 'desk' ? 5000 : 3500);
      if (route === 'desk') await ev(`document.dispatchEvent(new Event('pointerdown',{bubbles:true}))`);
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      const file = path.join(outDir, `${route}-${label}.png`);
      fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
      console.log('saved', file);
    }
  }
  console.log('js errors:', errors.length ? JSON.stringify(errors.slice(0, 8)) : 'none');
  ws.close();
} finally {
  try { spawnSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { edge.kill(); }
  try { spawnSync('taskkill', ['/PID', String(hub.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { hub.kill(); }
  await sleep(600);
  for (const d of [profile, data]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* still releasing */ } }
}
process.exit(0);
