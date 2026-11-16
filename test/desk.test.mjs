// Desk panel API core (/api/desk/*): auth, state, settings, webhooks, rules, feed proxy, command widgets, processes.
// Runs without the desk helper or any integration.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'desk');
const PORT = 7802, BASE = `http://127.0.0.1:${PORT}`, API = '/api/desk';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };

let cookie = '';
const req = async (method, p, body, headers = {}, { session = true, raw = false } = {}) => {
  const h = { Origin: BASE, ...(raw ? {} : { 'Content-Type': 'application/json' }), ...(session && cookie ? { Cookie: cookie } : {}), ...headers };
  const res = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie'); if (sc && session) cookie = sc.split(';')[0];
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
};

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
const hub = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
  env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: path.join(TMP, 'data') }, stdio: ['ignore', 'pipe', 'pipe'],
});
let log = ''; hub.stdout.on('data', (d) => { log += d; }); hub.stderr.on('data', (d) => { log += d; });

try {
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/auth/state'); break; } catch { await sleep(300); } }

  // --- auth ---
  ok((await req('GET', API + '/state')).status === 401, 'state needs a session');
  ok((await req('POST', API + '/push/x', 'v', { 'Content-Type': 'text/plain' }, { raw: true })).status === 401, 'push needs a session or an API key');
  await req('POST', '/api/auth/setup', { passcode: 'desk-test-passcode' });
  ok((await req('GET', API + '/nope')).status === 404, 'unknown desk path is a JSON 404');

  // --- state ---
  const st = (await req('GET', API + '/state')).json;
  const keys = ['ts', 'host', 'cfgVersion', 'pushVersion', 'evSeq', 'events', 'pc', 'media', 'audio', 'ping', 'rules', 'rulesPaused', 'privacy', 'obs', 'toggles'];
  ok(st && keys.every((k) => k in st), 'state has every PhoneBox field', JSON.stringify(st && keys.filter((k) => !(k in st))));
  ok(Array.isArray(st.events) && st.events.length === 0 && Array.isArray(st.rules), 'no events without ?ev, rules is a list');

  // --- settings ---
  const g = await req('GET', API + '/settings');
  const v0 = g.headers.get('x-config-version');
  ok(g.status === 200 && v0 && Array.isArray(g.json.pages) && g.json.pages.length > 0, 'settings come with X-Config-Version and pages from templates', v0);
  const cfg = g.json;
  cfg.pages = [
    { id: 'p', title: 'Test', icon: 'T', widgets: [
      { id: 'w', type: 'command', x: 0, y: 0, w: 4, h: 2, options: { title: 'Echo', interval: 60, command: 'echo desk-widget-ok', commandUnix: 'echo desk-widget-ok' } },
      { id: 'procs', type: 'processes', x: 4, y: 0, w: 8, h: 6, options: { allowKill: true } },
    ] },
  ];
  cfg.homeAssistant = { url: 'http://ha.invalid:8123', token: 'secret-ha-token' };
  let s = await req('PUT', API + '/settings', cfg, { 'X-Config-Version': v0 });
  ok(s.status === 200 && s.json.version > Number(v0), 'saving bumps the version', JSON.stringify(s.json));
  const v1 = s.json.version;
  ok((await req('PUT', API + '/settings', cfg, { 'X-Config-Version': v0 })).status === 409, 'a save over a newer version is refused');
  ok((await req('PUT', API + '/settings', 'x', { 'Content-Type': 'text/plain' }, { raw: true })).status === 415, 'settings must be JSON');
  const bad = structuredClone(cfg); bad.shortcuts = [{ label: 'Empty', cmd: '' }];
  ok((await req('PUT', API + '/settings', bad)).status === 400, 'a shortcut without a command is refused');
  const g2 = await req('GET', API + '/settings');
  ok(g2.json.homeAssistant.token === '••••••••' && !g2.text.includes('secret-ha-token'), 'secrets are masked on GET');
  s = await req('PUT', API + '/settings', g2.json, { 'X-Config-Version': g2.headers.get('x-config-version') });
  ok(s.status === 200, 'saving the masked settings back works');
  const st2 = (await req('GET', API + '/state')).json;
  ok(st2.cfgVersion === s.json.version && s.json.version > v1, 'state reports the new config version');
  const pub = await req('GET', API + '/config');
  const w = pub.json?.config?.pages?.[0]?.widgets?.[0];
  ok(w && w.type === 'command' && !('command' in (w.options || {})) && w.options.title === 'Echo', 'panel config hides the widget command', JSON.stringify(w));
  ok(!pub.text.includes('secret-ha-token') && !pub.text.includes('ha.invalid'), 'panel config carries no Home Assistant details');

  // --- command widget: only the saved command ---
  ok((await req('GET', API + '/widget/p/nope')).status === 404, 'unknown command widget is 404');
  let out = null;
  for (let i = 0; i < 40; i++) {
    const r = await req('GET', API + '/widget/p/w?command=' + encodeURIComponent('echo injected'));
    if (r.json?.output) { out = r.json; break; }
    await sleep(250);
  }
  ok(out && out.output === 'desk-widget-ok' && out.ok === true, 'command widget runs its saved command, not the query', JSON.stringify(out));

  // --- webhooks with a Tethernet API key ---
  const key = (await req('POST', '/api/ai/keys', { name: 'desk-test' })).json.key;
  const bearer = { Authorization: `Bearer ${key}` };
  let r = await req('POST', API + '/push/temp?ttl=60', '21.5', { ...bearer, 'Content-Type': 'text/plain' }, { session: false, raw: true });
  ok(r.status === 200 && r.json.ok && r.json.key === 'temp', 'push with an API key', r.text);
  r = await req('POST', API + '/push/bad key', 'x', { ...bearer, 'Content-Type': 'text/plain' }, { session: false, raw: true });
  ok(r.status === 400, 'push refuses a bad key name');
  const items = (await req('GET', API + '/push')).json.items;
  ok(items.temp?.data === 21.5 && items.temp.expiresAt > Date.now(), 'pushed text becomes a number with a TTL', JSON.stringify(items.temp));
  ok((await req('GET', API + '/push', undefined, bearer, { session: false })).status === 401, 'reading pushed values needs a session');
  ok((await req('POST', API + '/rules/pause?minutes=5', undefined, bearer, { session: false })).status === 401, 'an API key opens only the webhook routes');
  r = await req('POST', API + '/notify', { title: 'Build', text: 'done', level: 'ok' }, bearer, { session: false });
  ok(r.status === 200 && r.json.kind === 'notify' && r.json.seq > 0, 'notify with an API key', r.text);
  ok((await req('POST', API + '/notify', {}, bearer, { session: false })).status === 400, 'notify needs a text or a title');
  r = await req('POST', API + '/goto/p?countdown=99', undefined, bearer, { session: false });
  ok(r.status === 200 && r.json.data.page === 'p' && r.json.data.countdown === 30, 'goto with an API key, countdown clamped', r.text);
  r = await req('POST', API + '/goto/p');
  ok(r.status === 200 && r.json.kind === 'goto', 'goto with a session');
  ok((await req('POST', API + '/refresh?reload=1')).json.kind === 'reload', 'refresh ?reload=1 asks for a reload');
  const evs = (await req('GET', API + '/state?ev=0')).json.events;
  ok(evs.map((e) => e.kind).join(',') === 'notify,goto,goto,reload', 'state ?ev=0 replays the events', JSON.stringify(evs.map((e) => e.kind)));
  ok((await req('DELETE', API + '/push/temp')).status === 200 && !(await req('GET', API + '/push')).json.items.temp, 'delete a pushed value');

  // --- rules ---
  r = await req('POST', API + '/rules/pause?minutes=5');
  ok(r.status === 200 && r.json.pausedUntil > Date.now(), 'rules pause', r.text);
  ok((await req('GET', API + '/state')).json.rulesPaused === r.json.pausedUntil, 'state shows the pause');
  r = await req('POST', API + '/rules/pause?minutes=0');
  ok(r.json.pausedUntil === null, 'rules resume');
  ok((await req('POST', API + '/rules/test', { then: 'explode' })).status === 400, 'rule test refuses an unknown action');
  r = await req('POST', API + '/rules/test', { name: 'Hello', then: 'push', key: 'ruled', pushValue: 'on' });
  ok(r.status === 200 && (await req('GET', API + '/push')).json.items.ruled?.data === 'on', 'rule test runs a push action');

  // --- feed proxy ---
  ok((await req('GET', API + '/proxy?url=' + encodeURIComponent('https://example.com/'))).status === 400, 'proxy refuses a host off the allowlist');
  ok((await req('GET', API + '/proxy?url=' + encodeURIComponent('http://api.open-meteo.com/v1/forecast'))).status === 400, 'proxy refuses plain http');
  ok((await req('GET', API + '/proxy?url=' + encodeURIComponent('https://api.open-meteo.com:8443/x'))).status === 400, 'proxy refuses another port');

  // --- shortcuts ---
  r = await req('POST', API + '/run/does-not-exist');
  ok(r.status === 500 && /no such shortcut/.test(r.json?.detail || ''), 'run refuses a shortcut that is not saved', r.text);

  // --- processes ---
  let procs = null;
  for (let i = 0; i < 30; i++) {
    procs = (await req('GET', API + '/procs?top=5')).json;
    if (procs?.groups?.length) break;
    await sleep(500);
  }
  ok(procs && Number.isInteger(procs.total) && Number.isInteger(procs.groupCount) && Array.isArray(procs.groups) && procs.groups.length <= 5, 'procs list', JSON.stringify(procs)?.slice(0, 200));
  if (procs?.groups?.length) {
    const p = procs.groups[0];
    ok(['name', 'title', 'count', 'cpu', 'memMb', 'locked', 'hasIcon'].every((k) => k in p), 'process group shape', JSON.stringify(p));
  }
  r = await req('POST', API + '/procs/kill?name=svchost');
  ok(r.status === 409 && /protected/.test(r.json?.error || ''), 'protected processes are not ended', r.text);
  r = await req('POST', API + '/procs/kill?pid=' + hub.pid);
  ok(r.status === 409, 'Tethernet does not end itself', r.text);
  const noKill = (await req('GET', API + '/settings'));
  noKill.json.pages[0].widgets = noKill.json.pages[0].widgets.filter((x) => x.type !== 'processes');
  await req('PUT', API + '/settings', noKill.json);
  ok((await req('POST', API + '/procs/kill?name=notepad')).status === 403, 'ending processes needs a processes widget that allows it');

  // --- fans card: speeds and the profile switch (never sends a real profile: only refusals are exercised) ---
  r = await req('GET', API + '/fans');
  ok(r.status === 200 && Array.isArray(r.json?.fans) && r.json?.profile && Array.isArray(r.json.profile.modes) && r.json.profile.modes.map((m) => m.key).join() === 'silent,balanced,turbo,manual',
    'fans card data: speeds plus the four profiles in order', r.text);
  ok(typeof r.json.profile.allowed === 'boolean' && typeof r.json.profile.available === 'boolean', 'fans card says whether profile control is on');
  ok((await req('POST', API + '/fan?mode=bogus')).status === 400, 'an unknown fan profile is refused');
  ok((await req('POST', API + '/fan')).status === 400, 'a fan profile is required');
  const fanCfg = (await req('GET', API + '/settings')).json;
  fanCfg.pages[0].widgets.push({ id: 'fans-off', type: 'fans', x: 0, y: 0, w: 4, h: 3, options: { profile: false } });
  fanCfg.pages = fanCfg.pages.map((pg) => ({ ...pg, widgets: pg.widgets.filter((w) => w.type !== 'fans' || w.id === 'fans-off') }));
  await req('PUT', API + '/settings', fanCfg);
  ok((await req('POST', API + '/fan?mode=silent')).status === 403, 'the profile switch is refused when every Fans card turned it off');

  // --- stubs ---
  ok((await req('GET', API + '/catalog')).json?.cols === 12, 'catalog');
  ok((await req('GET', API + '/lan')).json?.handledBy === 'tethernet', 'pairing is handled by Tethernet');
  ok(Array.isArray((await req('GET', API + '/phones')).json), 'phones list');
  ok(Array.isArray((await req('GET', API + '/calendar')).json?.events), 'calendar snapshot');
  ok((await req('POST', API + '/volume?level=50')).status === 400 || process.platform === 'win32', 'volume without the helper answers 400');
} catch (e) {
  fails++;
  console.error('FAIL threw', e);
} finally {
  hub.kill();
}
if (fails) console.log(log.slice(-3000));
console.log(fails ? `\n${fails} desk check(s) failed` : '\nAll desk checks passed');
process.exit(fails ? 1 : 0);
