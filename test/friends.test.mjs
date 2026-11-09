// Two hubs become friends through an invite link and signed requests.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'friends');
const PA = 7795, PB = 7796;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };
const procs = [];

function start(port, name) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir, { recursive: true });
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
    env: { ...process.env, TETHER_PORT: String(port), TETHER_DATA: dir, TETHER_FRIENDS_INSECURE: '1', TETHER_PUBLIC_URL: `http://127.0.0.1:${port}`, TETHER_NO_LOCAL_WORKER: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.log = ''; p.stdout.on('data', (d) => { p.log += d; }); p.stderr.on('data', (d) => { p.log += d; });
  procs.push(p);
}
async function up(port) { for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${port}/api/auth/state`); return; } catch { await sleep(300); } } throw new Error('server did not start'); }

function client(port) {
  const base = `http://127.0.0.1:${port}`;
  let cookie = '';
  const req = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: { Origin: base, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  return { get: (p) => req('GET', p), post: (p, b) => req('POST', p, b) };
}

const reencode = (code, patch) => Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(code, 'base64url').toString()), ...patch })).toString('base64url');

try {
  fs.rmSync(TMP, { recursive: true, force: true });
  start(PA, 'a'); start(PB, 'b');
  await up(PA); await up(PB);
  const a = client(PA), b = client(PB);
  ok((await a.get('/api/friends')).status === 401, 'friends list needs a session');
  await a.post('/api/auth/setup', { passcode: 'test-passcode-a1' });
  await b.post('/api/auth/setup', { passcode: 'test-passcode-b1' });
  await a.post('/api/friends/name', { name: 'Alice hub' });
  await b.post('/api/friends/name', { name: 'Bob hub' });

  const meA = (await a.get('/api/friends')).json.me;
  ok(/^tn_[A-Za-z0-9_-]{32}$/.test(meA.id), 'hub has an ID derived from its key', meA.id);

  // invite + accept
  let r = await a.post('/api/friends/invite', { label: 'for Bob', hours: 24 });
  ok(r.status === 200 && r.json.link.startsWith(`http://127.0.0.1:${PA}/join.html#`), 'invite link points at the join page', JSON.stringify(r.json));
  const code = r.json.code;
  ok((await fetch(`http://127.0.0.1:${PA}/join.html`)).status === 200, 'join page is public');
  ok((await a.get('/api/friends')).json.invites.length === 1, 'invite listed as open');

  r = await b.post('/api/friends/accept', { code: reencode(code, { p: crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64url') }) });
  ok(r.status === 400, 'invite with a swapped key is refused before contacting anyone', JSON.stringify(r.json));
  r = await b.post('/api/friends/accept', { code: reencode(code, { u: 'http://example.com' }) });
  ok(r.status === 400, 'invite pointing at a non-Tailscale address is refused', JSON.stringify(r.json));

  r = await b.post('/api/friends/accept', { code: `http://127.0.0.1:${PA}/join.html#${code}` });
  ok(r.status === 200 && r.json.name === 'Alice hub' && r.json.youCanReachThem && !r.json.theyCanReachYou, 'Bob accepts the full link', JSON.stringify(r.json));
  const fa = (await a.get('/api/friends')).json;
  ok(fa.friends.length === 1 && fa.friends[0].name === 'Bob hub' && fa.friends[0].theyCanReachYou && !fa.friends[0].youCanReachThem, 'Alice sees Bob as inbound', JSON.stringify(fa.friends));
  ok(fa.invites.length === 0, 'used invite is no longer open');
  const bobId = fa.friends[0].id;

  r = await b.post('/api/friends/accept', { code });
  ok(r.status === 403, 'the same link cannot be used twice', JSON.stringify(r.json));

  // checks
  r = await b.post('/api/friends/check', { id: meA.id });
  ok(r.status === 200 && !r.json.lastError, 'Bob can check Alice', JSON.stringify(r.json));
  r = await a.post('/api/friends/check', { id: bobId });
  ok(r.status === 409, 'Alice cannot call Bob until he invites her', JSON.stringify(r.json));

  // forged and unsigned calls
  r = await fetch(`http://127.0.0.1:${PA}/api/friends/ping`, { method: 'POST', body: '{}' });
  ok(r.status === 401, 'unsigned hub call is refused');
  const rogue = crypto.generateKeyPairSync('ed25519');
  const t = String(Date.now()), nonce = 'n1', body = '{}';
  const sig = crypto.sign(null, Buffer.from(`TN1\nPOST\n/api/friends/ping\n${t}\n${nonce}\n${crypto.createHash('sha256').update(body).digest('hex')}`), rogue.privateKey).toString('base64url');
  r = await fetch(`http://127.0.0.1:${PA}/api/friends/ping`, { method: 'POST', body, headers: { 'x-tethernet-hub': bobId, 'x-tethernet-ts': t, 'x-tethernet-nonce': nonce, 'x-tethernet-sig': sig } });
  ok(r.status === 401, 'a call claiming Bob’s ID but signed by another key is refused');
  r = await fetch(`http://127.0.0.1:${PA}/api/friends/handshake`, { method: 'POST', body: JSON.stringify({ invite: 'x', secret: 'y', hub: {} }) });
  ok(r.status === 401, 'handshake without a signature is refused');

  // cancelled invite
  r = await a.post('/api/friends/invite', { label: 'cancel me' });
  await a.post('/api/friends/invite/cancel', { id: r.json.id });
  ok((await b.post('/api/friends/accept', { code: r.json.code })).status === 403, 'cancelled invite cannot be used');

  // both directions
  r = await b.post('/api/friends/invite', { label: 'for Alice' });
  r = await a.post('/api/friends/accept', { code: r.json.code });
  ok(r.status === 200 && r.json.youCanReachThem && r.json.theyCanReachYou, 'after inviting back, both directions work', JSON.stringify(r.json));
  ok((await a.post('/api/friends/check', { id: bobId })).status === 200, 'Alice can now check Bob');

  // seeing devices: off by default, "ask" needs an answer, "always" just works
  r = await b.post('/api/friends/view-devices', { id: meA.id });
  ok(r.status === 403, 'devices are not shared by default', JSON.stringify(r.json));
  await a.post('/api/friends/permission', { id: bobId, devices: 'ask' });
  r = await b.post('/api/friends/view-devices', { id: meA.id });
  ok(r.status === 200 && r.json.status === 'pending' && r.json.request, '"ask me each time" makes a pending request', JSON.stringify(r.json));
  const reqId = r.json.request;
  let pend = (await a.get('/api/friends')).json.requests;
  ok(pend.length === 1 && pend[0].name === 'Bob hub', 'Alice sees Bob’s request', JSON.stringify(pend));
  r = await b.post('/api/friends/view-devices', { id: meA.id, request: reqId });
  ok(r.json?.status === 'pending' && r.json.request === reqId, 'asking again reuses the same request', JSON.stringify(r.json));
  r = await b.post('/api/friends/view-devices', { id: meA.id });
  ok(r.json?.request === reqId && (await a.get('/api/friends')).json.requests.length === 1, 'asking again without the id adds no second prompt', JSON.stringify(r.json));
  await a.post('/api/friends/requests/decide', { id: reqId, decision: 'deny' });
  r = await b.post('/api/friends/view-devices', { id: meA.id, request: reqId });
  ok(r.json?.status === 'denied', 'a denied request says so', JSON.stringify(r.json));
  r = await b.post('/api/friends/view-devices', { id: meA.id });
  await a.post('/api/friends/requests/decide', { id: r.json.request, decision: 'once' });
  r = await b.post('/api/friends/view-devices', { id: meA.id, request: r.json.request });
  ok(r.json?.status === 'ok' && Array.isArray(r.json.devices), '"allow once" lets Bob see the devices', JSON.stringify(r.json).slice(0, 200));
  ok((r.json.devices || []).every((d) => !('ips' in d) && !('lat' in d) && Object.keys(d).every((k) => ['name', 'os', 'online', 'lastSeen', 'hub'].includes(k))), 'only names, type and status are shared', JSON.stringify(r.json.devices?.[0]));
  await a.post('/api/friends/permission', { id: bobId, devices: 'off' });
  r = await b.post('/api/friends/view-devices', { id: meA.id });
  ok(r.status === 403, 'turning sharing off also ends an "allow once" window', JSON.stringify(r.json));
  await a.post('/api/friends/permission', { id: bobId, devices: 'always' });
  r = await b.post('/api/friends/view-devices', { id: meA.id });
  ok(r.json?.status === 'ok', '"always allow" needs no answer', JSON.stringify(r.json).slice(0, 120));
  r = await a.post('/api/friends/view-devices', { id: bobId });
  ok(r.status === 403, 'Alice can’t see Bob’s devices: his setting is still off', JSON.stringify(r.json));
  const log = (await a.get('/api/security/audit?limit=100')).json;
  ok(['friend.devices_asked', 'friend.devices_denied', 'friend.devices_viewed', 'friend.request_once', 'friend.permission'].every((x) => log.events.some((e) => e.action === x)), 'every request and look is logged', log.events.map((e) => e.action).join(','));
  ok(log.integrity?.ok && log.integrity.checked > 10, 'activity log hash chain verifies', JSON.stringify(log.integrity));

  // removal tells the other side
  r = await a.post('/api/friends/remove', { id: bobId });
  ok(r.status === 200 && r.json.told, 'Alice removes Bob and tells his hub', JSON.stringify(r.json));
  ok((await b.get('/api/friends')).json.friends.length === 0, 'Bob’s hub dropped Alice too');
  ok((await b.post('/api/friends/check', { id: meA.id })).status === 404, 'Bob can no longer reach Alice');

  const audit = (await a.get('/api/security/audit?limit=50')).json.events.map((e) => e.action);
  ok(['friend.added', 'friend.joined', 'friend.removed', 'friend.invite_created'].every((x) => audit.includes(x)), 'friend events are in the activity log', audit.join(','));
} catch (e) {
  console.log('ERROR', e);
  fails++;
} finally {
  for (const p of procs) p.kill();
  if (fails) for (const p of procs) console.log(p.log.slice(-1500));
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exitCode = fails ? 1 : 0;
}
