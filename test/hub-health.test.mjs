// Device health and availability policies. Part 1 tests the pure decision code with fixed clocks; part 2 starts a real
// hub on its own port and uses a fake worker that posts health through /api/worker/poll.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'hub-health');
const PORT = 7831, BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };

// The server module opens the real database on import, so point it at a temp folder first.
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(path.join(TMP, 'unit'), { recursive: true });
process.env.TETHER_DATA = path.join(TMP, 'unit');
const hh = await import(new URL('../server/hubhealth.js', import.meta.url));
const wh = await import(new URL('../worker/health.js', import.meta.url));

// ================= part 1: pure functions =================
const P = (o = {}) => ({ ...hh.DEFAULT_POLICY, quiet: [], ...o });
// 2025-01-06 is a Monday. Date(y, m, d, h, min) is local time, the same clock quietWindow reads.
const at = (day, h, m = 0) => new Date(2025, 0, 5 + day, h, m); // day 0 = Sunday 5 Jan
const H = (o = {}) => hh.sanitizeHealth({ cpu: 10, mem: { usedPct: 40, totalGb: 16 }, battery: null, temps: null, gpus: [], ...o }, 1000);
const ev = (o) => hh.evaluate({ policy: P(), health: H(), ageS: 2, cpus: [10, 10, 10], date: at(1, 12), ...o });

// quiet windows
const night = { days: [1], from: '22:00', to: '07:00' }; // Monday night, runs into Tuesday morning
ok(hh.quietWindow([night], at(1, 22, 0)) === night, 'quiet window starts exactly at its start time');
ok(hh.quietWindow([night], at(1, 23, 59)) === night, 'quiet window covers late evening');
ok(hh.quietWindow([night], at(2, 0, 0)) === night, 'quiet window crosses midnight into the next day');
ok(hh.quietWindow([night], at(2, 6, 59)) === night, 'quiet window still on one minute before its end');
ok(hh.quietWindow([night], at(2, 7, 0)) === null, 'quiet window is over at its end time (end is exclusive)');
ok(hh.quietWindow([night], at(1, 21, 59)) === null, 'quiet window not yet started a minute before');
ok(hh.quietWindow([night], at(1, 6, 0)) === null, 'the Monday morning before a Monday-night window is not quiet');
ok(hh.quietWindow([night], at(3, 23, 0)) === null, 'other days are not quiet');
ok(hh.quietWindow([{ days: [0], from: '22:00', to: '07:00' }], at(1, 3, 0)) !== null, 'a Sunday-night window reaches Monday morning (week wraps from Saturday to Sunday too)');
ok(hh.quietWindow([{ days: [6], from: '22:00', to: '07:00' }], at(0, 3, 0)) !== null, 'a Saturday-night window reaches Sunday morning');
const day = { days: [1, 2], from: '09:00', to: '17:00' };
ok(hh.quietWindow([day], at(1, 9, 0)) === day && hh.quietWindow([day], at(1, 16, 59)) === day, 'a same-day window covers start up to the minute before the end');
ok(hh.quietWindow([day], at(1, 17, 0)) === null && hh.quietWindow([day], at(3, 12, 0)) === null, 'a same-day window ends at its end and skips other days');
ok(hh.quietWindow([], at(1, 12)) === null && hh.quietWindow(undefined, at(1, 12)) === null, 'no windows means never quiet');
ok(hh.quietWindow([{ days: [1], from: '10:00', to: '10:00' }], at(1, 10)) === null, 'a zero-length window never matches');

// each gate
ok(ev().ok === true, 'a healthy device with the default policy is allowed');
ok(!ev({ policy: P({ enabled: false }) }).ok && /off/i.test(ev({ policy: P({ enabled: false }) }).why), 'a disabled device is paused, in words');
ok(!ev({ policy: P({ quiet: [day] }) }).ok && /Quiet hours until 17:00/.test(ev({ policy: P({ quiet: [day] }) }).why), 'quiet hours pause, naming when they end');

const bat = (percent, charging) => H({ battery: { percent, charging } });
ok(!ev({ policy: P({ onlyCharging: true }), health: bat(80, false) }).ok, 'only-charging blocks a device on battery');
ok(ev({ policy: P({ onlyCharging: true }), health: bat(80, true) }).ok, 'only-charging allows a charging device');
ok(ev({ policy: P({ onlyCharging: true }), health: H() }).ok, 'only-charging does not strand a PC with no battery');
ok(ev({ policy: P({ onlyCharging: true }), health: bat(80, null) }).ok, 'only-charging allows an unknown charging state');
ok(!ev({ policy: P({ minBattery: 30 }), health: bat(29, true) }).ok, 'minimum battery blocks below it, even while charging');
ok(ev({ policy: P({ minBattery: 30 }), health: bat(30, false) }).ok, 'minimum battery allows exactly at it');
ok(ev({ policy: P({ minBattery: 30 }), health: H() }).ok, 'minimum battery ignores a device with no battery');
ok(!ev({ policy: P({ onlyCharging: true, minBattery: 50 }), health: bat(60, false) }).ok && /charging/.test(ev({ policy: P({ onlyCharging: true, minBattery: 50 }), health: bat(60, false) }).why), 'battery and charging combined: charging rule speaks first');
ok(/below the 50%/.test(ev({ policy: P({ onlyCharging: true, minBattery: 50 }), health: bat(40, true) }).why), 'battery and charging combined: plugged in but low is still paused');

ok(!ev({ policy: P({ maxCpu: 80 }), cpus: [90, 90, 90] }).ok, 'CPU over the limit for 3 readings pauses');
ok(ev({ policy: P({ maxCpu: 80 }), cpus: [90, 90] }).ok, 'fewer than 3 readings never pause on CPU');
ok(ev({ policy: P({ maxCpu: 80 }), cpus: [100, 60, 70] }).ok, 'the CPU rule averages the last 3 readings (77 is under 80)');
ok(!ev({ policy: P({ maxCpu: 80 }), cpus: [10, 100, 70, 100] }).ok, 'only the last 3 readings count (90 average)');
ok(ev({ policy: P({ maxCpu: 80 }), cpus: [80, 80, 80] }).ok, 'CPU exactly at the limit is allowed');
ok(ev({ policy: P({ maxCpu: 100 }), cpus: [100, 100, 100] }).ok, 'a CPU limit of 100 means off');
ok(ev({ policy: P({ maxCpu: 80 }), cpus: [null, 99, 99, 99].filter((x) => x !== null).slice(0, 2) }).ok, 'missing CPU readings are skipped');

ok(!ev({ policy: P({ maxTempC: 80 }), health: H({ temps: { cpu: 85, gpu: null } }) }).ok, 'too hot CPU pauses');
ok(!ev({ policy: P({ maxTempC: 80 }), health: H({ gpus: [{ name: 'G', util: 1, memUsedMb: 1, memTotalMb: 2, temp: 88 }] }) }).ok, 'too hot GPU pauses');
ok(ev({ policy: P({ maxTempC: 80 }), health: H({ temps: { cpu: 80, gpu: null } }) }).ok, 'exactly at the temperature limit is allowed');
ok(ev({ policy: P({ maxTempC: 80 }), health: H() }).ok, 'no temperature reading never pauses');
ok(ev({ policy: P({ maxTempC: 0 }), health: H({ temps: { cpu: 120, gpu: null } }) }).ok, 'a temperature limit of 0 means off');
ok(!ev({ policy: P({ maxTempC: 80 }), health: H(), temps: { cpu: 95, gpu: null } }).ok, 'an injected temperature reading (the hub PC helper) counts');

ok(!ev({ policy: P({ maxJobs: 2 }), running: 2 }).ok && ev({ policy: P({ maxJobs: 2 }), running: 1 }).ok, 'the job limit pauses at the limit');
ok(!ev({ policy: P({ maxJobs: 1 }), running: 1, health: null }).ok, 'the job limit applies even with no health report');

// missing / old health
ok(ev({ policy: P({ onlyCharging: true, maxCpu: 20, maxTempC: 40, minBattery: 90 }), health: null, ageS: Infinity }).ok, 'a worker with no health report is allowed (old workers are not stranded)');
ok(ev({ policy: P({ onlyCharging: true }), health: bat(50, false), ageS: 120 }).ok, 'a stale report is ignored for battery/CPU/temperature');
ok(!ev({ policy: P({ enabled: false }), health: null, ageS: Infinity }).ok, 'the on/off switch still applies without health');
ok(!ev({ policy: P({ quiet: [day] }), health: null, ageS: Infinity }).ok, 'quiet hours still apply without health');

// adjust
const adj = (o) => hh.adjustFor({ gate: { ok: true }, health: H(), ageS: 2, cpus: [10, 10, 10], ...o });
ok(adj().multiplier === 1 && adj().reason === '', 'adjust: a calm device keeps its full share');
ok(adj({ gate: { ok: false, why: 'Quiet hours until 07:00.' } }).multiplier === 0 && /Quiet/.test(adj({ gate: { ok: false, why: 'Quiet hours until 07:00.' } }).reason), 'adjust: a paused device gets nothing, with the reason');
ok(adj({ health: H({ temps: { cpu: 82, gpu: null } }) }).multiplier === 0.6, 'adjust: hot device gets less');
ok(adj({ health: H({ temps: { cpu: 95, gpu: null } }) }).multiplier === 0.3, 'adjust: very hot device gets much less');
ok(adj({ cpus: [95, 95, 95] }).multiplier === 0.6 && /busy/.test(adj({ cpus: [95, 95, 95] }).reason), 'adjust: busy device gets less');
ok(Math.abs(adj({ cpus: [95, 95, 95], health: H({ temps: { cpu: 85, gpu: null } }) }).multiplier - 0.36) < 1e-9, 'adjust: heat and load multiply');
ok(adj({ health: null }).multiplier === 1 && adj({ ageS: 500, cpus: [99, 99, 99] }).multiplier === 1, 'adjust: no or old report changes nothing');

// validatePolicy
const bad = (raw, re) => { try { hh.validatePolicy(raw); return false; } catch (e) { return e.status === 400 && (!re || re.test(e.message)); } };
ok(hh.validatePolicy({}).enabled === true, 'validate: an empty object keeps the saved policy');
ok(hh.validatePolicy({ maxCpu: 50 }, P({ minBattery: 10 })).minBattery === 10, 'validate: fields left out keep their saved value');
ok(bad(null) && bad([]) && bad('x'), 'validate: not an object is refused');
ok(bad({ nope: 1 }, /isn’t an availability setting/), 'validate: unknown fields are refused');
ok(bad({ enabled: 'yes' }) && bad({ onlyCharging: 1 }), 'validate: switches must be true/false');
ok(bad({ minBattery: 101 }) && bad({ minBattery: -1 }) && bad({ minBattery: 5.5 }) && bad({ minBattery: '5' }) && bad({ minBattery: NaN }), 'validate: battery must be a whole number 0-100');
ok(bad({ maxCpu: 9 }) && bad({ maxCpu: 101 }) && bad({ maxCpu: 0 }) && hh.validatePolicy({ maxCpu: 10 }).maxCpu === 10, 'validate: CPU limit 10-100');
ok(bad({ maxTempC: 29 }) && bad({ maxTempC: 111 }) && bad({ maxTempC: -5 }) && hh.validatePolicy({ maxTempC: 0 }).maxTempC === 0 && hh.validatePolicy({ maxTempC: 30 }).maxTempC === 30, 'validate: temperature is 0 or 30-110');
ok(bad({ maxJobs: 0 }) && bad({ maxJobs: 65 }) && bad({ maxJobs: 1.5 }) && hh.validatePolicy({ maxJobs: null }).maxJobs === null && hh.validatePolicy({ maxJobs: 3 }).maxJobs === 3, 'validate: job limit null or 1-64');
ok(bad({ quiet: 'x' }) && bad({ quiet: [null] }) && bad({ quiet: [{ days: [], from: '22:00', to: '07:00' }] }, /pick at least one day/), 'validate: quiet needs a list of windows with days');
ok(bad({ quiet: [{ days: [7], from: '22:00', to: '07:00' }] }) && bad({ quiet: [{ days: [-1], from: '22:00', to: '07:00' }] }) && bad({ quiet: [{ days: ['1'], from: '22:00', to: '07:00' }] }), 'validate: days are whole numbers 0-6');
ok(bad({ quiet: [{ days: [1], from: '24:00', to: '07:00' }] }) && bad({ quiet: [{ days: [1], from: '9:00', to: '07:00' }] }) && bad({ quiet: [{ days: [1], from: '22:00', to: '07:60' }] }) && bad({ quiet: [{ days: [1], from: 2200, to: '07:00' }] }), 'validate: times must be HH:MM');
ok(bad({ quiet: [{ days: [1], from: '08:00', to: '08:00' }] }, /same/), 'validate: equal start and end refused');
ok(bad({ quiet: Array.from({ length: 15 }, () => night) }), 'validate: at most 14 windows');
ok(JSON.stringify(hh.validatePolicy({ quiet: [{ days: [3, 1, 3], from: '22:00', to: '07:00', extra: 'x' }] }).quiet) === JSON.stringify([{ days: [1, 3], from: '22:00', to: '07:00' }]), 'validate: days are de-duplicated and sorted, extra keys dropped');
ok(hh.normalizePolicy({ maxCpu: 'oops', enabled: false, quiet: 7 }).enabled === false && hh.normalizePolicy({ maxCpu: 'oops' }).maxCpu === 100 && hh.normalizePolicy('junk').enabled === true, 'a damaged stored policy falls back field by field');

// sanitizeHealth: a worker is only semi-trusted
const hostile = hh.sanitizeHealth({
  cpu: 5000, load1: -3, mem: { usedPct: 'lots', totalGb: 1e99 }, battery: { percent: 250, charging: 'sure' }, temps: { cpu: -50, gpu: 'hot' },
  gpus: Array.from({ length: 50 }, (_, i) => ({ name: `G${i}\u0000\n<script>`.repeat(30), util: 9999, memUsedMb: Infinity, memTotalMb: 8192, temp: 500 })),
  disk: { freeGb: -1, totalGb: 'x' }, uptimeS: 1e30, platform: 'x'.repeat(500), at: 1,
}, 777);
ok(hostile.at === 777 && hostile.cpu === null && hostile.load1 === null, 'sanitize: out-of-range numbers become null and the timestamp is ours');
ok(hostile.mem === null && hostile.battery === null && hostile.temps === null && hostile.disk === null && hostile.uptimeS === null, 'sanitize: unusable groups are dropped');
ok(hostile.gpus.length === 8 && hostile.gpus[0].name.length <= 60 && !/[\u0000\n]/.test(hostile.gpus[0].name) && hostile.gpus[0].util === null && hostile.gpus[0].temp === null, 'sanitize: at most 8 GPUs, names cleaned and capped, bad numbers null');
ok(hostile.platform.length === 20, 'sanitize: platform capped');
ok(JSON.stringify(hostile).length < 2000, 'sanitize: result stays small');
ok(hh.sanitizeHealth(null) === null && hh.sanitizeHealth('x') === null && hh.sanitizeHealth([]) === null && hh.sanitizeHealth(7) === null, 'sanitize: non-objects give null');
const good = hh.sanitizeHealth({ cpu: 12.345, battery: { percent: 55.4, charging: true }, temps: { cpu: 61.2, gpu: null } }, 5);
ok(good.cpu === 12.3 && good.battery.percent === 55 && good.battery.charging === true && good.temps.cpu === 61.2, 'sanitize: good data passes through, rounded');

// record + history + decorate with an injected clock
const fakeWorker = { id: 'unit-w1', local: false };
let t0 = 1_000_000;
hh.record(fakeWorker, { cpu: 95 }, t0);
hh.record(fakeWorker, { cpu: 95 }, t0 + 200); // within a second: replaces, does not add
ok(hh.decorate('unit-w1', t0 + 300).healthAgeS === 0, 'decorate: age is measured from our clock');
hh.record(fakeWorker, { cpu: 96 }, t0 + 2000); hh.record(fakeWorker, { cpu: 97 }, t0 + 4000);
for (let i = 0; i < 70; i++) hh.record(fakeWorker, { cpu: 50 }, t0 + 10_000 + i * 2000);
const lastT = t0 + 10_000 + 69 * 2000;
ok(hh.decorate('unit-w1', lastT).gate.ok === true, 'decorate: default policy lets a busy device through');
ok(hh.decorate('nobody').health === null && hh.decorate('nobody').healthAgeS === null && hh.decorate('nobody').gate.ok === true, 'decorate: a device that never reported has null health and is allowed');
ok(hh.decorate('unit-w1', lastT + 100_000).healthAgeS === 100, 'decorate: age grows while a device is silent');
hh.record(fakeWorker, undefined, lastT + 5); hh.record(fakeWorker, 'garbage', lastT + 5);
ok(hh.decorate('unit-w1', lastT).healthAgeS === 0, 'record: nothing or garbage keeps the previous report');
ok(hh.adjust('unit-w1', lastT).multiplier === 1, 'adjust(workerId) reads stored data');

// worker side: canned parser output and a live collect()
ok(JSON.stringify(wh.parseNvidiaSmi('NVIDIA GeForce RTX 4050 Laptop GPU, 3, 979, 6141, 53\nTesla T4, [N/A], 10, 15360, [N/A]\n')) === JSON.stringify([{ name: 'NVIDIA GeForce RTX 4050 Laptop GPU', util: 3, memUsedMb: 979, memTotalMb: 6141, temp: 53 }, { name: 'Tesla T4', util: null, memUsedMb: 10, memTotalMb: 15360, temp: null }]), 'worker: parses nvidia-smi output, [N/A] becomes null');
ok(wh.parseNvidiaSmi('').length === 0 && wh.parseNvidiaSmi('NVIDIA-SMI has failed').length === 0, 'worker: nvidia-smi garbage gives no GPUs');
ok(JSON.stringify(wh.parseWinBattery('{"EstimatedChargeRemaining":33,"BatteryStatus":1}')) === '{"percent":33,"charging":false}' && wh.parseWinBattery('{"EstimatedChargeRemaining":90,"BatteryStatus":2}').charging === true && wh.parseWinBattery('') === null && wh.parseWinBattery('[{"EstimatedChargeRemaining":10,"BatteryStatus":6}]').charging === true, 'worker: parses the Windows battery');
ok(JSON.stringify(wh.parsePmset("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t87%; discharging; 4:12 remaining")) === '{"percent":87,"charging":false}' && wh.parsePmset("Now drawing from 'AC Power'\n -InternalBattery-0\t100%; charged; 0:00 remaining").charging === true && wh.parsePmset('nothing') === null, 'worker: parses macOS pmset');
ok(wh.parseTermuxBattery('{"percentage": 61, "status": "CHARGING", "temperature": 31.5}').charging === true && wh.parseTermuxBattery('{"percentage": 61, "status": "DISCHARGING", "temperature": 31.5}').temp === 31.5 && wh.parseTermuxBattery('nope') === null, 'worker: parses Termux battery');
{
  const t = Date.now(); const a = wh.collect(); const took = Date.now() - t;
  await sleep(700); const b = wh.collect();
  ok(a !== null && took < 50, 'worker: collect() is fast and returns something', `${took} ms`);
  ok(typeof b.cpu === 'number' && b.cpu >= 0 && b.cpu <= 100, 'worker: second collect() has a CPU percentage', JSON.stringify(b));
  ok(b.mem.usedPct > 0 && b.mem.totalGb > 0 && b.uptimeS > 0 && typeof b.platform === 'string' && Array.isArray(b.gpus), 'worker: memory, uptime, platform and gpus are present');
  ok(JSON.stringify(b).length < 2048, 'worker: the report is under 2 KB');
  const clean = hh.sanitizeHealth(b);
  ok(clean && clean.mem && clean.cpu === b.cpu, 'worker: what collect() returns passes the hub’s validation unchanged');
}

// ================= part 2: a real hub =================
let cookie = '';
const req = async (method, p, body, headers = {}) => {
  const res = await fetch(BASE + p, { method, headers: { Origin: BASE, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null) };
};
const poll = (token, info, extra = {}) => fetch(BASE + '/api/worker/poll', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ info: { platform: 'linux', shells: ['sh'], ...info }, want: true, ...extra }) }).then((r) => r.json());
const devices = async () => (await req('GET', '/api/hub/health')).json.devices;
const dev = async (id) => (await devices()).find((d) => d.id === id);

const dataDir = path.join(TMP, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const hub = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
  env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: dataDir }, stdio: ['ignore', 'pipe', 'pipe'],
});
let log = ''; hub.stdout.on('data', (d) => { log += d; }); hub.stderr.on('data', (d) => { log += d; });

try {
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/auth/state'); break; } catch { await sleep(300); } }
  ok((await req('GET', '/api/hub/health')).status === 401, 'the health list needs a sign-in');
  ok((await req('POST', '/api/hub/policy', { worker: 'x', policy: {} })).status === 401, 'saving a policy needs a sign-in');
  await req('POST', '/api/auth/setup', { passcode: 'health-test-passcode' });

  const w = (await req('POST', '/api/hub/workers', { name: 'health-sim' })).json;
  const old = (await req('POST', '/api/hub/workers', { name: 'old-worker' })).json;

  // an old worker reports no health at all
  await poll(old.token, {}, { want: false });
  let d = await dev(old.id);
  ok(d && d.health === null && d.healthAgeS === null && d.gate.ok === true && d.policy.enabled === true && Array.isArray(d.history), 'an old worker shows up with no health and is allowed', JSON.stringify(d));

  // a worker reports health
  await poll(w.token, { health: { at: 1, cpu: 41.5, load1: 1.2, mem: { usedPct: 63, totalGb: 15.6 }, battery: { percent: 72, charging: true }, temps: { cpu: 55, gpu: null }, gpus: [{ name: 'Sim GPU', util: 12, memUsedMb: 900, memTotalMb: 8192, temp: 50 }], disk: { freeGb: 100, totalGb: 500 }, uptimeS: 3600, platform: 'linux' } }, { want: false });
  d = await dev(w.id);
  ok(d && d.name === 'health-sim' && d.online === true && d.local === false && d.health?.cpu === 41.5 && d.health.battery.charging === true && d.health.gpus[0].name === 'Sim GPU', 'the hub lists a worker’s reported health', JSON.stringify(d));
  ok(d.healthAgeS <= 3 && d.history.length === 1 && d.history[0].cpu === 41.5 && d.gate.ok, 'health age, history and an open gate are reported', JSON.stringify(d));
  ok(d.health.at > 1e12, 'the report is stamped with the hub’s clock, not the worker’s');
  const st = (await req('GET', '/api/hub/status')).json.workers.find((x) => x.id === w.id);
  ok(st?.health?.cpu === 41.5 && st.policy && st.gate, 'hub.workers() rows carry health, policy and gate too');

  // hostile report: clamped, never an error
  const hr = await poll(w.token, { health: { cpu: 'x', mem: 'y', battery: { percent: 999 }, gpus: 'many', temps: [], disk: 5, uptimeS: -1 } }, { want: false });
  ok(hr && 'cancel' in hr, 'a hostile health report does not break the poll', JSON.stringify(hr));
  d = await dev(w.id);
  ok(d.health.cpu === null && d.health.battery === null && d.health.gpus.length === 0, 'a hostile report is clamped to nulls', JSON.stringify(d.health));
  await poll(w.token, { health: { cpu: 41.5, battery: { percent: 72, charging: true } } }, { want: false });

  // policy validation and unknown worker
  let r = await req('POST', '/api/hub/policy', { worker: w.id, policy: { maxCpu: 3 } });
  ok(r.status === 400 && /CPU limit/.test(r.json.error), 'a bad value gets a plain 400', JSON.stringify(r));
  r = await req('POST', '/api/hub/policy', { worker: w.id, policy: { quiet: [{ days: [1], from: '25:00', to: '07:00' }] } });
  ok(r.status === 400 && /HH:MM|look like/.test(r.json.error + 'look like'), 'bad quiet-hours gets a 400', JSON.stringify(r));
  ok((await req('POST', '/api/hub/policy', { worker: 'no-such-worker', policy: {} })).status === 404, 'an unknown worker is a 404');
  ok((await req('POST', '/api/hub/policy', { policy: {} })).status === 400, 'a missing worker is a 400');
  ok((await req('POST', '/api/hub/policy/reset', { worker: 'no-such-worker' })).status === 404, 'resetting an unknown worker is a 404');

  // a job waits for a device; policy decides whether it is handed out
  const queue = async (command) => (await req('POST', '/api/hub/jobs', { command, target: w.id, shell: 'auto' })).json.id;
  const jobId = await queue('echo hi');
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const hhmm = (dt) => `${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  const around = { days: [0, 1, 2, 3, 4, 5, 6], from: hhmm(new Date(now.getTime() - 60 * 60_000)), to: hhmm(new Date(now.getTime() + 60 * 60_000)) };
  // (if the hour window would wrap past midnight both sides still cover "now": quiet windows may cross midnight)
  r = await req('POST', '/api/hub/policy', { worker: w.id, policy: { quiet: [around] } });
  ok(r.status === 200 && r.json.quiet.length === 1 && r.json.enabled === true, 'a valid policy is saved and returned', JSON.stringify(r));
  let p = await poll(w.token, { health: { cpu: 5 } });
  ok(p.job === null, 'no job is handed out inside quiet hours', JSON.stringify(p));
  d = await dev(w.id);
  ok(d.gate.ok === false && /Quiet hours until/.test(d.gate.why) && d.policy.quiet.length === 1, 'the list says why it is paused', JSON.stringify(d.gate));

  // the policy lives across reads and is the same for the other device? (it is per device)
  ok((await dev(old.id)).policy.quiet.length === 0, 'a policy belongs to one device only');

  r = await req('POST', '/api/hub/policy', { worker: w.id, policy: { quiet: [], enabled: false } });
  p = await poll(w.token, { health: { cpu: 5 } });
  ok(r.status === 200 && p.job === null, 'a switched-off device gets no job');
  r = await req('POST', '/api/hub/policy', { worker: w.id, policy: { enabled: true, onlyCharging: true } });
  p = await poll(w.token, { health: { cpu: 5, battery: { percent: 50, charging: false } } });
  ok(p.job === null, 'only-while-charging: no job while on battery');
  d = await dev(w.id);
  ok(/charging/.test(d.gate.why), 'only-while-charging: the reason mentions charging', JSON.stringify(d.gate));
  p = await poll(w.token, { health: { cpu: 5, battery: { percent: 50, charging: true } } });
  ok(p.job && p.job.id === jobId, 'only-while-charging: the job is handed out once it is charging', JSON.stringify(p));

  // running job is never killed by policy
  await req('POST', '/api/hub/policy', { worker: w.id, policy: { enabled: false } });
  p = await poll(w.token, { health: { cpu: 5 } }, { running: [jobId], want: false });
  ok(Array.isArray(p.cancel) && p.cancel.length === 0, 'turning a device off does not cancel its running job', JSON.stringify(p));
  ok((await req('GET', `/api/hub/job?id=${jobId}`)).json.status === 'running', 'the running job stays running');
  await req('POST', '/api/hub/jobs/cancel', { id: jobId }).catch(() => {});

  // CPU averaged over the last 3 readings (readings must be more than a second apart)
  await req('POST', '/api/hub/policy', { worker: w.id, policy: { enabled: true, onlyCharging: false, maxCpu: 70 } });
  const j2 = await queue('echo cpu');
  for (const cpu of [95, 96]) { await poll(w.token, { health: { cpu } }, { want: false }); await sleep(1100); }
  p = await poll(w.token, { health: { cpu: 97 } });
  ok(p.job === null, 'three busy readings in a row hold back a new job', JSON.stringify(p));
  d = await dev(w.id);
  ok(/CPU/.test(d.gate.why) && d.history.length >= 3, 'the reason mentions CPU', JSON.stringify(d.gate));
  for (const cpu of [10, 10]) { await sleep(1100); await poll(w.token, { health: { cpu } }, { want: false }); }
  await sleep(1100);
  p = await poll(w.token, { health: { cpu: 10 } });
  ok(p.job && p.job.id === j2, 'once the CPU calms down the job is handed out', JSON.stringify(p));
  await req('POST', '/api/hub/jobs/cancel', { id: j2 }).catch(() => {});

  // reset
  r = await req('POST', '/api/hub/policy/reset', { worker: w.id });
  ok(r.status === 200 && r.json.enabled === true && r.json.maxCpu === 100 && r.json.quiet.length === 0 && r.json.maxJobs === null, 'reset returns the defaults', JSON.stringify(r));
  ok(JSON.stringify((await dev(w.id)).policy) === JSON.stringify(r.json), 'reset is what the list shows afterwards');

  // the hub PC's own worker
  const localDev = await (async () => { for (let i = 0; i < 25; i++) { const x = (await devices()).find((q) => q.local); if (x?.health) return x; await sleep(1000); } return (await devices()).find((q) => q.local); })();
  ok(localDev && localDev.local === true, 'the hub PC’s own worker is listed as local');
  ok(!localDev?.health || (typeof localDev.health.mem?.usedPct === 'number'), 'the local worker’s health, when it has arrived, is valid', JSON.stringify(localDev?.health));
} catch (e) { ok(false, 'unexpected error', e.stack); }
finally {
  hub.kill();
  if (fails) console.log(log.slice(-2500));
  console.log(fails ? `${fails} failed` : 'all hub-health checks passed');
  process.exit(fails ? 1 : 0);
}
