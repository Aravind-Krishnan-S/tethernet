// Micro-benchmarks: API latency, static serving, AI gateway overhead (mock engine), job dispatch.  Run: npm run bench
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'bench');
const PORT = 7796, MOCK = 21440;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const run = (args, env = {}) => { const p = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: 'ignore' }); procs.push(p); return p; };
const base = `http://127.0.0.1:${PORT}`;
let cookie = '';
const req = async (method, p, body, headers = {}) => {
  const res = await fetch(base + p, { method, headers: { Origin: base, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json };
};
const pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
async function bench(name, n, conc, fn) {
  const lat = []; let next = 0; let errors = 0;
  const t0 = performance.now();
  await Promise.all(Array.from({ length: conc }, async () => {
    while (next < n) { next++; const t = performance.now(); try { if (!(await fn())) errors++; } catch { errors++; } lat.push(performance.now() - t); }
  }));
  const secs = (performance.now() - t0) / 1000;
  console.log(`${name.padEnd(34)} ${String(n).padStart(5)} req  ${(n / secs).toFixed(0).padStart(6)} req/s  p50 ${pct(lat, 0.5).toFixed(1).padStart(6)} ms  p95 ${pct(lat, 0.95).toFixed(1).padStart(6)} ms  p99 ${pct(lat, 0.99).toFixed(1).padStart(6)} ms  errors ${errors}`);
}

fs.rmSync(TMP, { recursive: true, force: true }); fs.mkdirSync(TMP, { recursive: true });
run([`${APP}/test/mocks/mock-ollama.mjs`, MOCK, 'A', 'llama3.2:3b']);
run(['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], { TETHER_PORT: String(PORT), TETHER_DATA: TMP, TETHER_RATE_LIMIT: "1000000", OLLAMA_HOST: `http://127.0.0.1:${MOCK}` });
for (let i = 0; i < 60; i++) { try { await fetch(base + '/api/auth/state'); break; } catch { await sleep(300); } }
try {
  console.log(`Tether benchmark — Node ${process.version}, ${os.cpus()[0].model.trim()} x${os.cpus().length}\n`);
  const t = performance.now(); await req('POST', '/api/auth/setup', { passcode: 'benchmark passcode' });
  console.log(`passcode setup + sign-in (2 scrypt)  ${(performance.now() - t).toFixed(0)} ms\n`);
  await bench('GET /  (static, with headers)', 1000, 20, async () => (await fetch(base + '/')).status === 200);
  await bench('GET /api/system  (authed JSON)', 1000, 20, async () => (await req('GET', '/api/system')).status === 200);
  await bench('GET /api/history?range=1h', 300, 10, async () => (await req('GET', '/api/history?range=1h')).status === 200);
  await bench('POST /api/auth/login (rejected)', 4, 1, async () => (await req('POST', '/api/auth/login', { passcode: 'nope nope nope' })).status === 401);

  let st;
  for (let i = 0; i < 60 && !st; i++) { const s = (await req('GET', '/api/ai/status')).json; st = s?.devices?.find((d) => d.name.includes('(hub)') && d.engines.length); if (!st) await sleep(1000); }
  if (st) {
    await req('POST', '/api/ai/device', { id: st.id, enabled: true });
    const key = (await req('POST', '/api/ai/keys', { name: 'bench' })).json;
    const auth = { Authorization: `Bearer ${key.key}`, Cookie: '' };
    const chat = async () => (await req('POST', '/v1/chat/completions', { model: 'llama3.2:3b', messages: [{ role: 'user', content: 'hi' }] }, auth)).status === 200;
    await bench('AI gateway chat (1 at a time)', 60, 1, chat);
    await bench('AI gateway chat (8 concurrent)', 160, 8, chat);
  } else console.log('AI gateway: engine not detected, skipped');

  const w = (await req('POST', '/api/hub/workers', { name: 'bench-worker' })).json;
  run([`${APP}/worker/tether-worker.js`, '--hub', base, '--token', w.token, '--name', 'bench-worker']);
  await sleep(4000);
  const t1 = performance.now(); let done = 0;
  const ids = [];
  for (let i = 0; i < 20; i++) { const j = await req('POST', '/api/hub/jobs', { title: `b${i}`, command: 'echo ok', shell: 'auto', target: w.id }); if (j.json?.id) ids.push(j.json.id); }
  for (let i = 0; i < 60 && done < ids.length; i++) { const l = (await req('GET', '/api/hub/status')).json; done = (l?.jobs || []).filter((j) => ids.includes(j.id) && j.status === 'done').length; if (done < ids.length) await sleep(500); }
  console.log(`\njob dispatch: ${done}/${ids.length} trivial jobs completed in ${((performance.now() - t1) / 1000).toFixed(1)} s on one worker`);
} finally { for (const p of procs) p.kill(); }
