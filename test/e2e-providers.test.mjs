import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const SCRATCH = path.join(os.tmpdir(), 'tether-test');
const TMP = path.join(SCRATCH, 'e2e-prov-data');
const PORT = 7794;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m, extra = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}${c ? '' : ' ' + extra}`); if (!c) fails++; };
const procs = [];
const run = (args, env = {}) => { const p = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); p.log = ''; p.stdout.on('data', (d) => (p.log += d)); p.stderr.on('data', (d) => (p.log += d)); procs.push(p); return p; };
const waitFor = async (fn, ms, step = 500) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); } return null; };
const base = `http://127.0.0.1:${PORT}`;
let cookie = '';
const req = async (method, p, body, headers = {}) => {
  const res = await fetch(base + p, { method, headers: { Origin: base, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
};

// port -> [kind, label, key, models...]
const M = {
  21501: ['llamacpp', 'LC', '-', 'qwen-llamacpp.gguf'],
  21502: ['koboldcpp', 'KO', '-', 'koboldcpp/kobold-model'],
  21503: ['vllm', 'VL', '-', 'meta/vllm-model'],
  21504: ['jan', 'JA', 'jan-secret', 'jan-model', 'jan-embed-nomic-embed-text'],
  21505: ['plain', 'PL', '-', 'some-model'],
  21506: ['localai', 'LA', '-', 'localai-model'],
};

try {
  fs.rmSync(TMP, { recursive: true, force: true }); fs.mkdirSync(TMP, { recursive: true });
  for (const [port, [kind, label, key, ...models]] of Object.entries(M)) run([`${APP}/test/mocks/mock-provider.mjs`, port, kind, label, key, ...models]);
  run(['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], { TETHER_PORT: String(PORT), TETHER_DATA: TMP, OLLAMA_HOST: 'http://127.0.0.1:1' });
  await waitFor(async () => { try { await fetch(base + '/api/auth/state'); return true; } catch { return false; } }, 20000, 300);
  await req('POST', '/api/auth/setup', { passcode: 'test-passcode-pv' });

  // one device exposing every provider; Jan needs a key; the kind in the URL is only the starting guess
  const w = (await req('POST', '/api/hub/workers', { name: 'multi' })).json;
  const urls = [
    `llamacpp=http://127.0.0.1:21501`, `koboldcpp=http://127.0.0.1:21502`, `vllm=http://127.0.0.1:21503`, `jan=http://127.0.0.1:21504`,
    `openai=http://127.0.0.1:21505`, `llamacpp=http://127.0.0.1:21506`, `ollama=${base}`, // the last one is the hub itself and must be ignored
  ];
  const args = [`${APP}/worker/tether-worker.js`, '--hub', base, '--token', w.token, '--name', 'multi', '--share-ai', '--ai-key', 'jan=jan-secret'];
  for (const u of urls) args.push('--ai-url', u);
  run(args);

  const st = await waitFor(async () => { const s = (await req('GET', '/api/ai/status')).json; const d = s.devices.find((x) => x.name === 'multi'); return d?.engines.length >= 6 ? d : null; }, 40000, 1000);
  const dev = (await req('GET', '/api/ai/status')).json.devices.find((x) => x.name === 'multi');
  ok(!!st, 'all six providers detected', JSON.stringify(dev?.engines.map((e) => e.kind)));
  const kinds = Object.fromEntries((dev?.engines || []).map((e) => [e.url.split(':').pop(), e.kind]));
  ok(kinds['21501'] === 'llamacpp', 'llama.cpp identified by its /props endpoint', JSON.stringify(kinds));
  ok(kinds['21502'] === 'koboldcpp', 'KoboldCpp identified');
  ok(kinds['21503'] === 'vllm', 'vLLM identified');
  ok(kinds['21504'] === 'jan', 'Jan detected with its API key');
  ok(kinds['21505'] === 'openai', 'an unknown OpenAI-compatible server is still supported');
  ok(kinds['21506'] === 'localai', 'LocalAI told apart from llama.cpp on the same default port');
  ok(!(dev?.engines || []).some((e) => e.url === base), 'a Tether hub is never treated as an engine (no request loop)');

  const jan = dev.engines.find((e) => e.kind === 'jan');
  ok(jan?.models.find((m) => m.id === 'jan-embed-nomic-embed-text')?.type === 'embedding' && jan.models.find((m) => m.id === 'jan-model')?.type === 'chat', 'embedding models are told apart from chat models', JSON.stringify(jan?.models));

  await req('POST', '/api/ai/device', { id: dev.id, enabled: true });
  const key = (await req('POST', '/api/ai/keys', { name: 'prov' })).json;
  const api = (m, p, b) => req(m, p, b, { Authorization: `Bearer ${key.key}`, Cookie: '' });
  const list = (await api('GET', '/v1/models')).json.data;
  ok(list.length === 7, 'every provider’s models appear in one list', JSON.stringify(list.map((m) => m.id)));
  ok(list.find((m) => m.id === 'jan-embed-nomic-embed-text')?.tether_type === 'embedding', 'the model list marks embedding models');

  for (const [id, label] of [['qwen-llamacpp.gguf', 'LC'], ['koboldcpp/kobold-model', 'KO'], ['meta/vllm-model', 'VL'], ['jan-model', 'JA'], ['some-model', 'PL'], ['localai-model', 'LA']]) {
    const r = await api('POST', '/v1/chat/completions', { model: id, messages: [{ role: 'user', content: 'hi' }] });
    ok(r.status === 200 && r.json?.choices?.[0]?.message?.content.includes(`reply from ${label}`), `chat reaches ${id}`, r.text);
  }
  const emb = await api('POST', '/v1/embeddings', { model: 'jan-embed-nomic-embed-text', input: 'x' });
  ok(emb.status === 200 && emb.json.data[0].embedding.length === 3, 'embeddings reach the keyed provider (key forwarded)', emb.text);

  // the Jan mock rejects anything without its key: the worker must send it on forwards too (proved above), and not leak it to others
  const direct = await fetch('http://127.0.0.1:21504/v1/models');
  ok(direct.status === 401, 'the keyed provider refuses unauthenticated direct requests (so the forwarded key mattered)');
  const others = await (await fetch('http://127.0.0.1:21501/__seen')).json();
  ok(others.every((s) => /^(GET \/(props|v1\/models|readyz)|POST \/v1\/chat\/completions)$/.test(s) || s === 'GET /__seen'), 'providers were only asked safe endpoints', JSON.stringify(others));
} catch (e) {
  console.log('ERROR', e.stack || e); fails++;
} finally {
  for (const p of procs) { try { p.kill(); } catch {} }
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  setTimeout(() => process.exit(fails ? 1 : 0), 500);
}
