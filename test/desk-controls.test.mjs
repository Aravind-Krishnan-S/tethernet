// Control Deck backend and the native helper (server/desk/controls.js, integrations/, native/). Runs without OBS, Home
// Assistant, Docker control, Spotify or a desk config: every route must answer its "not set up" shape, refuse
// unconfigured IDs and power without the opt-in. On Windows the helper is also called directly; nothing here changes
// the computer's volume, devices or brightness, except setting the output volume to the value it already has.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'desk-controls');
const PORT = 7803;
const WIN = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };
const j = (v) => JSON.stringify(v)?.slice(0, 400);

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(path.join(TMP, 'unit'), { recursive: true });
// the in-process modules below open the database too: a throwaway one
process.env.TETHER_DATA = path.join(TMP, 'unit');

let server = null;
function start() {
  const dir = path.join(TMP, 'hub');
  fs.mkdirSync(dir, { recursive: true });
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
    env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: dir }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.log = '';
  p.stdout.on('data', (d) => { p.log += d; }); p.stderr.on('data', (d) => { p.log += d; });
  return p;
}
async function up() { for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/auth/state`); return; } catch { await sleep(300); } } throw new Error('server did not start'); }

const base = `http://127.0.0.1:${PORT}`;
let cookie = '';
async function req(method, p, body, headers = {}) {
  const init = { method, headers: { Origin: base, ...(cookie ? { Cookie: cookie } : {}), ...headers } };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(base + p, init);
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, json: ct.includes('json') ? await res.json() : null, text: ct.includes('json') ? null : await res.text() };
}
const get = (p) => req('GET', p);
const post = (p, b) => req('POST', p, b);
const cmd = async (kind, q = {}) => (await post(`/api/desk/controls/command/${kind}?${new URLSearchParams(q)}`)).json;

try {
  // ---------------------------------------------------------------- unit checks (no server)
  const controls = await import('../server/desk/controls.js');
  const tasks = await import('../server/desk/integrations/tasks.js');
  const obs = await import('../server/desk/integrations/obs.js');
  const docker = await import('../server/desk/integrations/docker.js');
  const util = await import('../server/desk/integrations/util.js');

  const osc = controls.oscPacket('/volume', 64);
  ok(osc.toString('hex') === '2f766f6c756d6500' + '2c660000' + '42800000', 'OSC packet: padded address, ",f", big-endian float', osc.toString('hex'));
  let threw = false; try { controls.oscPacket('volume', 1); } catch { threw = true; }
  ok(threw, 'OSC address must start with /');

  // obs-websocket 5's documented example
  ok(obs.authAnswer('supersecretpassword', 'lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=', '+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY=') === '1Ct943GAT+6YQUUX47Ia/ncufilbe6+oD6lY+5kaCu4=', 'OBS SHA-256 auth answer');

  let t = 1000;
  const holds = tasks.powerConfirmations(() => t);
  const n1 = holds.arm('shutdown');
  ok(!holds.consume(n1, 'shutdown'), 'power nonce refused before the 1.5 s hold');
  t += 1700;
  ok(!holds.consume(n1, 'restart'), 'power nonce only for the armed action');
  ok(holds.consume(n1, 'shutdown'), 'power nonce accepted after the hold');
  ok(!holds.consume(n1, 'shutdown'), 'power nonce is single-use');
  const n2 = holds.arm('sleep'); t += 7000;
  ok(!holds.consume(n2, 'sleep'), 'power nonce expires after 6 s');

  const mic = { muted: true }, writes = [];
  t = 0;
  const leases = tasks.microphoneLeases(async () => mic.muted, async (id, m) => { writes.push(m); mic.muted = m; return true; }, () => t);
  const l1 = await leases.begin('mic-1');
  ok(l1 && mic.muted === false, 'PTT unmutes the microphone');
  const l2 = await leases.begin('mic-1');
  await leases.end(l1);
  ok(mic.muted === false, 'overlapping PTT holds keep it open');
  await leases.end(l2);
  ok(mic.muted === true, 'last release restores the original mute state');
  const l3 = await leases.begin('mic-1'); t += 3500; await leases.sweep();
  ok(mic.muted === true && !(await leases.renew(l3)), 'an unrenewed PTT lease expires and restores');

  ok(JSON.stringify(tasks.splitArgs('run "dev server" --port 5 \'a b\'')) === '["run","dev server","--port","5","a b"]', 'task argument splitting');

  const list = docker.parseContainers('{"ID":"abcdef1234567890","Names":"web","Image":"docker.io/library/nginx","State":"running","Status":"Up 2 hours"}\n{"ID":"1234","Names":"db","State":"exited","Status":"Exited"}');
  ok(list.length === 2 && list[0].name === 'web' && list[0].image === 'nginx' && list[0].id === 'abcdef123456', 'docker ps parsing', j(list));

  ok(!util.isSafePublicUrl('http://192.168.1.10/stream') && !util.isSafePublicUrl('http://router/x') && !util.isSafePublicUrl('http://10-0-0-1.sslip.io/')
    && !util.isSafePublicUrl('http://nas.local/') && !util.isSafePublicUrl('file:///c:/x') && util.isSafePublicUrl('https://stream.example.com/live.mp3'), 'public-address checks for radio URLs');

  // ---------------------------------------------------------------- the native helper, directly
  const native = await import('../server/desk/native/index.js');
  if (WIN) {
    ok(native.available === true, 'native helper available on Windows');
    const t0 = Date.now();
    ok(await native.ready(120_000), 'native helper starts', `${Date.now() - t0} ms`);
    const media = await native.call('media.snapshot', {}, 4000).then((v) => ({ v }), (e) => ({ error: e.message }));
    ok(!media.error && (media.v === null || typeof media.v.title === 'string'), 'media.snapshot within 4 s (may be null)', j(media));
    const privacy = await native.call('privacy.snapshot', {}, 4000).catch((e) => ({ error: e.message }));
    ok(typeof privacy?.mic === 'boolean' && typeof privacy?.camera === 'boolean', 'privacy.snapshot within 4 s', j(privacy));
    const mixer = await native.call('audio.mixer', {}, 6000).catch((e) => ({ error: e.message }));
    ok(mixer?.available === true && Array.isArray(mixer.devices) && Array.isArray(mixer.sessions), 'audio.mixer lists devices and sessions', j(mixer));
    if (mixer?.devices?.some((d) => d.direction === 'output' && d.default)) {
      const audio = await native.call('audio.snapshot', {}, 4000).catch((e) => ({ error: e.message }));
      ok(Number.isInteger(audio?.volume) && typeof audio.muted === 'boolean', 'audio.snapshot within 4 s', j(audio));
      const set = await native.call('audio.set', { level: audio.volume }, 4000).catch((e) => ({ error: e.message }));
      ok(set?.volume === audio.volume, 'audio.set to the current level is a no-op', j(set));
    } else console.log('SKIP audio snapshot and set: no audio devices');
    ok(Array.isArray(await native.call('media.sessions', {}, 6000).catch(() => null)), 'media.sessions');
    let bad = ''; try { await native.call('keys.send', { combo: 'ctrl+nosuchkey' }, 4000); } catch (e) { bad = e.message; }
    ok(/unknown key/.test(bad), 'keys.send rejects unknown keys without pressing anything', bad);
    let unknown = ''; try { await native.call('no.such.method', {}, 4000); } catch (e) { unknown = e.message; }
    ok(/unknown helper method/.test(unknown), 'unknown helper methods are refused', unknown);
    native.stop();
  } else {
    let msg = ''; try { await native.call('display.list', {}, 2000); } catch (e) { msg = e.message; }
    ok(native.available === false || /only available on Windows|isn't available/.test(msg), 'off Windows the helper reports Windows-only methods as unavailable', msg);
  }

  // ---------------------------------------------------------------- routes through a hub
  server = start(); await up();
  ok((await get('/api/desk/controls/state')).status === 401, 'desk routes need a session');
  ok((await post('/api/auth/setup', { passcode: 'test-passcode-desk' })).status === 200, 'passcode setup');

  let r = await get('/api/desk/controls/state');
  const s = r.json || {};
  ok(r.status === 200 && ['windows', 'linux', 'macos'].includes(s.platform), 'state answers', `${r.status} ${j(s)}`);
  ok(typeof s.audio?.available === 'boolean' && Array.isArray(s.audio?.devices) && Array.isArray(s.audio?.sessions), 'state.audio shape', j(s.audio));
  ok(Array.isArray(s.media) && Array.isArray(s.monitors) && Array.isArray(s.powerPlans) && Array.isArray(s.midi) && typeof s.hardwareLoading === 'boolean', 'state media / hardware shape');
  ok(Array.isArray(s.actions) && Array.isArray(s.shortcuts) && Array.isArray(s.profiles) && Array.isArray(s.sleep), 'state bindings shape');
  ok(s.allowPower === false && s.allowListening === false && s.ducking === false, 'power and listening are off by default');
  if (WIN && s.audio.devices.length) ok(s.audio.available === true, 'state lists this computer\'s audio devices');
  else if (WIN) console.log('SKIP audio device checks: no audio devices');

  ok((await cmd('action', { id: 'not-configured' }))?.error === 'Choose a configured control in desktop settings', 'unconfigured action refused');
  ok((await cmd('action', { id: 'shortcut:not-configured' }))?.error === 'Configured shortcut is missing', 'unconfigured shortcut refused');
  ok((await cmd('profile', { id: 'not-configured' }))?.error === 'No such profile', 'unconfigured profile refused');
  ok((await cmd('device', { id: 'no-such-device', value: 10 }))?.error === 'Audio device is unavailable', 'unknown audio device refused');
  ok((await cmd('session', { id: 'no-such-session', value: 10 }))?.error === 'Application audio session ended', 'unknown audio session refused');
  ok((await cmd('default', { id: 'x', op: 'nonsense' }))?.error === 'Unknown audio role', 'unknown audio role refused');
  ok((await cmd('power-plan', { id: '00000000-0000-0000-0000-00000000dead' }))?.ok === false, 'unknown power plan refused');
  ok((await cmd('brightness', { id: 'no-such-display', value: 50 }))?.ok === false, 'unknown display refused');
  ok((await cmd('no-such-kind'))?.error === 'Unknown control action', 'unknown command kind refused');
  r = await cmd('power-arm', { id: 'shutdown' });
  ok(r?.ok === false && r.lease == null && r.error === 'Enable power controls in desktop settings', 'power refused without the opt-in', j(r));
  r = await cmd('power', { id: 'restart', lease: 'f'.repeat(32) });
  ok(r?.ok === false && r.error === 'Hold the power button to confirm', 'power without opt-in and hold refused', j(r));
  ok((await cmd('ptt', { op: 'renew', lease: 'nope' }))?.ok === false, 'unknown PTT lease refused');

  const out = WIN && s.audio.devices.find((d) => d.direction === 'output' && d.default);
  if (out) {
    r = await cmd('device', { id: out.id, value: out.volume });
    ok(r?.ok === true, 'device volume set to its current value', j(r));
    const after = (await get('/api/desk/controls/state')).json.audio.devices.find((d) => d.id === out.id);
    ok(after?.volume === out.volume && after.muted === out.muted, 'device volume unchanged', `${out.volume} -> ${after?.volume}`);
    r = await post('/api/desk/controls/capture');
    ok(r.status === 200 && Array.isArray(r.json?.levels) && r.json.levels.length > 0 && r.json.id.startsWith('profile-'), 'capture drafts an audio profile', j(r.json));
  } else if (WIN) console.log('SKIP output device controls: no default output device');

  r = await get('/api/desk/controls/listen');
  ok(r.status === 403, 'listening refused without its opt-in', `${r.status}`);
  r = await get('/api/desk/controls/task-output/nothing');
  ok(r.status === 200 && r.text === 'No task output', 'task output for an unknown task', r.text);
  r = await get('/api/desk/controls/radio-logo?id=nope');
  ok(r.status === 404, 'radio logo for an unconfigured station is 404');
  r = await post('/api/desk/controls/radio-directory/check', { stations: [{ id: 'a', streamUrl: 'http://192.168.1.2/x' }, { id: 'b', streamUrl: 'ftp://x' }] });
  ok(r.json?.results?.[0]?.status === 'local address, not checked' && r.json.results[1].status === 'Invalid URL', 'radio check refuses local addresses', j(r.json));

  // OBS
  r = await get('/api/desk/controls/obs');
  ok(r.json?.connected === false && /Configure the OBS connection/.test(r.json.error), 'OBS deck: setup state', j(r.json));
  r = await post('/api/desk/controls/obs/record');
  ok(r.json?.ok === false && /Enable OBS control/.test(r.json.error), 'OBS deck control refused without a widget allowing it', j(r.json));
  r = await get('/api/desk/obs');
  ok(r.json?.enabled === false && r.json.snapshot?.connected === false && r.json.control === false, 'OBS widget: setup state', j(r.json));
  r = await post('/api/desk/obs/record');
  ok(r.status === 400, 'OBS widget control refused', `${r.status}`);
  r = await post('/api/desk/obs-test', { url: 'ws://127.0.0.1:1', password: '' });
  ok(r.status === 200 && typeof r.json?.result === 'string' && !/^Connected/.test(r.json.result), 'OBS test reports no answer', j(r.json));

  // Home Assistant
  r = await get('/api/desk/ha/states?ids=light.kitchen');
  ok(r.json?.configured === false && Array.isArray(r.json.entities) && r.json.entities.length === 0, 'Home Assistant: setup state', j(r.json));
  r = await post('/api/desk/ha/toggle/light.kitchen');
  ok(r.status === 400 && /not allowed/.test(r.json?.error || ''), 'Home Assistant toggle refused', j(r.json));
  r = await post('/api/desk/ha/test', { url: 'not a url', token: 'x' });
  ok(/Check the address/.test(r.json?.result || ''), 'Home Assistant test checks the address', j(r.json));

  // Docker
  r = await get('/api/desk/docker');
  ok(r.status === 200 && typeof r.json?.snapshot?.available === 'boolean' && Array.isArray(r.json.snapshot.containers) && r.json.control === false, 'Docker: state without control', j(r.json));
  r = await post('/api/desk/docker/abc123/stop');
  ok(r.status === 400 && /turned off/.test(r.json?.error || ''), 'Docker control refused without a widget allowing it', j(r.json));

  // Spotify, batteries
  r = await get('/api/desk/controls/spotify/state');
  ok(r.json?.connected === false && /Connect Spotify/.test(r.json.error), 'Spotify: setup state', j(r.json));
  r = await get('/api/desk/controls/spotify/connect');
  ok(r.status === 400 && /Client ID/.test(r.json?.error || ''), 'Spotify connect needs a client id', j(r.json));
  r = await post('/api/desk/controls/spotify/action/favorite');
  ok(r.json?.ok === false, 'Spotify action refused when not connected', j(r.json));
  r = await get('/api/desk/controls/spotify/callback?state=forged&code=x');
  ok(r.status === 400, 'Spotify callback refuses an unknown state');
  r = await get('/api/desk/batteries');
  ok(r.status === 200 && Array.isArray(r.json?.devices), 'batteries answer a list', j(r.json));
} catch (e) {
  console.log('FAIL exception', e.stack);
  fails++;
} finally {
  if (server) { server.kill(); await sleep(500); if (fails) console.log(server.log.slice(-2000)); }
}

console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
