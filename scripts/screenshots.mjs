// Takes the README screenshots: a throwaway hub on this computer (real devices and live stats, fresh data), opened in
// headless Microsoft Edge, with personal details (device names, addresses, email, places, the map) blurred.
//   node scripts/screenshots.mjs            -> docs/images/*.png
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'images');
const PORT = 7799, CDP = 9333;
const BASE = `http://localhost:${PORT}`;
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => fs.existsSync(p));
const WARMUP_S = Number(process.env.WARMUP_S || 90); // let History collect some samples
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kids = [];

async function up(url) { for (let i = 0; i < 80; i++) { try { await fetch(url); return; } catch { await sleep(300); } } throw new Error(`${url} did not start`); }

// ---- a tiny Chrome DevTools Protocol client ----
async function cdp() {
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${CDP}/json/version`)).json();
  const ws = new WebSocket(webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  let id = 0; const pending = new Map();
  ws.on('message', (m) => { const d = JSON.parse(m); if (d.id && pending.has(d.id)) { const { r, j } = pending.get(d.id); pending.delete(d.id); d.error ? j(new Error(d.error.message)) : r(d.result); } });
  const send = (method, params = {}, sessionId) => new Promise((r, j) => { const i = ++id; pending.set(i, { r, j }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  return { send, close: () => ws.close() };
}

// Runs in the page: blur anything personal before the picture is taken.
const BLUR = async () => {
  const style = document.getElementById('shot-blur') || document.head.appendChild(Object.assign(document.createElement('style'), { id: 'shot-blur' }));
  style.textContent = '.shot-blur{filter:blur(6px);} .leaflet-container{filter:blur(10px);} .xterm-rows{filter:blur(5px);}';
  let words = [];
  try {
    const d = await (await fetch('/api/devices')).json();
    for (const dev of d.devices || []) words.push(dev.name, dev.hostName, dev.dnsName, dev.location?.label, ...(dev.ips || []));
  } catch { /* not signed in */ }
  try { const f = await (await fetch('/api/friends')).json(); words.push(f.me?.url, f.me?.id, f.me?.name); } catch { /* fine */ }
  words = [...new Set(words.filter((w) => w && String(w).length >= 2))].sort((a, b) => b.length - a.length);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    /[\w.+-]+@[\w-]+\.[\w.-]+/, /\b100\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, /fd7a:[0-9a-f:]+/i, /[\w-]+\.tail[0-9a-f]+\.ts\.net/i,
    /[A-Z]:\\Users\\[^\\\s]+/i, /tn_[\w-]{20,}/, /https?:\/\/[^\s]*\.ts\.net[^\s]*/,
    ...words.map((w) => new RegExp(`(^|[^\\w])${esc(String(w))}(?=$|[^\\w])`)),
  ];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const hits = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue.trim() || n.parentElement?.closest('script,style,.shot-blur')) continue;
    if (patterns.some((p) => p.test(n.nodeValue))) hits.push(n.parentElement);
  }
  for (const el of hits) el.classList.add('shot-blur');
  for (const el of document.querySelectorAll('input')) if (patterns.some((p) => p.test(el.value))) el.classList.add('shot-blur');
  return hits.length;
};

const PAGES = [
  ['live', 'live'], ['hub', 'hub'], ['ai', 'ai'], ['apps', 'apps'], ['history', 'history'], ['devices', 'devices'],
  ['friends', 'friends'], ['security', 'security'], ['files', 'files'], ['setup', 'setup'],
];

try {
  if (!EDGE) throw new Error('Microsoft Edge not found');
  fs.mkdirSync(OUT, { recursive: true });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'tethernet-shots-'));
  kids.push(spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'server', 'index.js')], {
    env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: data }, stdio: 'ignore',
  }));
  await up(`${BASE}/api/auth/state`);

  // Sign in and add a little content so pages aren't empty.
  const h = { Origin: BASE, 'Content-Type': 'application/json' };
  const res = await fetch(`${BASE}/api/auth/setup`, { method: 'POST', headers: h, body: JSON.stringify({ passcode: 'screenshot-only-passcode' }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const post = (p, b) => fetch(BASE + p, { method: 'POST', headers: { ...h, Cookie: cookie }, body: JSON.stringify(b) }).then((r) => r.json());
  await post('/api/friends/name', { name: 'My laptop' });
  await post('/api/friends/invite', { label: 'Sam’s PC', hours: 24 }).catch(() => {});
  await post('/api/ai/keys', { name: 'Open WebUI' }).catch(() => {});
  await post('/api/hub/jobs', { title: 'Say hello', command: 'echo Hello from Tethernet', shell: 'auto' }).catch(() => {});
  console.log(`hub up; collecting ${WARMUP_S}s of history…`);
  await sleep(WARMUP_S * 1000);

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tethernet-edge-'));
  kids.push(spawn(EDGE, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--force-dark-mode', '--no-first-run', 'about:blank'], { stdio: 'ignore' }));
  await up(`http://127.0.0.1:${CDP}/json/version`);
  const c = await cdp();
  const { targetId } = await c.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (m, p) => c.send(m, p, sessionId);
  await s('Page.enable'); await s('Runtime.enable');
  await s('Network.setCookie', { name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: BASE });
  await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });

  async function shoot(name, hash, { width, height, scale = 1, mobile = false }) {
    await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
    await s('Page.navigate', { url: `${BASE}/#/${hash}` });
    await sleep(hash === 'devices' ? 6000 : 3500);
    const { result } = await s('Runtime.evaluate', { expression: `(${BLUR})()`, awaitPromise: true, returnByValue: true });
    await sleep(400);
    const { data: png } = await s('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(png, 'base64'));
    console.log(`${name}.png (${result.value} blurred)`);
  }

  for (const [name, hash] of PAGES) await shoot(name, hash, { width: 1440, height: 900 });
  for (const [name, hash] of [['phone-live', 'live'], ['phone-devices', 'devices'], ['phone-more', 'more']]) {
    await shoot(name, hash, { width: 390, height: 844, scale: 2, mobile: true });
  }
  c.close();
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  for (const k of kids) { try { k.kill(); } catch { /* gone */ } }
}
