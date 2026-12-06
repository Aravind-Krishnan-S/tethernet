// Switching Tailscale accounts: the hub passes requests to the built-in Tailscale (here a fake that records them), or to the
// Tailscale app's `switch` command (here a fake script). No real Tailscale, account or network is involved.
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseSwitchList } from '../server/netaccounts.js';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'netaccounts');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}${c ? '' : ' ' + x}`); if (!c) fails++; };

// ---------- the parser for `tailscale switch --list` ----------
const parsed = parseSwitchList(`ID    Tailnet              Account
a1b2c  example.ts.net       me@example.com
d3e4f*  other-team.ts.net   you@work.example
`);
ok(parsed.length === 2 && parsed[0].id === 'a1b2c' && !parsed[0].current && parsed[1].id === 'd3e4f' && parsed[1].current && parsed[1].login === 'you@work.example' && parsed[1].tailnet === 'other-team.ts.net', 'the Tailscale app’s account list is parsed, the one in use is marked', JSON.stringify(parsed));
ok(parseSwitchList('').length === 0 && parseSwitchList('ID  Tailnet  Account\n').length === 0, 'an empty list is fine');
ok(parseSwitchList('; rm -rf /  evil  evil\n$(calc)  a  b\n').length === 0, 'rows with odd ids are ignored');

// ---------- a fake built-in Tailscale ----------
const TOKEN = 'secret-token-for-the-test';
const seen = [];
let accounts = [{ id: 'p1', login: 'me@example.com', tailnet: 'example.ts.net', dnsName: 'laptop.example.ts.net', current: true }, { id: 'p2', login: 'you@work.example', tailnet: 'work.ts.net', dnsName: 'laptop.work.ts.net', current: false }];
let authURL = null, failNext = false;
const side = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; });
  req.on('end', () => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, origin: req.headers.origin || null, body });
    const send = (code, v) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: 'unauthorized' });
    if (failNext) { failNext = false; return send(400, { error: 'Couldn’t switch: profile not found' }); }
    const b = body ? JSON.parse(body) : {};
    if (req.url === '/accounts') return send(200, { accounts, state: authURL ? 'NeedsLogin' : 'Running', ...(authURL ? { authURL } : {}) });
    if (req.url === '/accounts/switch') { accounts = accounts.map((a) => ({ ...a, current: a.id === b.id })); authURL = null; return send(200, { ok: true }); }
    if (req.url === '/accounts/add') { accounts = [...accounts.map((a) => ({ ...a, current: false })), { id: '', login: '', current: true, signedOut: true }]; authURL = 'https://login.tailscale.com/a/abc123'; return send(200, { ok: true }); }
    if (req.url === '/accounts/remove') { accounts = accounts.filter((a) => a.id !== b.id); return send(200, { ok: true }); }
    if (req.url === '/accounts/signout') { authURL = 'https://login.tailscale.com/a/again'; return send(200, { ok: true }); }
    send(404, {});
  });
});
await new Promise((r) => side.listen(7846, '127.0.0.1', r));

// ---------- a fake Tailscale CLI (for the "Tailscale app" mode) ----------
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
const cliPre = path.join(TMP, 'fake-tailscale-preload.mjs');
fs.writeFileSync(cliPre, `
import fs from 'node:fs';
import path from 'node:path';
// Only acts when this node is the fake tailscale (a copy of node named fake-tailscale); the hub itself ignores it.
if (/^fake-tailscale/i.test(path.basename(process.execPath))) {
  const log = ${JSON.stringify(path.join(TMP, 'cli.log'))};
  const a = process.argv.slice(1); if (a[0]) a[0] = path.basename(a[0]); // node resolves the first word to a file path
  fs.appendFileSync(log, JSON.stringify(a) + '\\n');
  if (a[0] === 'switch' && a[1] === '--list') { console.log('ID    Tailnet        Account\\nq1   one.ts.net    one@example.com\\nq2*  two.ts.net    two@example.com'); }
  else if (a[0] === 'switch' && a[1] === 'nope') { console.error('error: profile not found'); process.exit(1); }
  else if (a[0] === 'status') { console.log(JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'x.two.ts.net.', TailscaleIPs: ['100.64.0.2'], HostName: 'x' }, CurrentTailnet: { Name: 'two.ts.net' }, Peer: {} })); }
  process.exit(0);
}
`);
const cliBin = path.join(TMP, process.platform === 'win32' ? 'fake-tailscale.exe' : 'fake-tailscale');
fs.copyFileSync(process.execPath, cliBin);
fs.chmodSync(cliBin, 0o755);

function startHub(port, env) {
  return spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
    env: { ...process.env, TETHER_PORT: String(port), TETHER_DATA: path.join(TMP, 'data' + port), TETHER_NO_LOCAL_WORKER: '1', ...env }, stdio: 'ignore',
  });
}
function client(port) {
  const base = `http://127.0.0.1:${port}`; let cookie = '';
  const req = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, { method, headers: { Origin: base, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const text = await res.text();
    return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  };
  const up = async () => { for (let i = 0; i < 60; i++) { try { await fetch(base + '/api/auth/state'); return; } catch { await sleep(300); } } };
  return { req, up, base };
}

const OPEN_LOG = path.join(TMP, 'opened.log');
const hubA = startHub(7845, { TETHER_TSNET_STATUS: 'http://127.0.0.1:7846/status', TETHER_NET_TOKEN: TOKEN, TETHER_OPEN_LOG: OPEN_LOG });
const hubB = startHub(7847, { TAILSCALE_BIN: cliBin, NODE_OPTIONS: `--import ${new URL('file:///' + cliPre.replace(/\\/g, '/')).href}` });
try {
  const A = client(7845), B = client(7847);
  await A.up(); await B.up();
  await A.req('POST', '/api/auth/setup', { passcode: 'net-test-passcode' }); await B.req('POST', '/api/auth/setup', { passcode: 'net-test-passcode' });

  // ----- built-in Tailscale -----
  const anon = await fetch('http://127.0.0.1:7845/api/net/accounts', { headers: { Origin: 'http://127.0.0.1:7845' } });
  ok(anon.status === 401, 'without signing in to Tethernet, nothing can be read or changed', String(anon.status));

  let r = await A.req('GET', '/api/net/accounts');
  ok(r.status === 200 && r.json.mode === 'builtin' && r.json.accounts.length === 2 && r.json.accounts[0].current && r.json.canAdd === true, 'built-in mode lists the accounts', r.text);
  const accountCall = seen.find((call) => call.url === '/accounts');
  ok(accountCall?.auth === `Bearer ${TOKEN}` && accountCall.origin === null, 'the hub talks to it with the private token and no Origin header');
  ok(!r.text.includes(TOKEN), 'the token never appears in what the browser receives');

  r = await A.req('POST', '/api/net/accounts/switch', { id: 'p2' });
  ok(r.status === 200 && r.json.accounts.find((a) => a.id === 'p2').current && !r.json.accounts.find((a) => a.id === 'p1').current, 'switching moves the current mark', r.text);
  ok(JSON.parse(seen.find((s) => s.url === '/accounts/switch').body).id === 'p2', 'the chosen account id is what was sent');

  for (const bad of [undefined, '', 'a b', '../x', 'x'.repeat(80), 5, { id: 'p1' }]) {
    r = await A.req('POST', '/api/net/accounts/switch', { id: bad });
    ok(r.status === 400, `a bad account id is refused (${JSON.stringify(bad)?.slice(0, 20)})`, String(r.status));
  }
  const before = seen.length;
  failNext = true;
  r = await A.req('POST', '/api/net/accounts/switch', { id: 'p1' });
  ok(r.status === 400 && /profile not found/.test(r.json.error), 'a refusal from Tailscale reaches you in plain words', r.text);
  ok(seen.length === before + 1, 'and nothing else was sent');

  r = await A.req('POST', '/api/net/accounts/add', {});
  ok(r.status === 200 && r.json.authURL === 'https://login.tailscale.com/a/abc123' && r.json.state === 'NeedsLogin', 'adding an account returns the sign-in link', r.text);
  ok(r.json.accounts.some((a) => a.current && a.signedOut), 'and a waiting, unnamed account marked current');

  r = await A.req('POST', '/api/net/accounts/open-login', {});
  ok(r.status === 200 && fs.readFileSync(OPEN_LOG, 'utf8').trim() === 'https://login.tailscale.com/a/abc123', 'the sign-in page Tailscale reported is opened on this computer, nothing sent by the page');
  authURL = 'https://evil.example/phish';
  r = await A.req('POST', '/api/net/accounts/open-login', {});
  ok(r.status === 400 && !fs.readFileSync(OPEN_LOG, 'utf8').includes('evil'), 'an address that is not Tailscale’s own sign-in page is never opened');
  authURL = 'https://login.tailscale.com/a/abc123';
  r = await A.req('POST', '/api/net/accounts/open-login', {}, { 'X-Forwarded-For': '100.64.1.2' });
  ok(r.status === 403 && fs.readFileSync(OPEN_LOG, 'utf8').trim().split('\n').length === 1, 'a phone or another computer cannot make this PC open a browser (403), nothing extra is opened');

  r = await A.req('POST', '/api/net/accounts/remove', { id: 'p1' });
  ok(r.status === 400, 'removing needs a confirmation', String(r.status));
  r = await A.req('POST', '/api/net/accounts/remove', { id: 'p1', confirm: true });
  ok(r.status === 200 && !r.json.accounts.some((a) => a.id === 'p1'), 'a confirmed removal works');

  r = await A.req('POST', '/api/net/accounts/signout', {});
  ok(r.status === 400, 'signing out needs a confirmation');
  r = await A.req('POST', '/api/net/accounts/signout', { confirm: true });
  ok(r.status === 200, 'a confirmed sign-out works');

  // a wrong token (the app and hub disagree) is reported as a problem, not as a login failure
  side.removeAllListeners('request');
  side.on('request', (q, s) => { s.writeHead(401); s.end('{"error":"unauthorized"}'); });
  r = await A.req('GET', '/api/net/accounts');
  ok(r.status === 502, 'a sidecar that refuses the token is a 502, not a sign-out of your Tethernet session', String(r.status));

  const audit = JSON.stringify((await A.req('GET', '/api/security/audit')).json?.events || []);
  ok(/tailscale account switched/.test(audit) && /tailscale account added/.test(audit) && /tailscale account removed/.test(audit) && /tailscale signed out/.test(audit), 'every change is in the audit log');
  ok(!/@example|@work/.test(audit), 'and the audit log never holds an e-mail address');

  // ----- Tailscale app (command line) -----
  r = await B.req('GET', '/api/net/accounts');
  ok(r.status === 200 && r.json.mode === 'cli' && r.json.accounts.length === 2 && r.json.accounts[1].current && r.json.canAdd === false, 'with the Tailscale app, accounts come from `tailscale switch --list`', r.text);
  r = await B.req('POST', '/api/net/accounts/switch', { id: 'q1' });
  ok(r.status === 200, 'switching runs `tailscale switch q1`', r.text);
  const log = fs.readFileSync(path.join(TMP, 'cli.log'), 'utf8');
  ok(/\["switch","q1"\]/.test(log), 'with exactly that id as one argument');
  r = await B.req('POST', '/api/net/accounts/switch', { id: 'nope' });
  ok(r.status === 400 && /profile not found/.test(r.json.error), 'an error from the Tailscale app is shown');
  r = await B.req('POST', '/api/net/accounts/switch', { id: 'q1; calc' });
  ok(r.status === 400 && !/calc/.test(fs.readFileSync(path.join(TMP, 'cli.log'), 'utf8')), 'an id with a shell command in it never reaches the Tailscale app');
  r = await B.req('POST', '/api/net/accounts/add', {});
  ok(r.status === 400 && /Tailscale app/.test(r.json.error), 'adding is explained, not attempted, in this mode');
} catch (e) { fails++; console.error('FAIL threw', e); }
finally { hubA.kill(); hubB.kill(); side.close(); }
console.log(fails ? `\n${fails} check(s) failed` : '\nAll account-switching checks passed');
process.exit(fails ? 1 : 0);
