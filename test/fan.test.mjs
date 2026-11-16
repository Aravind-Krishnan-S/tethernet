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
} catch (e) { fails++; console.error('FAIL threw', e); }
finally { hub?.kill(); }
console.log(fails ? `\n${fails} fan check(s) failed` : '\nAll fan checks passed');
process.exit(fails ? 1 : 0);
