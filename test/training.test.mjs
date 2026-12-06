// Training runs: command quoting with hostile input (executed for real in every shell this machine has), the three
// modes, grid expansion, round-robin scheduling, progress parsing, stop / delete and persistence.
// Everything is fake: "training scripts" are node programs that print [tether] lines; torchrun is a shim that records
// its arguments. Two real worker processes with different names act as two devices; Tailscale is a tiny local server.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'training');
const PORT = 7833, BASE = `http://127.0.0.1:${PORT}`;
const WIN = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };
const J = (x) => JSON.stringify(x);

fs.rmSync(TMP, { recursive: true, force: true });
const BIN = path.join(TMP, 'bin');
const SCRIPTS = path.join(TMP, 'scripts');
fs.mkdirSync(BIN, { recursive: true }); fs.mkdirSync(SCRIPTS, { recursive: true });

// A program that prints its arguments (non-ASCII escaped, so console code pages can't blur the comparison) and some of its environment.
const dump = `const esc = (x) => JSON.stringify(x).replace(/[\\u0080-\\uffff]/g, (c) => '\\\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const keys = ['MASTER_ADDR', 'MASTER_PORT', 'WORLD_SIZE', 'NODE_RANK', 'TETHER_RUN_ID', 'TETHER_NNODES', 'TETHER_SHARD', 'TETHER_SHARDS', 'TETHER_TRIAL', 'TETHER_TRIALS', 'TAG', 'K'];
export const dump = (argv) => { console.log('ARGV:' + esc(argv)); console.log('ENV:' + esc(Object.fromEntries(keys.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]])))); };
`;
fs.writeFileSync(path.join(SCRIPTS, 'dump.mjs'), dump);
const ARGV = path.join(SCRIPTS, 'argv.mjs');
fs.writeFileSync(ARGV, `import { dump } from './dump.mjs'; dump(process.argv.slice(2));`);
// Fake trainer for shards and sweeps: loss comes from --lr, FAKE_SLEEP slows it down.
const TRAIN = path.join(SCRIPTS, 'train.mjs');
fs.writeFileSync(TRAIN, `import { dump } from './dump.mjs';
const a = process.argv.slice(2); dump(a);
const lr = Number(a[a.indexOf('--lr') + 1]) || 1;
console.log('[tether] step=1 epoch=0 loss=' + (lr * 10 + 1) + ' lr=' + lr);
await new Promise((r) => setTimeout(r, Number(process.env.FAKE_SLEEP || 0)));
console.log('[tether] step=2 epoch=1 loss=' + (lr * 10) + ' lr=' + lr);
`);
// Fake torchrun: prints argv, env, then [tether] lines (key=value and JSON). FAKE_FAIL_RANK makes that rank fail fast.
fs.writeFileSync(path.join(BIN, 'fake-torchrun.mjs'), `import { pathToFileURL } from 'node:url';
const { dump } = await import(pathToFileURL(${J(path.join(SCRIPTS, 'dump.mjs'))}).href);
const a = process.argv.slice(2); dump(a);
const rank = Number((a.find((x) => x.startsWith('--node_rank=')) || '=0').split('=')[1]);
if (process.env.FAKE_FAIL_RANK === String(rank)) { console.log('boom'); process.exit(3); }
console.log('[tether] step=1 epoch=0 loss=0.9 lr=0.001 rank=' + rank);
await new Promise((r) => setTimeout(r, Number(process.env.FAKE_SLEEP || 0)));
console.log('[tether] step=2 epoch=1 loss=0.5 acc=0.8');
console.log(JSON.stringify({ tether: { step: 3, loss: 0.25, acc: 0.91 } }));
`);
if (WIN) fs.writeFileSync(path.join(BIN, 'torchrun.cmd'), '@node "%~dp0fake-torchrun.mjs" %*\r\n');
else { fs.writeFileSync(path.join(BIN, 'torchrun'), '#!/bin/sh\nexec node "$(dirname "$0")/fake-torchrun.mjs" "$@"\n'); fs.chmodSync(path.join(BIN, 'torchrun'), 0o755); }

// ---------- part 1: quoting, run for real ----------

process.env.TETHER_DATA = path.join(TMP, 'unit-data');
const T = await import('../server/training.js');

const HOSTILE = [
  'plain', 'a b', "it's", "'", "''", '"dq"', 'a"b c', 'a\\"b c', 'x\\\\"y z', 'say "hi there"', '; echo pwned', '& whoami', '&& calc', '| more', '> out.txt', '< in.txt',
  '$(whoami)', '`whoami`', '$env:USERNAME', '${HOME}', '$HOME', '%PATH%', '!x!', '*', '?', '~', '#c', '{lr}', '@{a=1}', '--k=v', '-x', '--', ' lead', 'trail ', 'tab\there'.replace('\t', ' '),
  '日本語 ünï ☃', '‘smart’', '‚low’', 'C:\\my dir\\', '\\\\server\\share dir\\', 'x\\', '', ' ', '"', '""', 'a\'b"c d',
];
const parse = (out) => { const m = /ARGV:(.*)/.exec(out); const e = /ENV:(.*)/.exec(out); return { argv: m && JSON.parse(m[1]), env: e && JSON.parse(e[1]) }; };

ok(T.quotePosix("it's; $(x)") === `'it'\\''s; $(x)'`, 'quotePosix wraps in single quotes and closes/escapes embedded quotes');
ok(T.quotePowerShell("it's ‘x’") === "'it''s ‘‘x’’'", 'quotePowerShell doubles ASCII and typographic single quotes');
ok(T.quoteCmd('a & b | c ^ d') === '"a & b | c ^ d"', 'quoteCmd quotes cmd metacharacters');
for (const bad of ['a"b', '%PATH%', 'x\\', 'a\nb']) { let t = null; try { T.quoteCmd(bad); } catch (e) { t = e; } ok(t?.status === 400, `quoteCmd refuses ${J(bad)}`); }
{ let t = null; try { T.quotePosix('a\0b'); } catch (e) { t = e; } ok(t?.status === 400, 'quotePosix refuses a NUL'); }
{ let t = null; try { T.buildCommand('sh', { exe: 'x', env: { 'A;B': '1' } }); } catch (e) { t = e; } ok(t?.status === 400, 'buildCommand refuses a bad env name'); }

async function shellRoundTrip(label, shell, run) {
  let bad = 0;
  const list = HOSTILE.filter((x) => (shell !== 'cmd' || !/["%]|\\$/.test(x)) && !(WIN && shell === 'sh' && x.startsWith('\\\\'))); // MSYS sh on Windows rewrites a leading \\ itself
  const cmd = T.buildCommand(shell, { exe: 'node', args: [ARGV, ...list], env: { K: `v'al"ue; $(x) \`y\` %Z% ‘q’`, TAG: 'a b' }, cwd: SCRIPTS });
  const r = run(cmd);
  const got = parse(r.stdout);
  const want = list;
  if (!got.argv || J(got.argv) !== J(want)) {
    bad++;
    const g = got.argv || [];
    const i = want.findIndex((x, k) => x !== g[k]);
    console.log(`  ${label} first mismatch at ${i}: want ${J(want[i])} got ${J(g[i])} ${(r.stderr || '').slice(0, 200)}`);
  }
  ok(!bad, `${label}: ${want.length} hostile arguments arrive unchanged`);
  ok(got.env?.K === 'v\'al"ue; $(x) `y` %Z% ‘q’', `${label}: an env value with quotes and $() arrives unchanged`, J(got.env));
  ok(got.env?.TAG === 'a b', `${label}: second env var set`);
  const exit = run(T.buildCommand(shell, { exe: 'node', args: ['-e', 'process.exit(7)'] }));
  ok(exit.status === 7, `${label}: the program's exit code is the job's exit code`, String(exit.status));
}
const hasSh = spawnSync('sh', ['-c', 'echo ok'], { encoding: 'utf8' }).stdout?.trim() === 'ok';
if (hasSh) await shellRoundTrip('sh', 'sh', (c) => spawnSync('sh', ['-c', c], { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*' } }));
else console.log('SKIP sh round trip (no sh on this machine)');
if (WIN) {
  await shellRoundTrip('powershell', 'powershell', (c) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', c], { encoding: 'utf8' }));
  // cmd with its command line passed verbatim (the documented way to use /s). The worker's own cmd path re-escapes quotes
  // and so can't carry quoted words; training therefore only uses cmd when a device has no PowerShell or sh at all.
  const cmdRun = (c) => spawnSync('cmd.exe', ['/d', '/s', '/c', `"${c}"`], { encoding: 'utf8', windowsVerbatimArguments: true });
  {
    const want = ['plain', 'a b', "it's", '; echo x', '& whoami', '&& calc', '| more', '> out.txt', '^caret', '(paren)', '$(whoami)', '日本語 ünï', 'C:\\my dir\\x'];
    const r = cmdRun(T.buildCommand('cmd', { exe: 'node', args: [ARGV, ...want] }));
    const g = parse(r.stdout).argv;
    ok(g && J(g) === J(want), 'cmd: arguments with cmd metacharacters arrive unchanged (no second command runs)', J(g) + (r.stderr || '').slice(0, 100));
    ok(!fs.existsSync(path.join(process.cwd(), 'out.txt')), 'cmd: "> out.txt" did not redirect');
  }
}
// The text itself: user input never appears outside a quoted literal.
{
  const evil = "x'; Remove-Item -Recurse /; '";
  const p = T.buildCommand('powershell', { exe: 'node', args: [evil] });
  ok(p.includes("'x''; Remove-Item -Recurse /; '''"), 'powershell: hostile text stays inside one quoted literal', p);
  const s = T.buildCommand('sh', { exe: 'node', args: [evil] });
  ok(s.includes(`'x'\\''; Remove-Item -Recurse /; '\\'''`), 'sh: hostile text stays inside quoted literals', s);
}

// tokenizer and placeholders
ok(J(T.tokenize('python train.py --name "a b" --x \'c d\' C:\\data\\f.csv')) === J(['python', 'train.py', '--name', 'a b', '--x', 'c d', 'C:\\data\\f.csv']), 'tokenize: quotes group, backslashes stay literal');
ok(J(T.tokenize('say \\"hi\\"')) === J(['say', '"hi"']), 'tokenize: \\" is a literal quote');
for (const bad of ['a && b', 'a ; b', 'a | b', 'a > f', 'a "unclosed', 'a\nb']) { let t = null; try { T.tokenize(bad); } catch (e) { t = e; } ok(t?.status === 400, `tokenize refuses ${J(bad)}`, t?.message); }
ok(J(T.tokenize('a "&&" b')) === J(['a', '&&', 'b']), 'tokenize: an operator inside quotes is just text');
ok(J(T.expandGrid({ a: ['1', '2'], b: ['x', 'y', 'z'] }).map((c) => c.a + c.b)) === J(['1x', '1y', '1z', '2x', '2y', '2z']), 'expandGrid: every combination, first parameter slowest');
{
  const a = T.parseProgressLine('[tether] step=120 epoch=2 loss=0.4312 lr=0.0003 acc=0.91 phase=train');
  ok(a && a.step === 120 && a.loss === 0.4312 && a.lr === 0.0003 && a.phase === 'train', 'progress: key=value pairs, numbers parsed', J(a));
  const b = T.parseProgressLine('\u001b[32m[rank0]: [tether] step=1 loss=1e-4 note="two words"\u001b[0m');
  ok(b && b.loss === 1e-4 && b.note === 'two words', 'progress: prefix, colours, scientific numbers and quoted values', J(b));
  const c = T.parseProgressLine('{"tether": {"step": 5, "loss": 0.1, "ok": true, "name": "x"}}');
  ok(c && c.step === 5 && c.ok === 1 && c.name === 'x', 'progress: JSON line', J(c));
  ok(T.parseProgressLine('Epoch 1/3 loss: 0.5') === null && T.parseProgressLine('{"loss": 1}') === null && T.parseProgressLine('[tether] nothing') === null, 'progress: ordinary lines are ignored');
  const d = T.parseProgressLine('[tether] loss=nan acc=inf step=3');
  ok(d && !('loss' in d && typeof d.loss === 'number') && d.step === 3, 'progress: nan/inf are not numbers', J(d));
}

// ---------- part 2: a real hub and two real workers ----------

let tsDevices = [];
const tsServer = http.createServer((req, res) => {
  const peers = Object.fromEntries(tsDevices.map((d, i) => [`k${i}`, { ID: `n${i}`, HostName: d.name, DNSName: `${d.name}.tail.ts.net.`, OS: 'linux', TailscaleIPs: ['fd7a:115c:a1e0::' + (i + 1), d.ip], Online: true, LastSeen: new Date().toISOString(), UserID: 1 }]));
  res.setHeader('Content-Type', 'application/json');
  res.end(J({ BackendState: 'Running', CurrentTailnet: { Name: 't' }, Self: { ID: 'self', HostName: 'hubpc', DNSName: 'hubpc.tail.ts.net.', OS: 'windows', TailscaleIPs: ['100.64.0.99'], UserID: 1 }, Peer: peers }));
});
await new Promise((r) => tsServer.listen(0, '127.0.0.1', r));
const TS_URL = `http://127.0.0.1:${tsServer.address().port}/status`;

const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') || 'PATH';
const procs = [];
const startHub = () => {
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
    env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: path.join(TMP, 'data'), TETHER_TSNET_STATUS: TS_URL }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.log = ''; p.stdout.on('data', (d) => { p.log += d; }); p.stderr.on('data', (d) => { p.log += d; });
  procs.push(p);
  return p;
};
const startWorker = (name, token) => {
  const p = spawn(process.execPath, [`${APP}/worker/tether-worker.js`, '--hub', BASE, '--token', token, '--name', name], {
    env: { ...process.env, [pathKey]: BIN + path.delimiter + process.env[pathKey] }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.log = ''; p.stdout.on('data', (d) => { p.log += d; }); p.stderr.on('data', (d) => { p.log += d; });
  procs.push(p);
  return p;
};

let cookie = '';
const req = async (method, p, body) => {
  const res = await fetch(BASE + p, { method, headers: { Origin: BASE, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : J(body) });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null) };
};
const getRun = async (id) => (await req('GET', `/api/training/run?id=${id}`)).json;
async function waitRun(id, pred, ms = 60_000, seen = null) {
  const end = Date.now() + ms; let r;
  while (Date.now() < end) { r = await getRun(id); if (seen) seen.push(r.status); if (pred(r)) return r; await sleep(400); }
  return r;
}
const FINAL = (r) => ['done', 'failed', 'cancelled'].includes(r.status);
const out = (j) => j.tail || '';
const argvOf = (j) => parse(out(j)).argv;
const envOf = (j) => parse(out(j)).env;

let hubProc = startHub();
let workerA, workerB;
try {
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/auth/state'); break; } catch { await sleep(300); } }
  ok((await req('GET', '/api/training')).status === 401, 'training needs a session');
  await req('POST', '/api/auth/setup', { passcode: 'training-test-passcode' });

  const wa = (await req('POST', '/api/hub/workers', { name: 'tn-a' })).json;
  const wb = (await req('POST', '/api/hub/workers', { name: 'tn-b' })).json;
  const wc = (await req('POST', '/api/hub/workers', { name: 'tn-ghost' })).json; // never started: stays offline
  workerA = startWorker('tn-a', wa.token); workerB = startWorker('tn-b', wb.token);
  let devs;
  for (let i = 0; i < 120; i++) {
    devs = (await req('GET', '/api/training')).json?.devices || [];
    if (devs.some((d) => d.name === 'tn-a' && d.online) && devs.some((d) => d.name === 'tn-b' && d.online)) break;
    await sleep(500);
  }
  const A = devs.find((d) => d.name === 'tn-a'), B = devs.find((d) => d.name === 'tn-b'), C = devs.find((d) => d.name === 'tn-ghost');
  ok(A?.online && B?.online && C && !C.online, 'two workers online, the third is offline', J(devs));
  ok(Array.isArray((await req('GET', '/api/training')).json.runs), 'GET /api/training lists runs and devices');

  // --- validation: plain messages, nothing starts ---
  const bad = async (body, rx, label) => { const r = await req('POST', '/api/training', body); ok(r.status >= 400 && r.status < 500 && rx.test(r.json?.error || r.json?.message || ''), `refused: ${label}`, J(r)); };
  const base = { name: 't', mode: 'shards', command: `node ${ARGV}`, devices: [A.id] };
  await bad({ ...base, mode: 'nope' }, /mode/i, 'unknown mode');
  await bad({ ...base, devices: [] }, /device/i, 'no devices');
  await bad({ ...base, devices: [C.id] }, /offline/i, 'an offline device');
  await bad({ ...base, devices: [A.id, A.id] }, /twice/i, 'the same device twice');
  await bad({ ...base, command: '' }, /command/i, 'empty command');
  await bad({ ...base, command: 'node a.js; rm -rf /' }, /isn.t allowed|one program/i, 'a shell operator');
  await bad({ ...base, command: 'node a.js | tee x' }, /isn.t allowed/i, 'a pipe');
  await bad({ ...base, command: 'node "a.js' }, /never closed/i, 'an unclosed quote');
  await bad({ ...base, env: 'MASTER_ADDR=1.2.3.4' }, /set by Tethernet/i, 'reserved env var');
  await bad({ ...base, env: 'NOT AN ASSIGNMENT' }, /KEY=value/i, 'bad env line');
  await bad({ ...base, env: 'K=a\u0001b' }, /control/i, 'a control character in a value');
  await bad({ ...base, workdir: 'a\nb' }, /control/i, 'a new line in the folder');
  await bad({ ...base, mode: 'ddp', command: 'node train.js' }, /script like/i, 'ddp with a non-python script');
  await bad({ ...base, mode: 'ddp', command: 'python -m torch.run x' }, /script like/i, 'ddp with python -m');
  await bad({ ...base, mode: 'ddp', command: 'python t.py', master: B.id }, /master has to be one of/i, 'a master outside the devices');
  await bad({ ...base, mode: 'sweep', command: 'node t.js --lr {lr}', grid: {} }, /at least one parameter/i, 'an empty grid');
  await bad({ ...base, mode: 'sweep', command: 'node t.js --lr {lr}', grid: { lr: ['1'], bs: ['2'] } }, /no \{bs\}/i, 'a grid parameter the command does not use');
  await bad({ ...base, mode: 'sweep', command: 'node t.js --lr {lr} --bs {bs}', grid: { lr: ['1'] } }, /no values/i, 'a placeholder without values');
  await bad({ ...base, mode: 'sweep', command: 'node t.js {a} {b} {c}', grid: { a: Array.from({ length: 11 }, (_, i) => i), b: Array.from({ length: 10 }, (_, i) => i), c: ['x', 'y'] } }, /limit is 200/i, 'a grid over 200 combinations');
  await bad({ ...base, mode: 'sweep', command: 'node t.js', grid: { 'lr;x': ['1'] } }, /isn.t a valid parameter name/i, 'a hostile parameter name');
  // Master with no Tailscale address (the fake Tailscale lists nobody yet): plain failure, nothing submitted.
  tsDevices = [];
  await bad({ name: 'm', mode: 'ddp', command: 'python train.py', devices: [A.id, B.id], master: A.id }, /Tailscale address/i, 'a master with no known Tailscale address');
  ok(((await req('GET', '/api/training')).json.runs || []).length === 0, 'nothing was started by any refused request');
  tsDevices = [{ name: 'tn-a', ip: '100.64.0.1' }, { name: 'TN-B', ip: '100.64.0.2' }];
  await sleep(5500); // the hub caches Tailscale status for 5 s

  // --- ddp ---
  const seen = [];
  let r = (await req('POST', '/api/training', { name: 'ddp run', mode: 'ddp', command: 'python -u train.py --epochs 3 --tag "x y"', devices: [A.id, B.id], master: B.id, port: 29511, procsPerNode: 2, env: 'FAKE_SLEEP=2500\nTAG=ta\'g "q"; $(x)\nK=1', timeoutS: 120 }));
  ok(r.status === 200 && r.json.mode === 'ddp', 'ddp: run created', J(r.json));
  let run = r.json; const id1 = run.id;
  ok(run.status === 'waiting', 'ddp: starts as "waiting" until every device has joined', run.status);
  ok(run.jobs.length === 2 && run.jobs[0].worker === B.id && run.jobs[0].rank === 0 && run.jobs[1].worker === A.id && run.jobs[1].rank === 1, 'ddp: the master is rank 0, the other device rank 1', J(run.jobs.map((j) => [j.name, j.rank])));
  ok(run.masterHost === '100.64.0.2', 'ddp: master address comes from Tailscale (matched by name, IPv4 preferred)', run.masterHost);
  ok(run.jobs.every((j) => j.shell === (WIN ? 'powershell' : 'sh')), 'ddp: each device gets its own shell', J(run.jobs.map((j) => j.shell)));
  run = await waitRun(id1, FINAL, 90_000, seen);
  ok(run.status === 'done', 'ddp: finishes as done', `${run.status} ${run.note} ${J(run.jobs.map((j) => [j.status, j.exit, out(j).slice(-200)]))}`);
  ok(seen.includes('running'), 'ddp: went through "running"', J([...new Set(seen)]));
  for (const j of run.jobs) {
    const a = argvOf(j), e = envOf(j);
    ok(a && a[0] === `--nnodes=2` && a[1] === `--node_rank=${j.rank}` && a[2] === '--nproc_per_node=2' && a[3] === '--rdzv_backend=c10d', `ddp rank ${j.rank}: torchrun topology flags`, J(a));
    ok(a && a[4] === '--rdzv_endpoint=100.64.0.2:29511' && a[5] === `--rdzv_id=${id1}`, `ddp rank ${j.rank}: rendezvous endpoint is the master and the run id`, J(a));
    ok(a && J(a.slice(6)) === J(['train.py', '--epochs', '3', '--tag', 'x y']), `ddp rank ${j.rank}: the script and its quoted arguments follow`, J(a));
    ok(e && e.MASTER_ADDR === '100.64.0.2' && e.MASTER_PORT === '29511' && e.WORLD_SIZE === '4' && e.NODE_RANK === String(j.rank) && e.TETHER_RUN_ID === id1 && e.TETHER_NNODES === '2', `ddp rank ${j.rank}: env MASTER_ADDR/PORT, WORLD_SIZE (nodes x procs), NODE_RANK, run id`, J(e));
    ok(e && e.TAG === 'ta\'g "q"; $(x)' && e.K === '1', `ddp rank ${j.rank}: user env passes through quoting unchanged`, J(e));
    ok(j.latest && j.latest.loss === 0.25 && j.latest.acc === 0.91 && j.latest.step === 3, `ddp rank ${j.rank}: latest values merge key=value and JSON lines`, J(j.latest));
    ok(j.series.length === 3 && J(j.series.map((p) => p.step)) === J([1, 2, 3]) && j.series[0].loss === 0.9, `ddp rank ${j.rank}: metric series has all three points`, J(j.series));
  }
  ok(run.metrics[A.id]?.series.length === 3 && run.metrics[B.id]?.latest?.loss === 0.25, 'ddp: metrics are exposed per device');
  ok(/rank=1/.test(J(run.jobs[1].series[0] ?? {})) === false && run.jobs[1].latest.rank === 1, 'ddp: non-numeric/extra keys are kept in latest');

  // ddp with an explicit master address and one device
  r = await req('POST', '/api/training', { name: 'ddp one', mode: 'ddp', command: 'train.py', devices: [A.id], masterHost: '10.1.2.3', port: 29520, procsPerNode: 'gpu' });
  ok(r.status === 200 && r.json.masterHost === '10.1.2.3', 'ddp: an explicit master address overrides Tailscale', J(r.json));
  { const j = await waitRun(r.json.id, FINAL, 60_000); const a = argvOf(j.jobs[0]); ok(j.status === 'done' && a && a[0] === '--nnodes=1' && a[2] === '--nproc_per_node=gpu' && a[4] === '--rdzv_endpoint=10.1.2.3:29520' && a[6] === 'train.py', 'ddp: a bare script path works and nproc "gpu" passes through', J(a)); }
  r = await req('POST', '/api/training', { name: 'bad host', mode: 'ddp', command: 'train.py', devices: [A.id], masterHost: '1.2.3.4; calc' });
  ok(r.status === 400 && /master address/i.test(r.json?.error || ''), 'ddp: a hostile master address is refused', J(r));

  // ddp failure: one rank dies, the others are stopped
  r = await req('POST', '/api/training', { name: 'ddp fail', mode: 'ddp', command: 'python t.py', devices: [A.id, B.id], master: A.id, env: 'FAKE_SLEEP=40000\nFAKE_FAIL_RANK=1' });
  { const j = await waitRun(r.json.id, FINAL, 90_000);
    ok(j.status === 'failed' && j.jobs[1].status === 'failed' && j.jobs[1].exit === 3 && ['cancelled', 'failed'].includes(j.jobs[0].status) && /stopped too/.test(j.note), 'ddp: when one device fails the others are stopped and the run is "failed"', `${j.status} ${j.note} ${J(j.jobs.map((x) => [x.status, x.exit]))}`); }

  // --- shards ---
  r = await req('POST', '/api/training', { name: 'shards', mode: 'shards', command: `node "${TRAIN}" --shard $TETHER_SHARD --of {shards} --run %TETHER_RUN_ID% --lr 0.5`, devices: [B.id, A.id], env: 'FAKE_SLEEP=300' });
  ok(r.status === 200, 'shards: run created', J(r.json));
  run = await waitRun(r.json.id, FINAL, 60_000);
  ok(run.status === 'done' && run.jobs.length === 2, 'shards: one job per device, all done', `${run.status} ${J(run.jobs.map((j) => out(j).slice(-150)))}`);
  for (const j of run.jobs) {
    const a = argvOf(j), e = envOf(j);
    ok(a && J(a) === J(['--shard', String(j.rank), '--of', '2', '--run', run.id, '--lr', '0.5']), `shards ${j.rank}: $TETHER_SHARD, {shards} and %TETHER_RUN_ID% are filled in`, J(a));
    ok(e && e.TETHER_SHARD === String(j.rank) && e.TETHER_SHARDS === '2', `shards ${j.rank}: TETHER_SHARD / TETHER_SHARDS env`, J(e));
  }
  ok(run.jobs[0].worker === B.id && run.jobs[1].worker === A.id, 'shards: shard numbers follow the order of the chosen devices');

  // --- sweep: hostile values, grid, round-robin, one at a time per device ---
  const HOST1 = 'x\'y"z; & $(id) `t` %PATH% $env:USERNAME ‘q’ 日本';
  const HOST2 = 'C:\\my dir\\';
  const grid = { lr: ['0.1', '0.01'], tag: [HOST1, HOST2] };
  const samples = [];
  r = await req('POST', '/api/training', { name: 'sweep', mode: 'sweep', command: `node "${TRAIN}" --lr {lr} --tag {tag} --n {trial}`, devices: [A.id, B.id], grid, env: 'FAKE_SLEEP=1500', metric: 'loss', goal: 'min' });
  ok(r.status === 200 && r.json.jobs.length === 4, 'sweep: 2 x 2 grid makes 4 runs', J(r.json));
  const sid = r.json.id;
  ok(J(r.json.jobs.map((j) => j.params)) === J([{ lr: '0.1', tag: HOST1 }, { lr: '0.1', tag: HOST2 }, { lr: '0.01', tag: HOST1 }, { lr: '0.01', tag: HOST2 }]), 'sweep: grid expanded in order');
  run = await waitRun(sid, (x) => {
    for (const w of [A.id, B.id]) samples.push(x.jobs.filter((j) => j.worker === w && ['queued', 'running'].includes(j.status)).length);
    return FINAL(x);
  }, 120_000);
  ok(run.status === 'done', 'sweep: all trials finish', `${run.status} ${run.note} ${J(run.jobs.map((j) => [j.status, out(j).slice(-120)]))}`);
  ok(Math.max(...samples) <= 1, 'sweep: never more than one trial at a time on a device', `max ${Math.max(...samples)}`);
  ok(run.jobs[0].worker !== run.jobs[1].worker, 'sweep: the first two trials go to different devices (round-robin)', J(run.jobs.map((j) => j.name)));
  const perDev = {}; for (const j of run.jobs) perDev[j.name] = (perDev[j.name] || 0) + 1;
  ok(perDev['tn-a'] >= 1 && perDev['tn-b'] >= 1, 'sweep: both devices take trials (a free device always gets the next one)', J(perDev));
  run.jobs.forEach((j, i) => {
    const a = argvOf(j);
    ok(a && J(a) === J(['--lr', j.params.lr, '--tag', j.params.tag, '--n', String(i)]), `sweep trial ${i}: hostile value arrives as one exact argument`, J(a));
    ok(j.latest && j.latest.loss === Number(j.params.lr) * 10, `sweep trial ${i}: last reported loss recorded`, J(j.latest));
  });
  ok(run.best && run.best.index === 2 && Math.abs(run.best.value - 0.1) < 1e-9, 'sweep: best trial = lowest loss', J(run.best));
  ok(envOf(run.jobs[3]).TETHER_TRIAL === '3' && envOf(run.jobs[3]).TETHER_TRIALS === '4', 'sweep: TETHER_TRIAL / TETHER_TRIALS env');

  // --- stop, status transitions, delete ---
  r = await req('POST', '/api/training', { name: 'to stop', mode: 'sweep', command: `node "${TRAIN}" --lr {lr}`, devices: [A.id, B.id], grid: { lr: ['1', '2', '3', '4'] }, env: 'FAKE_SLEEP=60000' });
  const stopId = r.json.id;
  run = await waitRun(stopId, (x) => x.jobs.filter((j) => j.status === 'running').length === 2, 60_000);
  ok(run.status === 'running' && run.jobs.filter((j) => j.status === 'running').length === 2 && run.jobs.filter((j) => j.status === 'pending').length === 2, 'stop: two trials running, two waiting for a free device', J(run.jobs.map((j) => j.status)));
  const del1 = await req('POST', '/api/training/delete', { id: stopId });
  ok(del1.status === 409, 'a running run cannot be deleted', J(del1));
  const sr = await req('POST', '/api/training/stop', { id: stopId });
  ok(sr.status === 200 && ['stopping', 'cancelled'].includes(sr.json.status), 'stop: run goes to "stopping"', J(sr.json?.status));
  run = await waitRun(stopId, FINAL, 40_000);
  ok(run.status === 'cancelled' && run.jobs.every((j) => j.status === 'cancelled'), 'stop: everything ends up cancelled (running ones killed, waiting ones never started)', J(run.jobs.map((j) => j.status)));
  ok((await req('POST', '/api/training/stop', { id: stopId })).status === 409, 'stopping a finished run says so');
  ok((await req('POST', '/api/training/stop', { id: 'nope' })).status === 404, 'stopping an unknown run is 404');
  const del2 = await req('POST', '/api/training/delete', { id: stopId });
  ok(del2.status === 200 && !(await req('GET', '/api/training')).json.runs.some((x) => x.id === stopId), 'a finished run can be deleted');

  // --- preflight ---
  r = await req('POST', '/api/training/preflight', { devices: [A.id, B.id] });
  ok(r.status === 200 && r.json.results.length === 2, 'preflight: one check per device', J(r.json));
  let pf = r.json; const pend = Date.now() + 60_000;
  while (!pf.done && Date.now() < pend) { await sleep(500); pf = (await req('GET', `/api/training/preflight?id=${r.json.id}`)).json; }
  ok(pf.done && pf.results.every((x) => x.state === 'done'), 'preflight: every device answered', J(pf));
  ok(pf.results.every((x) => typeof x.python === 'boolean' && typeof x.torchrun === 'boolean' && typeof x.nvidiaSmi === 'boolean' && x.host), 'preflight: reports python, torchrun, nvidia-smi and the host name', J(pf.results[0]));
  ok(pf.results.find((x) => x.name === 'tn-a').address === '100.64.0.1', 'preflight: reports the device\'s Tailscale address');
  ok(pf.results.every((x) => x.torchrun === true), 'preflight: finds the (fake) torchrun on the device PATH', J(pf.results.map((x) => x.torchrun)));
  ok((await req('POST', '/api/training/preflight', { devices: [C.id] })).status === 400, 'preflight: refuses an offline device');

  // --- persistence across a hub restart ---
  const before = (await req('GET', '/api/training')).json.runs.map((x) => `${x.id}:${x.status}`).sort();
  const seriesBefore = (await getRun(id1)).jobs[0].series.length;
  workerA.kill(); workerB.kill();
  hubProc.kill(); await sleep(1500);
  hubProc = startHub();
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/auth/state'); break; } catch { await sleep(300); } }
  cookie = '';
  await req('POST', '/api/auth/login', { passcode: 'training-test-passcode' });
  const after = (await req('GET', '/api/training')).json.runs.map((x) => `${x.id}:${x.status}`).sort();
  ok(before.length >= 5 && J(before) === J(after), 'persistence: runs and their statuses survive a hub restart', `${J(before)} vs ${J(after)}`);
  const again = await getRun(id1);
  ok(again.status === 'done' && again.jobs[0].series.length === seriesBefore && again.jobs[0].latest.loss === 0.25 && again.spec?.mode === 'ddp', 'persistence: metrics and the original settings are kept', J(again.jobs[0].latest));
} catch (e) { ok(false, 'unexpected error', e.stack); }
finally {
  for (const p of procs) { try { p.kill(); } catch { /* gone */ } }
  tsServer.close();
  if (fails) { for (const p of procs) console.log((p.log || '').slice(-1200)); }
  console.log(fails ? `${fails} failed` : 'all training checks passed');
  process.exit(fails ? 1 : 0);
}
