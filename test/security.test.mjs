// Security behaviour: host allow-list, headers, passcode policy, lockout, session management, audit, IP-geo opt-in.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'security');
const PORT = 7795;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}${c ? '' : ' ' + x}`); if (!c) fails++; };

fs.rmSync(TMP, { recursive: true, force: true }); fs.mkdirSync(TMP, { recursive: true });
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
  env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: TMP }, stdio: 'ignore',
});
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 60; i++) { try { await fetch(base + '/api/auth/state'); break; } catch { await sleep(300); } }

// Raw request so we can set a Host header fetch won't let us.
const raw = (p, host, headers = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port: PORT, path: p, headers: { Host: host, ...headers } }, (res) => { res.resume(); res.on('end', () => resolve(res)); });
  r.on('error', reject); r.end();
});

let cookie = '';
const call = async (method, p, body, headers = {}) => {
  const res = await fetch(base + p, { method, headers: { Origin: base, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => ({})) };
};

try {
  ok((await raw('/api/auth/state', 'evil.example.com')).statusCode === 421, 'unknown Host header is refused (DNS rebinding)');
  ok((await raw('/api/auth/state', 'localhost:7795')).statusCode === 200, 'localhost Host is accepted');
  ok((await raw('/api/auth/state', '100.64.1.2:7795')).statusCode === 200, 'tailnet IP Host is accepted');
  ok((await raw('/api/auth/state', '8.8.8.8')).statusCode === 421, 'public IP Host is refused');

  const st = await fetch(base + '/');
  ok(/script-src 'self'/.test(st.headers.get('content-security-policy') || ''), 'CSP header set');
  ok(st.headers.get('x-frame-options') === 'DENY' && st.headers.get('x-content-type-options') === 'nosniff', 'framing and sniffing headers set');
  const html = await st.text();
  ok(!/<script>/.test(html), 'no inline scripts in the page');

  ok((await call('POST', '/api/auth/setup', { passcode: 'short' })).status === 400, 'short passcode refused');
  ok((await call('POST', '/api/auth/setup', { passcode: 'aaaaaaaaaaaa' })).status === 400, 'repeated-character passcode refused');
  ok((await call('POST', '/api/auth/setup', { passcode: 'correct horse battery' })).status === 200, 'strong passcode accepted');
  ok((await call('GET', '/api/system')).status === 200, 'signed in after setup');
  ok((await call('POST', '/api/auth/setup', { passcode: 'another strong passcode' })).status === 409, 'a signed-in session cannot replace the passcode');
  ok((await call('POST', '/api/terminals/kill', { id: 'x' }, { 'Content-Type': 'application/json' })).status !== 500, 'unknown terminal id does not crash');
  const big = await fetch(base + '/api/apps/favorite', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ id: 'x'.repeat(300_000) }) });
  ok(big.status === 413, 'oversized JSON body is refused');

  const sess = await call('GET', '/api/security/sessions');
  ok(sess.status === 200 && sess.json.sessions.length === 1 && sess.json.sessions[0].current, 'session list shows this browser');

  // second device
  const first = cookie; cookie = '';
  ok((await call('POST', '/api/auth/login', { passcode: 'correct horse battery' })).status === 200, 'second login works');
  const second = cookie;
  const list = (await call('GET', '/api/security/sessions')).json.sessions;
  ok(list.length === 2, 'two sessions listed');
  const other = list.find((s) => !s.current);
  ok((await call('POST', '/api/security/sessions/revoke', { id: other.id })).json.revoked === 1, 'other session revoked');
  cookie = first;
  ok((await call('GET', '/api/system')).status === 401, 'revoked session is signed out');
  cookie = second;
  ok((await call('GET', '/api/system')).status === 200, 'current session unaffected');

  // sessions are stored hashed: the cookie value must not appear in the database
  {
    const { DatabaseSync } = await import('node:sqlite');
    const rows = new DatabaseSync(path.join(TMP, 'tether.db'), { readOnly: true }).prepare('SELECT token FROM sessions').all();
    const cookieValue = cookie.split('=')[1];
    ok(rows.length > 0 && rows.every((r) => r.token.length === 64) && !rows.some((r) => r.token === cookieValue), 'session tokens are stored hashed');
  }

  ok((await call('POST', '/api/security/settings', { ipGeo: true })).json.ipGeo === true, 'IP geolocation can be turned on');
  ok((await call('POST', '/api/security/settings', { ipGeo: false })).json.ipGeo === false, 'and off again');
  const audit = (await call('GET', '/api/security/audit')).json.events;
  ok(audit.some((e) => e.action === 'passcode set') && audit.some((e) => e.action === 'signed out a device'), 'audit log records sensitive actions');

  const cross = await call('POST', '/api/lock', {}, { Origin: 'http://evil.example.com' });
  ok(cross.status === 403, 'cross-site POST blocked');

  // lockout (no cookie)
  cookie = '';
  let last;
  for (let i = 0; i < 6; i++) last = await call('POST', '/api/auth/login', { passcode: 'wrong-wrong-wrong' });
  ok(last.status === 429, 'repeated wrong passcodes lock sign-in', String(last.status));
  ok((await call('POST', '/api/auth/login', { passcode: 'correct horse battery' })).status === 429, 'even the right passcode waits during lockout');
} finally {
  srv.kill();
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
