import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const SCRATCH = path.join(os.tmpdir(), 'tether-test');
const TMP = path.join(SCRATCH, 'e2e-ai-data');
const PORT = 7793, MA = 21434, MB = 21435;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m, extra = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}${c ? '' : ' ' + extra}`); if (!c) fails++; };
const procs = [];
const run = (args, env = {}) => { const p = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); p.log = ''; p.stdout.on('data', (d) => (p.log += d)); p.stderr.on('data', (d) => (p.log += d)); procs.push(p); return p; };
const waitFor = async (fn, ms, step = 500) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); } return null; };

const base = `http://127.0.0.1:${PORT}`;
let cookie = '';
const req = async (method, p, body, headers = {}) => {
  const h = { ...(cookie ? { Cookie: cookie } : {}), ...headers };
  if (body !== undefined && !h['Content-Type']) h['Content-Type'] = 'application/json';
  const res = await fetch(base + p, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
};
const sess = (method, p, body) => req(method, p, body, { Origin: base });
const anon = { Cookie: '' }; // no session: only the key counts
const withKey = (key) => (method, p, body, extra = {}) => req(method, p, body, { Authorization: `Bearer ${key}`, ...anon, ...extra });
const seenOf = async (port) => (await (await fetch(`http://127.0.0.1:${port}/__seen`)).json());
const chat = (api, model, content, extra = {}) => api('POST', '/v1/chat/completions', { model, messages: [{ role: 'user', content }], ...extra });

try {
  fs.rmSync(TMP, { recursive: true, force: true }); fs.mkdirSync(TMP, { recursive: true });
  run([`${APP}/test/mocks/mock-ollama.mjs`, MA, 'A', 'llama3.2:3b', 'qwen2.5:7b']);
  run([`${APP}/test/mocks/mock-ollama.mjs`, MB, 'B', 'llama3.2:3b', 'phi3:mini']);
  const hubP = run(['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], { TETHER_PORT: String(PORT), TETHER_DATA: TMP, OLLAMA_HOST: `http://127.0.0.1:${MA}` });
  await waitFor(async () => { try { await fetch(base + '/api/auth/state'); return true; } catch { return false; } }, 20000, 300);
  ok((await sess('POST', '/api/auth/setup', { passcode: 'test-passcode-ai' })).status === 200, 'passcode setup');

  // a second device with its own engine, sharing opted in on the device
  const w = (await sess('POST', '/api/hub/workers', { name: 'phone-sim' })).json;
  run([`${APP}/worker/tether-worker.js`, '--hub', base, '--token', w.token, '--name', 'phone-sim', '--share-ai', '--ai-url', `ollama=http://127.0.0.1:${MB}`]);
  // and one that did NOT opt in
  const lazy = (await sess('POST', '/api/hub/workers', { name: 'no-optin' })).json;
  run([`${APP}/worker/tether-worker.js`, '--hub', base, '--token', lazy.token, '--name', 'no-optin', '--ai-url', `ollama=http://127.0.0.1:${MB}`]);

  const st = await waitFor(async () => { const s = (await sess('GET', '/api/ai/status')).json; const l = s.devices.find((d) => d.name.includes('(hub)')), p = s.devices.find((d) => d.name === 'phone-sim'); return l?.engines.length && p?.engines.length ? s : null; }, 40000, 1000);
  ok(!!st, 'both devices report their engines', JSON.stringify((await sess('GET', '/api/ai/status')).json.devices));
  const local = st.devices.find((d) => d.name.includes('(hub)')), phone = st.devices.find((d) => d.name === 'phone-sim'), nooptin = st.devices.find((d) => d.name === 'no-optin');
  ok(local.engines[0].kind === 'ollama' && local.engines[0].models.map((m) => m.id).join() === 'llama3.2:3b,qwen2.5:7b', 'laptop’s Ollama models are listed', JSON.stringify(local.engines));
  ok(phone.engines[0].models.some((m) => m.id === 'phi3:mini'), 'phone’s models are listed');
  ok(local.engines[0].models[0].params === '3B' && local.engines[0].models[0].quant === 'Q4_K_M', 'model details (size, quantization) come through');
  ok(nooptin.optedIn === false && nooptin.engines.length === 0, 'a device that did not opt in shares nothing');
  ok(local.enabled === false && phone.enabled === false, 'sharing is off by default');

  // keys
  const key = (await sess('POST', '/api/ai/keys', { name: 'test app' })).json;
  const api = withKey(key.key);
  ok(/^tk_/.test(key.key), 'API key created');
  ok((await req('GET', '/v1/models', undefined, anon)).status === 401, 'gateway refuses requests with no key');
  ok((await withKey('tk_wrong')('GET', '/v1/models')).status === 401, 'gateway refuses a wrong key');
  ok((await api('GET', '/v1/models')).json.data.length === 0, 'nothing is offered while sharing is off');
  let r = await chat(api, 'qwen2.5:7b', 'hi');
  ok(r.status === 404 && r.json.error.type === 'model_not_found', 'asking for a model nobody shares gives an OpenAI-style 404', r.text);

  // switch the laptop on: its models become available to everyone
  await sess('POST', '/api/ai/device', { id: local.id, enabled: true });
  r = await api('GET', '/v1/models');
  ok(r.json.data.map((m) => m.id).sort().join() === 'llama3.2:3b,qwen2.5:7b', 'enabled device’s models are offered', r.text);
  r = await chat(api, 'qwen2.5:7b', 'hello there');
  ok(r.status === 200 && r.json.choices[0].message.content === 'mock reply from A: hello there', 'chat is answered by the laptop’s engine', r.text);
  ok(r.headers.get('x-tether-device')?.includes('(hub)'), 'reply says which device answered');

  // streaming passes through
  const sres = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${key.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'qwen2.5:7b', stream: true, messages: [{ role: 'user', content: 'stream this please' }] }) });
  const streamed = await sres.text();
  const text = streamed.split('\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)).choices[0].delta.content).join('');
  ok(sres.headers.get('content-type').includes('event-stream') && text.trim() === 'mock reply from A: stream this please' && /\[DONE\]/.test(streamed), 'streamed answer arrives intact', streamed);

  r = await api('POST', '/v1/embeddings', { model: 'qwen2.5:7b', input: 'x' });
  ok(r.status === 200 && r.json.data[0].embedding.length === 3, 'embeddings pass through');

  // the phone joins the pool: both serve the shared model
  await sess('POST', '/api/ai/device', { id: phone.id, enabled: true });
  r = await api('GET', '/v1/models');
  const llama = r.json.data.find((m) => m.id === 'llama3.2:3b');
  ok(llama.tether_devices.length === 2 && r.json.data.some((m) => m.id === 'phi3:mini'), 'models from both devices are pooled', r.text);
  r = await chat(api, 'phi3:mini', 'who answers');
  ok(r.json.choices[0].message.content === 'mock reply from B: who answers', 'a model only on the phone is answered by the phone (vice versa)', r.text);
  r = await chat(api, 'llama3.2:3b@phone-sim', 'pinned');
  ok(r.headers.get('x-tether-device') === 'phone-sim' && /from B/.test(r.json.choices[0].message.content), 'model@device pins the request to that device', r.text);
  r = await chat(api, 'llama3.2:3b', 'pinned by header', {}); // no header: just make sure it works
  const burst = await Promise.all(Array.from({ length: 8 }, (_, i) => chat(api, 'llama3.2:3b', `burst ${i}`)));
  const who = new Set(burst.map((b) => b.headers.get('x-tether-device')));
  ok(burst.every((b) => b.status === 200) && who.size === 2, 'concurrent requests are spread over both devices', JSON.stringify([...who]));

  // per-model switch
  await sess('POST', '/api/ai/model', { id: phone.id, model: 'phi3:mini', enabled: false });
  r = await chat(api, 'phi3:mini', 'x');
  ok(r.status === 404, 'a model switched off is not served');
  ok((await chat(api, 'llama3.2:3b@phone-sim', 'x')).status === 200, 'the device’s other models still are');
  await sess('POST', '/api/ai/model', { id: phone.id, model: 'phi3:mini', enabled: true });
  ok((await chat(api, 'phi3:mini', 'x')).status === 200, 'switching it back on restores it');

  // device switch off
  await sess('POST', '/api/ai/device', { id: local.id, enabled: false });
  r = await chat(api, 'qwen2.5:7b', 'x');
  ok(r.status === 404, 'switching a device off removes its models at once');
  await sess('POST', '/api/ai/device', { id: local.id, enabled: true });

  // safe endpoints only
  ok((await api('POST', '/v1/files', { x: 1 })).status === 404, 'other /v1 endpoints are refused');
  ok((await api('POST', '/v1/chat/completions', '{bad')).status === 400, 'bad JSON is refused');
  ok((await api('POST', '/v1/chat/completions', { messages: [] })).status === 400, 'missing model is refused');

  // session (Tether's own chat) path
  ok((await req('POST', '/v1/chat/completions', { model: 'qwen2.5:7b', messages: [{ role: 'user', content: 'x' }] }, anon)).status === 401, 'no key and no session is refused');
  r = await sess('POST', '/v1/chat/completions', { model: 'qwen2.5:7b', messages: [{ role: 'user', content: 'from the app' }] });
  ok(r.status === 200 && /from the app/.test(r.text), 'signed-in session can chat without a key');
  ok((await req('POST', '/v1/chat/completions', { model: 'qwen2.5:7b', messages: [] }, { Origin: 'https://evil.example' })).status === 403, 'cross-site session request is blocked');

  // cancel: client disconnects mid-stream, the device’s engine is told to stop
  const ctl = new AbortController();
  const slow = await fetch(base + '/v1/chat/completions', { method: 'POST', signal: ctl.signal, headers: { Authorization: `Bearer ${key.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'qwen2.5:7b', stream: true, messages: [{ role: 'user', content: 'slow one' }] }) });
  const reader = slow.body.getReader(); await reader.read(); await sleep(300); ctl.abort();
  const aborted = await waitFor(async () => (await seenOf(MA)).includes('ABORTED mid-stream'), 8000, 300);
  ok(!!aborted, 'closing the client stops the engine’s generation');

  // engines only ever saw the safe calls
  const all = [...await seenOf(MA), ...await seenOf(MB)].filter((s) => !s.startsWith('ABORTED') && !s.includes('__seen'));
  const bad = all.filter((s) => !/^(GET \/api\/(version|tags|ps)|POST \/v1\/(chat\/completions|embeddings))$/.test(s));
  ok(bad.length === 0, 'engines were only asked for allowed endpoints', JSON.stringify(bad));

  // usage + revoke
  const status = (await sess('GET', '/api/ai/status')).json;
  ok(status.usage.length >= 10 && status.usage.some((u) => u.client === 'test app') && status.usage.some((u) => u.client === 'Tethernet chat'), 'usage is recorded per client and device', JSON.stringify(status.usage.slice(0, 3)));
  ok(status.devices.find((d) => d.name === 'phone-sim').served > 0, 'per-device served counts');
  await sess('POST', '/api/ai/keys/revoke', { id: key.id });
  ok((await api('GET', '/v1/models')).status === 401, 'a revoked key stops working');
} catch (e) {
  console.log('ERROR', e.stack || e); fails++;
} finally {
  for (const p of procs) { try { p.kill(); } catch {} }
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  setTimeout(() => process.exit(fails ? 1 : 0), 500);
}
