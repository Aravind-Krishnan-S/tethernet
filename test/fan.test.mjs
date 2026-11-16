// Turning fan profile control on and off: the request, the Windows prompt's outcomes and what the UI is told.
// The real prompt is never opened: the launcher is replaced by a stand-in (TETHER_TEST_ELEVATE) and the helper folder
// by a temporary one (TETHER_FAN_DIR). Windows only, like the feature.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') { console.log('Skipped: fan control is Windows-only.'); process.exit(0); }
const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'fan');
const PORT = 7798, BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };

fs.rmSync(TMP, { recursive: true, force: true });
const FANDIR = path.join(TMP, 'helper');
fs.mkdirSync(FANDIR, { recursive: true });

let hub = null, cookie = '';
function start(launcher) {
  hub = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
    env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: path.join(TMP, 'data'), TETHER_FAN_DIR: FANDIR, TETHER_TEST_ELEVATE: launcher, TETHER_NO_LOCAL_WORKER: '1' }, stdio: 'ignore',
  });
}
async function up() { for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/auth/state'); return; } catch { await sleep(300); } } throw new Error('hub did not start'); }
const req = async (method, p, body) => {
  const res = await fetch(BASE + p, { method, headers: { Origin: BASE, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null) };
};
const fanState = async () => (await req('GET', '/api/power')).json.fan.request;
const until = async (pred, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await pred(); if (v) return v; await sleep(150); } return null; };
const stop = async () => { hub?.kill(); await sleep(800); };
const settled = () => until(async () => { const r = await fanState(); return r && r.state !== 'asking' ? r : null; });

try {
  // Safety: without the overrides this suite would open real Windows administrator prompts, so it refuses to run.
  const power = fs.readFileSync(path.join(APP, 'server', 'power.js'), 'utf8');
  if (!power.includes('process.env.TETHER_TEST_ELEVATE') || !power.includes('process.env.TETHER_FAN_DIR')) throw new Error('the test-only overrides are missing from server/power.js; refusing to run (it would open real Windows prompts)');
  // the real launcher text must at least be valid PowerShell (it is only run for real by the Allow button)
  const src = power.match(/const LAUNCH = '(.*)';/)[1];
  const parse = spawnSync('powershell.exe', ['-NoProfile', '-Command', '$e = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($env:SRC, [ref]$null, [ref]$e); $e.Count'], { env: { ...process.env, SRC: src }, encoding: 'utf8' });
  ok(parse.stdout.trim() === '0', 'the real Windows launcher is valid PowerShell', parse.stdout + parse.stderr);

  for (const f of ['fan-helper.ps1', 'install-fan-helper.ps1']) {
    const chk = spawnSync('powershell.exe', ['-NoProfile', '-Command', '$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:F, [ref]$null, [ref]$e); $e.Count'], { env: { ...process.env, F: path.join(APP, 'scripts', f) }, encoding: 'utf8' });
    ok(chk.stdout.trim() === '0', `${f} is valid PowerShell`, chk.stdout + chk.stderr);
  }

  // --- declined prompt ---
  start("[Console]::Error.WriteLine('This command cannot be run due to the error: The operation was canceled by the user.'); exit 1");
  await up();
  await req('POST', '/api/auth/setup', { passcode: 'fan-test-passcode' });
  let st = (await req('GET', '/api/power')).json.fan;
  ok(st.available && st.allowed === false && st.request === null, 'fan status starts off with no request');
  ok(/install-fan-helper\.ps1" -AllowFanMode$/.test(st.commands.allow) && !/AllowFanMode/.test(st.commands.revoke), 'status carries the manual commands for on and off', JSON.stringify(st.commands));
  ok((await req('POST', '/api/power/fan/enable', {})).status === 200, 'enable starts the request');
  const r1 = await settled();
  ok(r1?.state === 'cancelled' && /declined/.test(r1.message), 'a declined prompt is reported as cancelled', JSON.stringify(r1));
  await stop();

  // --- the launcher fails for another reason ---
  start("[Console]::Error.WriteLine('Windows said no for a different reason'); exit 1");
  await up(); await req('POST', '/api/auth/login', { passcode: 'fan-test-passcode' });
  await req('POST', '/api/power/fan/enable', {});
  const r2 = await settled();
  ok(r2?.state === 'failed' && /different reason/.test(r2.message), 'another failure is reported with its reason', JSON.stringify(r2));
  await stop();

  // --- accepted: the installer runs and reports back ---
  start('exit 0');
  await up(); await req('POST', '/api/auth/login', { passcode: 'fan-test-passcode' });
  ok((await req('POST', '/api/power/fan/enable', {})).status === 200, 'enable starts again');
  const w = await until(async () => { const r = await fanState(); return r && r.state === 'working' ? r : null; });
  ok(!!w, 'an accepted prompt moves to "working" (the installer is running)');
  ok((await req('POST', '/api/power/fan/enable', {})).status === 409, 'a second request while one is open is refused');
  ok((await req('POST', '/api/power/fan/disable', {})).status === 409, 'so is turning it off meanwhile');
  fs.writeFileSync(path.join(FANDIR, 'last-install.txt'), JSON.stringify({ at: Date.now() + 1, ok: true, action: 'allow', message: 'Fan profile control is on.' }));
  const d = await until(async () => { const r = await fanState(); return r && r.state === 'done' ? r : null; });
  ok(d?.message === 'Fan profile control is on.', 'the installer’s result turns it "done"', JSON.stringify(d));

  // it stays on: the helper folder keeps the marker, so a hub restart (or a new app version) still sees it
  fs.mkdirSync(path.join(FANDIR, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(FANDIR, 'bin', 'fan-helper.ps1'), '# test');
  fs.writeFileSync(path.join(FANDIR, 'bin', 'allow-fan-mode'), 'allowed');
  await stop();
  start('exit 0');
  await up(); await req('POST', '/api/auth/login', { passcode: 'fan-test-passcode' });
  st = (await req('GET', '/api/power')).json.fan;
  ok(st.installed && st.allowed, 'after a restart fan control is still on (nothing asks again)');

  // --- turning it off: the installer reports a failure ---
  ok((await req('POST', '/api/power/fan/disable', {})).status === 200, 'turn off starts a request');
  await until(async () => { const r = await fanState(); return r && r.state === 'working' ? r : null; });
  fs.writeFileSync(path.join(FANDIR, 'last-install.txt'), JSON.stringify({ at: Date.now() + 1, ok: false, action: 'revoke', message: 'Access is denied' }));
  const f = await until(async () => { const r = await fanState(); return r && r.state === 'failed' ? r : null; });
  ok(f?.message === 'Access is denied' && f.action === 'revoke', 'an installer failure is shown with its message', JSON.stringify(f));

  // --- the four profiles, the live profile and learning Manual, against a stand-in for the helper ---
  await stop();
  start('exit 0');
  fs.mkdirSync(path.join(FANDIR, 'requests'), { recursive: true });
  fs.rmSync(path.join(FANDIR, 'last-install.txt'), { force: true });
  const laptop = { perfNow: 0, manualValue: null, last: null }; // what the laptop and the helper would report
  const writeFans = () => { const f = path.join(FANDIR, 'fans.json'); fs.writeFileSync(f + '.tmp', JSON.stringify({ at: Date.now(), source: 'ASUS helper', fans: [{ name: 'CPU fan', rpm: 5000, percent: null }], perfMode: laptop.last, perfNow: laptop.perfNow, manualValue: laptop.manualValue, fanControl: true })); try { fs.renameSync(f + '.tmp', f); } catch { /* the hub is reading it: next tick, like the real helper */ } }; // never a half-written file
  const KEYS = { silent: 2, balanced: 0, turbo: 1 };
  const standIn = setInterval(() => {
    const file = path.join(FANDIR, 'requests', 'fan-mode.txt');
    if (fs.existsSync(file)) {
      const word = fs.readFileSync(file, 'utf8').trim(); fs.rmSync(file, { force: true });
      const at = Date.now();
      if (word in KEYS) { laptop.perfNow = KEYS[word]; laptop.last = { key: word, at }; }
      else if (word === 'learn-manual') laptop.last = laptop.perfNow >= 3 ? (laptop.manualValue = laptop.perfNow, { key: 'learn-manual', value: laptop.perfNow, at }) : { error: 'The laptop reports a standard mode right now.', at };
      else if (word === 'manual') laptop.last = laptop.manualValue == null ? { error: 'Manual isn’t set up yet.', at } : (laptop.perfNow = laptop.manualValue, { key: 'manual', at });
      else laptop.last = { error: 'Ignored an unknown fan profile.', at };
    }
    writeFans();
  }, 150);
  try {
    await up(); await req('POST', '/api/auth/login', { passcode: 'fan-test-passcode' });
    let fs2 = (await req('GET', '/api/power')).json.fan;
    ok(Object.keys(fs2.modes).join() === 'balanced,turbo,silent,manual', 'Manual is one of the fan profiles', JSON.stringify(fs2.modes));
    ok(fs2.current?.key === 'balanced' && fs2.manual.learned === false, 'the live profile comes from the laptop; Manual starts not set up', JSON.stringify(fs2.current) + JSON.stringify(fs2.manual));
    let r = await req('POST', '/api/power/fan', { mode: 'manual' });
    ok(r.status === 409 && /isn’t set up/.test(r.json.error), 'Manual is refused until it has been learned', JSON.stringify(r));
    r = await req('POST', '/api/power/fan/manual/learn', {});
    ok(r.status === 500 && /standard mode/.test(r.json.error), 'learning while the laptop reports a standard mode is refused, with the reason', JSON.stringify(r));
    laptop.perfNow = 5; // the person presses the fan key until Manual is selected
    await sleep(400);
    fs2 = (await req('GET', '/api/power')).json.fan;
    ok(fs2.current?.key === null && fs2.current.value === 5, 'an unknown mode isn’t named before Manual is learned');
    r = await req('POST', '/api/power/fan/manual/learn', {});
    ok(r.status === 200 && r.json.value === 5, 'learning Manual remembers the number the laptop reported', JSON.stringify(r));
    await sleep(400);
    fs2 = (await req('GET', '/api/power')).json.fan;
    ok(fs2.manual.learned && fs2.manual.value === 5 && fs2.current.key === 'manual', 'after learning, that mode shows as Manual');
    for (const mode of ['silent', 'turbo', 'balanced', 'manual']) {
      r = await req('POST', '/api/power/fan', { mode });
      await sleep(350);
      ok(r.status === 200 && r.json.fanMode && (await req('GET', '/api/power')).json.fan.current.key === mode, `switching to ${mode} works and shows as the current profile`, JSON.stringify(r));
    }
    laptop.perfNow = 1; // the fan key is pressed again: the panel follows
    await sleep(400);
    ok((await req('GET', '/api/power')).json.fan.current.key === 'turbo', 'a press of the fan key shows up as the current profile');
    const dk = await req('GET', '/api/desk/fans');
    ok(dk.json?.profile?.manualLearned === true && dk.json.profile.modes.map((m) => m.key).join() === 'silent,balanced,turbo,manual', 'the desk card gets four profiles and knows Manual is set up', JSON.stringify(dk.json?.profile));
  } finally { clearInterval(standIn); }
} catch (e) { fails++; console.error('FAIL threw', e); }
finally { hub?.kill(); }
console.log(fails ? `\n${fails} fan check(s) failed` : '\nAll fan checks passed');
process.exit(fails ? 1 : 0);
