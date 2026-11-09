import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'core');
const P1 = 7791, P2 = 7792;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };
const procs = [];

function start(port, dataDir, env = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
    env: { ...process.env, TETHER_PORT: String(port), TETHER_DATA: dataDir, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.log = '';
  p.stdout.on('data', (d) => { p.log += d; }); p.stderr.on('data', (d) => { p.log += d; });
  procs.push(p);
  return p;
}
async function up(port) { for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${port}/api/auth/state`); return; } catch { await sleep(300); } } throw new Error('server did not start'); }

function client(port) {
  const base = `http://127.0.0.1:${port}`;
  let cookie = '';
  const c = {
    async req(method, p, body, headers = {}) {
      const init = { method, headers: { Origin: base, ...(cookie ? { Cookie: cookie } : {}), ...headers } };
      if (body !== undefined) { init.body = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body); if (!init.headers['Content-Type']) init.headers['Content-Type'] = 'application/json'; }
      const res = await fetch(base + p, init);
      const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      const ct = res.headers.get('content-type') || '';
      return { status: res.status, headers: res.headers, json: ct.includes('json') ? await res.json() : null, buf: ct.includes('json') ? null : Buffer.from(await res.arrayBuffer()) };
    },
    get: (p) => c.req('GET', p), post: (p, b) => c.req('POST', p, b),
    put: (p, b) => c.req('PUT', p, b, { 'Content-Type': 'application/octet-stream' }),
  };
  return c;
}
async function waitFor(fn, ms, step = 500) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); } return null; }
const jobDone = (c, id, ms = 30000) => waitFor(async () => { const j = (await c.get(`/api/hub/job?id=${id}`)).json; return ['done', 'failed', 'cancelled'].includes(j.status) ? j : null; }, ms);

try {
  // ---------- primary ----------
  fs.rmSync(TMP, { recursive: true, force: true });
  const d1 = path.join(TMP, 'p1');
  let p1 = start(P1, d1, { TETHER_REASSIGN_MS: '3000' }); await up(P1);
  const a = client(P1);
  ok((await a.post('/api/auth/setup', { passcode: 'test-passcode-1' })).status === 200, 'passcode setup');

  // files
  const body = Buffer.from('hello tether files '.repeat(1000));
  let r = await a.put('/api/files/upload?root=files&path=&name=' + encodeURIComponent('note.txt'), body);
  ok(r.status === 200 && r.json.size === body.length, 'upload file', JSON.stringify(r.json));
  r = await a.put('/api/files/upload?root=files&path=&name=note.txt', body);
  ok(r.json?.name === 'note (1).txt', 'duplicate name gets (1)', JSON.stringify(r.json));
  r = await a.get('/api/files/list?root=files&path=');
  ok(r.json.entries.map((e) => e.name).join() === 'note (1).txt,note.txt', 'list shows both files', JSON.stringify(r.json));
  r = await a.req('GET', '/api/files/download?root=files&path=note.txt', undefined, { Range: 'bytes=0-9' });
  ok(r.status === 206 && r.buf.toString() === 'hello teth', 'range download', `${r.status} ${r.buf}`);
  r = await a.get('/api/files/download?root=files&path=note.txt');
  ok(r.status === 200 && r.buf.equals(body), 'full download matches');
  ok((await a.post('/api/files/mkdir', { root: 'files', path: '', name: 'Trips' })).status === 200, 'mkdir');
  ok((await a.post('/api/files/rename', { root: 'files', path: 'Trips', name: 'Holidays' })).status === 200, 'rename');
  ok((await a.get('/api/files/list?root=files&path=../')).status === 400, 'path traversal blocked');
  ok((await a.get('/api/files/list?root=files&path=..%2F..%2F')).status === 400, 'encoded traversal blocked');
  ok((await a.put('/api/files/upload?root=files&path=&name=' + encodeURIComponent('..\\evil.txt'), 'x')).status === 400, 'bad file name blocked');
  ok((await a.put('/api/files/upload?root=backups&path=&name=x.txt', 'x')).status === 403, 'backups root read-only');
  r = await a.post('/api/files/delete', { root: 'files', path: 'note (1).txt' });
  ok(r.status === 200 && r.json.trashed, 'delete moves to trash');
  ok(!fs.existsSync(path.join(d1, 'files', 'note (1).txt')) && fs.readdirSync(path.join(d1, 'trash')).length === 1, 'file is in trash');

  // backup
  const files = [{ key: 'IMG_1.jpg|100|1700000000000', size: 100 }, { key: 'IMG_2.jpg|200|1700000100000', size: 200 }];
  r = await a.post('/api/backup/check', { files });
  ok(r.json.missing.length === 2, 'backup: both missing at first', JSON.stringify(r.json));
  const dev = r.json.device;
  r = await a.put(`/api/backup/upload?key=${encodeURIComponent(files[0].key)}&name=IMG_1.jpg&modified=1700000000000`, Buffer.alloc(100, 7));
  ok(r.status === 200 && r.json.size === 100, 'backup upload', JSON.stringify(r.json));
  r = await a.post('/api/backup/check', { files });
  ok(r.json.missing.length === 1 && r.json.missing[0] === files[1].key, 'backup: only second still missing');
  r = await a.put(`/api/backup/upload?key=${encodeURIComponent('copy.jpg|100|1700000999999')}&name=copy.jpg&modified=1700000999999`, Buffer.alloc(100, 7));
  ok(r.json.duplicate === true, 'backup: same bytes under another key are deduped', JSON.stringify(r.json));
  r = await a.put(`/api/backup/upload?key=${encodeURIComponent(files[0].key)}&name=IMG_1.jpg&modified=1700000000000`, Buffer.alloc(100, 9));
  ok(r.json.skipped === true, 'backup: re-upload of known key skipped');
  const stored = path.join(d1, 'backups', dev, '2023-11', 'IMG_1.jpg');
  ok(fs.existsSync(stored), 'backup stored under device/year-month', stored);
  r = await a.get('/api/backup/summary');
  ok(r.json.devices[0]?.files === 2, 'backup summary counts 2 entries', JSON.stringify(r.json));

  // hub: local worker + jobs
  const online = await waitFor(async () => (await a.get('/api/hub/status')).json.workers.find((w) => w.online), 20000);
  ok(!!online, 'local worker comes online', 'never online');
  const status = (await a.get('/api/hub/status')).json;
  const key = status.syncKey;
  let j = await jobDone(a, (await a.post('/api/hub/jobs', { command: 'echo hello-from-job', shell: 'auto' })).json.id);
  ok(j?.status === 'done' && /hello-from-job/.test(j.output), 'job runs and captures output', JSON.stringify(j));
  j = await jobDone(a, (await a.post('/api/hub/jobs', { command: 'exit 3', shell: 'cmd' })).json.id);
  ok(j?.status === 'failed' && j.exit_code === 3, 'failing job reports exit code', JSON.stringify(j));
  let longId = (await a.post('/api/hub/jobs', { command: 'Start-Sleep 60; echo late', shell: 'powershell' })).json.id;
  await waitFor(async () => (await a.get(`/api/hub/job?id=${longId}`)).json.status === 'running', 15000);
  await a.post('/api/hub/jobs/cancel', { id: longId });
  j = await jobDone(a, longId, 20000);
  ok(j?.status === 'cancelled', 'running job can be cancelled', JSON.stringify(j));
  longId = (await a.post('/api/hub/jobs', { command: 'Start-Sleep 60', shell: 'powershell', timeout_s: 5 })).json.id;
  j = await jobDone(a, longId, 25000);
  ok(j?.status === 'failed' && /time limit/.test(j.output), 'job past its time limit is stopped', JSON.stringify(j));
  ok((await a.post('/api/hub/jobs', { command: '   ' })).status === 400, 'empty command rejected');

  // external worker with both hubs listed
  const w = (await a.post('/api/hub/workers', { name: 'phone-sim' })).json;
  const worker = spawn(process.execPath, [`${APP}/worker/tether-worker.js`, '--hub', `http://127.0.0.1:${P1},http://127.0.0.1:${P2}`, '--token', w.token, '--name', 'phone-sim'], { stdio: ['ignore', 'pipe', 'pipe'] });
  worker.log = ''; worker.stdout.on('data', (d) => (worker.log += d)); worker.stderr.on('data', (d) => (worker.log += d)); procs.push(worker);
  const wOnline = await waitFor(async () => (await a.get('/api/hub/status')).json.workers.find((x) => x.id === w.id && x.online), 15000);
  ok(!!wOnline, 'external worker connects with its token', worker.log);
  j = await jobDone(a, (await a.post('/api/hub/jobs', { command: 'echo targeted', target: w.id, shell: 'auto' })).json.id);
  ok(j?.status === 'done' && j.worker_id === w.id, 'job targeted to a chosen device runs there', JSON.stringify(j));
  const badWorker = spawn(process.execPath, [`${APP}/worker/tether-worker.js`, '--hub', `http://127.0.0.1:${P1}`, '--token', 'tw_wrong'], { stdio: 'ignore' });
  const code = await new Promise((res) => badWorker.on('exit', res));
  ok(code === 3, 'worker with a bad token is refused and exits', `exit ${code}`);

  // worker routes without a token
  ok((await a.req('POST', '/api/worker/poll', {}, { Cookie: '' })).status === 401, 'worker poll without token is refused');
  ok((await client(P1).req('GET', '/api/hub/snapshot')).status === 401, 'snapshot without hub key is refused');

  // ---------- distributed tasks ----------
  const wl = () => a.get('/api/hub/status').then((r) => r.json.workers);
  const profiled = await waitFor(async () => { const ws = await wl(); return ws.filter((x) => x.profile && x.online).length >= 2 ? ws : null; }, 40000, 1000);
  ok(!!profiled, 'both workers benchmarked themselves', JSON.stringify(await wl()));
  const local = profiled?.find((x) => x.local), phone = profiled?.find((x) => x.id === w.id);
  ok(local?.profile.cores > 0 && local.profile.mt > 0 && local.profile.memTotal > 0, 'profile has cores, speed and memory', JSON.stringify(local?.profile));
  ok(local?.profile.st > 0 && local.profile.mt >= local.profile.st, 'multi-core speed is at least single-core speed', JSON.stringify(local?.profile));

  let rec = (await a.post('/api/tasks/recommend', { kind: 'cpu', shell: 'powershell', command: 'echo recommend-me' })).json;
  ok(rec.devices.length >= 1 && rec.devices.reduce((s, d) => s + d.pct, 0) === 100, 'recommendation sums to 100%', JSON.stringify(rec));
  ok(rec.devices.every((d) => d.reasons.length >= 2), 'recommendation explains each device');
  rec = (await a.post('/api/tasks/recommend', { kind: 'memory', bytes: 10 * 1024 ** 4 })).json;
  ok(rec.notes.some((n) => /doesn.t fit/.test(n)), 'huge data warns that it does not fit memory', JSON.stringify(rec.notes));

  const split = [{ worker: local.id, pct: 70 }, { worker: phone.id, pct: 30 }];
  const sleepy = 'Start-Sleep 1; Write-Output "items {start}-{end} shard {index}/{count} env $env:TETHER_START-$env:TETHER_END n=$env:TETHER_ITEMS"';
  let t = (await a.post('/api/tasks', { title: 'range', command: sleepy, shell: 'powershell', mode: 'range', start: 0, end: 100, split })).json;
  ok(t.shards === 2 && t.items === 100, 'range task creates one share per device', JSON.stringify(t));
  const doneTask = (id, ms = 60000) => waitFor(async () => { const x = (await a.get(`/api/tasks/get?id=${id}`)).json; const l = (await a.get('/api/tasks')).json.tasks.find((q) => q.id === id); return ['done', 'failed', 'cancelled'].includes(l.status) ? { ...x, status: l.status } : null; }, ms, 700);
  let td = await doneTask(t.id);
  ok(td?.status === 'done', 'range task completes', JSON.stringify(td?.shards));
  ok(td.shards.map((s) => `${s.start}-${s.end}:${s.items}`).join() === '0-70:70,70-100:30', 'shares are 70% and 30% of the range, contiguous', JSON.stringify(td.shards));
  ok(td.shards[0].device === local.name && td.shards[1].device === phone.name, 'each share ran on its device', JSON.stringify(td.shards.map((s) => s.device)));
  let out = (await a.get(`/api/tasks/output?id=${t.id}`)).json.output;
  ok(/items 0-70 shard 0\/2 env 0-70 n=70/.test(out) && /items 70-100 shard 1\/2 env 70-100 n=30/.test(out), 'placeholders and env vars carry each share’s range', out);
  ok(out.indexOf('Share 1 of 2') < out.indexOf('Share 2 of 2'), 'combined output is in share order');

  rec = (await a.post('/api/tasks/recommend', { kind: 'cpu', shell: 'powershell', command: sleepy })).json;
  ok(rec.known >= 2 && ['previous runs', 'mixed'].includes(rec.basis), 'engine learns from the earlier run', JSON.stringify({ k: rec.known, b: rec.basis }));

  const lines = Array.from({ length: 10 }, (_, i) => `row${i}`).join('\n');
  t = (await a.post('/api/tasks', { title: 'lines', command: '(Get-Content $env:TETHER_INPUT).Count; (Get-Content "{input}")[0]', shell: 'powershell', mode: 'lines', lines, split: [{ worker: local.id, pct: 60 }, { worker: phone.id, pct: 40 }] })).json;
  td = await doneTask(t.id);
  out = (await a.get(`/api/tasks/output?id=${t.id}`)).json.output;
  ok(td?.status === 'done' && td.shards.map((s) => s.items).join() === '6,4', 'data lines are split 6 and 4', JSON.stringify(td?.shards));
  ok(/\n6\r?\nrow0/.test(out) && /\n4\r?\nrow6/.test(out), 'each device received only its own lines', out);

  ok((await a.post('/api/tasks', { command: 'echo x', mode: 'none', split: [{ worker: local.id, pct: 50 }, { worker: phone.id, pct: 40 }] })).status === 400, 'shares not adding to 100% are rejected');
  ok((await a.post('/api/tasks', { command: 'echo x', mode: 'none', split: [{ worker: 'nope', pct: 100 }] })).status === 404, 'unknown device is rejected');
  ok((await a.post('/api/tasks', { command: 'echo x', mode: 'range', start: 5, end: 5, split: [{ worker: local.id, pct: 100 }] })).status === 400, 'empty range is rejected');
  ok((await a.post('/api/tasks', { command: 'echo x', mode: 'lines', lines: '', split: [{ worker: local.id, pct: 100 }] })).status === 400, 'empty data is rejected');

  t = (await a.post('/api/tasks', { title: 'long', command: 'Start-Sleep 60', shell: 'powershell', mode: 'none', split })).json;
  await waitFor(async () => (await a.get('/api/tasks')).json.tasks.find((q) => q.id === t.id)?.counts.running === 2, 20000, 500);
  await a.post('/api/tasks/cancel', { id: t.id });
  td = await doneTask(t.id, 30000);
  ok(td?.status === 'cancelled', 'whole task can be cancelled', JSON.stringify(td?.shards?.map((s) => s.status)));

  t = (await a.post('/api/tasks', { title: 'bad', command: 'exit 1', shell: 'powershell', mode: 'none', split })).json;
  td = await doneTask(t.id);
  ok(td?.status === 'failed', 'failing shares fail the task');
  const rt = (await a.post('/api/tasks/retry', { id: t.id })).json;
  ok(rt.retried === 2, 'retry re-queues the failed shares', JSON.stringify(rt));
  td = await doneTask(t.id);
  ok(td?.status === 'failed', 'retried shares ran again');
  ok((await a.post('/api/tasks/delete', { id: t.id })).status === 200, 'finished task can be removed');

  // A share assigned to a device that never shows up is handed to the others.
  const ghost = (await a.post('/api/hub/workers', { name: 'ghost' })).json;
  t = (await a.post('/api/tasks', { title: 'ghost', command: 'Write-Output "ran {index}"', shell: 'powershell', mode: 'range', start: 0, end: 30,
    split: [{ worker: local.id, pct: 50 }, { worker: ghost.id, pct: 50 }] })).json;
  td = await doneTask(t.id, 70000);
  ok(td?.status === 'done' && td.shards.every((s) => s.status === 'done'), 'share stuck on an offline device is reassigned and completes', JSON.stringify(td?.shards));
  ok(td.shards.find((s) => s.index === 1)?.moved === true, 'the moved share is marked as moved');
  ok(td.shards.find((s) => s.index === 1)?.device !== 'ghost', 'it did not run on the ghost');

  // ---------- standby + failover ----------
  const d2 = path.join(TMP, 'p2');
  const p2 = start(P2, d2, { TETHER_HUB_PRIMARY: `http://127.0.0.1:${P1}`, TETHER_HUB_KEY: key }); await up(P2);
  const b = client(P2);
  ok(await waitFor(async () => (await b.get('/api/auth/state')).json.hasPasscode, 20000, 1000), 'standby received the passcode');
  ok((await b.post('/api/auth/login', { passcode: 'test-passcode-1' })).status === 200, 'same passcode works on standby');
  ok(await waitFor(async () => (await b.get('/api/hub/status')).json.lastSync, 20000, 1000) !== null, 'standby syncs from primary');
  ok((await b.post('/api/hub/jobs', { command: 'echo x' })).status === 409, 'standby refuses jobs while primary is up');
  ok((await b.get('/api/hub/status')).json.workers.some((x) => x.name === 'phone-sim'), 'standby has the worker list');
  ok((await b.get('/api/tasks')).json.tasks.some((q) => q.title === 'range' && q.status === 'done'), 'standby mirrors finished tasks');
  ok((await b.get('/api/hub/status')).json.workers.some((x) => x.profile?.mt > 0), 'standby mirrors device profiles');

  console.log('-- killing primary --');
  p1.kill();
  const took = await waitFor(async () => (await b.get('/api/hub/status')).json.active, 60000, 1000);
  ok(!!took, 'standby takes over after primary dies');
  const failJob = (await b.post('/api/hub/jobs', { command: 'echo from-standby', target: w.id })).json;
  ok(!!failJob.id, 'standby accepts jobs once active', JSON.stringify(failJob));
  j = await jobDone(b, failJob.id, 30000);
  ok(j?.status === 'done' && /from-standby/.test(j.output) && j.worker_id === w.id, 'external worker fails over to the standby and runs the job', JSON.stringify(j) + '\n' + worker.log);

  console.log('-- restarting primary --');
  p1 = start(P1, d1, {}); await up(P1);
  const a2 = client(P1); await a2.post('/api/auth/login', { passcode: 'test-passcode-1' });
  const stood = await waitFor(async () => !(await b.get('/api/hub/status')).json.active, 40000, 1000);
  ok(!!stood, 'standby stands down when primary returns');
  const merged = await waitFor(async () => { const r2 = await a2.get(`/api/hub/job?id=${failJob.id}`); return r2.status === 200 ? r2.json : null; }, 20000, 1000);
  ok(merged?.status === 'done', 'primary received the job that ran while it was away', JSON.stringify(merged));
} catch (e) {
  console.log('ERROR', e.stack || e); fails++;
} finally {
  for (const p of procs) { try { p.kill(); } catch {} }
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  setTimeout(() => process.exit(fails ? 1 : 0), 500);
}
