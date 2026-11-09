// Friends: other people's Tethernet hubs, connected by one-time invite links and signed requests. See docs/FRIENDS.md.
import crypto from 'node:crypto';
import os from 'node:os';
import { db, getSetting, setSetting } from './db.js';
import { audit } from './security.js';
import * as ts from './tailscale.js';

const now = () => Date.now();
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const sha256 = (data) => crypto.createHash('sha256').update(data).digest();
const httpError = (status, message) => Object.assign(new Error(message), { status });
const cleanName = (s, fallback = 'Tethernet hub') => String(s || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) || fallback;

// Tests run two hubs on 127.0.0.1 without HTTPS; real use only talks to Tailscale (*.ts.net) addresses.
const INSECURE = process.env.TETHER_FRIENDS_INSECURE === '1';
const MAX_SKEW_MS = 120_000;
const INVITE_MAX_HOURS = 168;
const MAX_OPEN_INVITES = 20;

// ---------- identity ----------

export function idFromPub(pubB64u) {
  return 'tn_' + b64u(sha256(Buffer.from(String(pubB64u), 'base64url'))).slice(0, 32);
}

const identity = (() => {
  let k = getSetting('friends.identity');
  if (!k) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    k = { pub: b64u(publicKey.export({ format: 'der', type: 'spki' })), priv: b64u(privateKey.export({ format: 'der', type: 'pkcs8' })) };
    setSetting('friends.identity', k);
  }
  return {
    pub: k.pub,
    id: idFromPub(k.pub),
    key: crypto.createPrivateKey({ key: Buffer.from(k.priv, 'base64url'), format: 'der', type: 'pkcs8' }),
  };
})();

function pubKey(pubB64u) {
  try { return crypto.createPublicKey({ key: Buffer.from(String(pubB64u), 'base64url'), format: 'der', type: 'spki' }); }
  catch { throw httpError(400, 'That public key is not valid.'); }
}
const sign = (text) => b64u(crypto.sign(null, Buffer.from(text), identity.key));
function verify(pubB64u, text, sigB64u) {
  try { return crypto.verify(null, Buffer.from(text), pubKey(pubB64u), Buffer.from(String(sigB64u || ''), 'base64url')); }
  catch { return false; }
}

export const hubId = identity.id;
export function hubName() { return cleanName(getSetting('friends.name'), os.hostname()); }
export function setHubName(name) { setSetting('friends.name', cleanName(name, os.hostname())); return hubName(); }

/** The address other hubs use to reach this one: TETHER_PUBLIC_URL, else this computer's Tailscale HTTPS name. */
export async function hubUrl() {
  if (process.env.TETHER_PUBLIC_URL) return process.env.TETHER_PUBLIC_URL.replace(/\/+$/, '');
  const self = await ts.selfDevice().catch(() => null);
  const dns = String(self?.dnsName || '').replace(/\.$/, '');
  return dns ? `https://${dns}` : null;
}

/** Only Tailscale names over HTTPS (plus loopback in tests): a hub never fetches an arbitrary address it was handed. */
export function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { throw httpError(400, 'That invite has no valid hub address.'); }
  const okHttps = u.protocol === 'https:' && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/i.test(u.hostname);
  const okTest = INSECURE && u.protocol === 'http:' && u.hostname === '127.0.0.1';
  if (!(okHttps || okTest) || u.username || u.password || (u.pathname !== '/' && u.pathname !== '')) {
    throw httpError(400, 'Invites only work between Tailscale HTTPS addresses (https://….ts.net).');
  }
  return u.origin;
}

// ---------- storage ----------

db.exec(`
  CREATE TABLE IF NOT EXISTS friends (
    id TEXT PRIMARY KEY, name TEXT, pub TEXT, url TEXT, created INTEGER, last_seen INTEGER, last_check INTEGER, last_error TEXT,
    inbound INTEGER DEFAULT 0, outbound INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS friend_invites (
    id TEXT PRIMARY KEY, hash TEXT, label TEXT, created INTEGER, expires INTEGER, used_at INTEGER, used_by TEXT
  );
`);

if (!db.prepare('PRAGMA table_info(friends)').all().some((c) => c.name === 'share_devices')) db.exec("ALTER TABLE friends ADD COLUMN share_devices TEXT DEFAULT 'off'");
db.exec(`
  -- A friend asking to see something this hub only shares "ask me each time".
  CREATE TABLE IF NOT EXISTS friend_requests (
    id TEXT PRIMARY KEY, friend_id TEXT, what TEXT, created INTEGER, status TEXT, decided_at INTEGER, expires INTEGER
  );
`);

export const SHARE = ['off', 'ask', 'always'];
const GRANT_MS = 10 * 60_000; // "allow once" lets them look for 10 minutes
const REQUEST_MS = 15 * 60_000; // an unanswered request lapses after 15 minutes

const getFriend = (id) => db.prepare('SELECT * FROM friends WHERE id = ?').get(String(id || ''));
const view = (f) => ({
  id: f.id, name: f.name, url: f.url, created: f.created, lastSeen: f.last_seen, lastCheck: f.last_check, lastError: f.last_error,
  theyCanReachYou: !!f.inbound, youCanReachThem: !!f.outbound, shareDevices: f.share_devices || 'off',
});

function upsertFriend({ id, name, pub, url, inbound = 0, outbound = 0 }) {
  const t = now();
  const old = getFriend(id);
  if (old && old.pub !== pub) throw httpError(409, 'A hub with this ID but a different key is already a friend.');
  if (old) {
    db.prepare('UPDATE friends SET name = ?, url = COALESCE(?, url), inbound = MAX(inbound, ?), outbound = MAX(outbound, ?), last_seen = ? WHERE id = ?')
      .run(name, url || null, inbound, outbound, t, id);
  } else {
    db.prepare('INSERT INTO friends (id, name, pub, url, created, last_seen, inbound, outbound) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, name, pub, url || null, t, t, inbound, outbound);
  }
  return getFriend(id);
}

export async function list() {
  db.prepare('DELETE FROM friend_invites WHERE expires < ? AND used_at IS NULL').run(now() - 7 * 86_400_000);
  return {
    me: { id: hubId, name: hubName(), url: await hubUrl() },
    friends: db.prepare('SELECT * FROM friends ORDER BY created DESC').all().map(view),
    requests: db.prepare("SELECT r.id, r.what, r.created, f.name, f.id AS friend FROM friend_requests r JOIN friends f ON f.id = r.friend_id WHERE r.status = 'pending' AND r.created > ? ORDER BY r.created DESC").all(now() - REQUEST_MS),
    invites: db.prepare('SELECT id, label, created, expires, used_at, used_by FROM friend_invites WHERE used_at IS NULL AND expires > ? ORDER BY created DESC').all(now())
      .map((i) => ({ id: i.id, label: i.label, created: i.created, expires: i.expires })),
  };
}

// ---------- invites ----------

export async function createInvite({ label, hours = 24 } = {}) {
  const url = await hubUrl();
  if (!url) throw httpError(409, 'This computer has no Tailscale address yet. Sign in to Tailscale and turn on HTTPS (see Setup guide).');
  const open = db.prepare('SELECT COUNT(*) AS n FROM friend_invites WHERE used_at IS NULL AND expires > ?').get(now()).n;
  if (open >= MAX_OPEN_INVITES) throw httpError(429, `You already have ${open} open invites. Cancel some first.`);
  const h = Math.min(INVITE_MAX_HOURS, Math.max(1, Number(hours) || 24));
  const id = b64u(crypto.randomBytes(9));
  const secret = b64u(crypto.randomBytes(32));
  const expires = now() + h * 3_600_000;
  db.prepare('INSERT INTO friend_invites (id, hash, label, created, expires) VALUES (?, ?, ?, ?, ?)')
    .run(id, b64u(sha256(secret)), cleanName(label, 'Invite'), now(), expires);
  const code = b64u(JSON.stringify({ v: 1, u: url, h: hubId, p: identity.pub, i: id, s: secret, n: hubName() }));
  return { id, expires, code, link: `${url}/join.html#${code}` };
}

export function cancelInvite(id) {
  db.prepare('DELETE FROM friend_invites WHERE id = ? AND used_at IS NULL').run(String(id || ''));
}

export function parseCode(raw) {
  let s = String(raw || '').trim();
  const hash = s.indexOf('#'); if (hash > -1) s = s.slice(hash + 1);
  s = s.replace(/^\/?friends\?invite=/, '').replace(/^invite=/, '');
  let c;
  try { c = JSON.parse(Buffer.from(s, 'base64url').toString('utf8')); } catch { throw httpError(400, 'That doesn’t look like a Tethernet invite.'); }
  if (c?.v !== 1 || !c.u || !c.h || !c.p || !c.i || !c.s) throw httpError(400, 'That invite is incomplete. Ask for a new link.');
  if (idFromPub(c.p) !== c.h) throw httpError(400, 'That invite’s hub ID doesn’t match its key. Ask for a new link.');
  return { url: checkUrl(c.u), id: c.h, pub: c.p, invite: String(c.i), secret: String(c.s), name: cleanName(c.n) };
}

// ---------- outgoing signed calls ----------

const MAX_REPLY = 64 * 1024;

async function call(baseUrl, path, body, { signedBy = identity } = {}) {
  const text = JSON.stringify(body ?? {});
  const t = String(now());
  const nonce = b64u(crypto.randomBytes(12));
  const sig = sign(`TN1\nPOST\n${path}\n${t}\n${nonce}\n${sha256(text).toString('hex')}`);
  let res;
  try {
    res = await fetch(checkUrl(baseUrl) + path, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/json', 'x-tethernet-hub': signedBy.id, 'x-tethernet-ts': t, 'x-tethernet-nonce': nonce, 'x-tethernet-sig': sig },
      body: text,
    });
  } catch (e) {
    throw httpError(502, e.name === 'TimeoutError' ? 'Their hub didn’t answer in time.' : 'Couldn’t reach their hub. Is their computer on, and have they shared it with you in Tailscale?');
  }
  const raw = await res.text();
  if (raw.length > MAX_REPLY) throw httpError(502, 'Their hub sent an oversized reply.');
  let json = {};
  try { json = raw ? JSON.parse(raw) : {}; } catch { throw httpError(502, 'Their address answered, but not as a Tethernet hub.'); }
  if (!res.ok) throw httpError(res.status === 401 || res.status === 403 ? 403 : 502, json.error || `Their hub said ${res.status}.`);
  return { json, nonce };
}

export async function accept(rawCode) {
  const c = parseCode(rawCode);
  if (c.id === hubId) throw httpError(400, 'That invite is from this hub. Send it to a friend instead.');
  const me = { id: hubId, pub: identity.pub, name: hubName(), url: await hubUrl() };
  const { json } = await call(c.url, '/api/friends/handshake', { invite: c.invite, secret: c.secret, hub: me });
  // The reply must be signed by the key in the invite, so a different machine at that address can't stand in for it.
  if (!verify(c.pub, `TN1-WELCOME\n${c.id}\n${hubId}\n${c.invite}`, json.sig)) throw httpError(502, 'Their reply wasn’t signed by the hub that sent the invite. Not connected.');
  const f = upsertFriend({ id: c.id, name: cleanName(json.name, c.name), pub: c.pub, url: c.url, outbound: 1 });
  db.prepare('UPDATE friends SET last_check = ?, last_error = NULL WHERE id = ?').run(now(), f.id);
  audit('me', 'friend.joined', `${f.name} (${f.id})`);
  return view(getFriend(f.id));
}

export async function check(id) {
  const f = getFriend(id);
  if (!f) throw httpError(404, 'No such friend.');
  if (!f.outbound || !f.url) throw httpError(409, `You can’t reach ${f.name} yet. Ask them for an invite link.`);
  try {
    const { json, nonce } = await call(f.url, '/api/friends/ping', {});
    if (!verify(f.pub, `TN1-PONG\n${f.id}\n${hubId}\n${nonce}`, json.sig)) throw httpError(502, 'The reply wasn’t signed by your friend’s hub.');
    db.prepare('UPDATE friends SET last_check = ?, last_seen = ?, last_error = NULL, name = ? WHERE id = ?').run(now(), now(), cleanName(json.name, f.name), f.id);
  } catch (e) {
    db.prepare('UPDATE friends SET last_check = ?, last_error = ? WHERE id = ?').run(now(), String(e.message).slice(0, 200), f.id);
    throw e;
  }
  return view(getFriend(f.id));
}

export async function remove(id) {
  const f = getFriend(id);
  if (!f) return { ok: true };
  db.prepare('DELETE FROM friends WHERE id = ?').run(f.id);
  db.prepare('DELETE FROM friend_requests WHERE friend_id = ?').run(f.id);
  audit('me', 'friend.removed', `${f.name} (${f.id})`);
  let told = false;
  if (f.url) { try { await call(f.url, '/api/friends/bye', {}); told = true; } catch { /* they'll find out on their next check */ } }
  return { ok: true, told };
}

// ---------- incoming signed calls ----------

const seen = new Map(); // nonce -> expiry
setInterval(() => { const t = now(); for (const [k, v] of seen) if (v < t) seen.delete(k); }, 60_000).unref();

/** Checks signature, clock and nonce. `pub` overrides the stored key (only for the handshake, before a friend exists). */
function verifyRequest(req, path, raw, pub) {
  const h = (n) => String(req.headers[n] || '');
  const id = h('x-tethernet-hub'), t = Number(h('x-tethernet-ts')), nonce = h('x-tethernet-nonce');
  if (!id || !nonce || nonce.length > 64 || !Number.isFinite(t)) throw httpError(401, 'Missing hub signature.');
  if (Math.abs(now() - t) > MAX_SKEW_MS) throw httpError(401, 'Request clock is too far off. Check both computers’ time.');
  const key = pub || getFriend(id)?.pub;
  if (!key || (pub && idFromPub(pub) !== id)) throw httpError(401, 'Unknown hub.');
  if (!verify(key, `TN1\n${req.method}\n${path}\n${t}\n${nonce}\n${sha256(raw).toString('hex')}`, h('x-tethernet-sig'))) throw httpError(401, 'Bad hub signature.');
  const k = `${id}|${nonce}`;
  if (seen.has(k)) throw httpError(401, 'Replayed request.');
  seen.set(k, now() + 2 * MAX_SKEW_MS);
  return id;
}

function parse(raw) { try { return JSON.parse(raw.toString('utf8') || '{}'); } catch { throw httpError(400, 'Invalid JSON'); } }

export function handshake(req, raw, ip) {
  const b = parse(raw);
  const hub = b.hub || {};
  verifyRequest(req, '/api/friends/handshake', raw, String(hub.pub || ''));
  if (hub.id === hubId) throw httpError(400, 'A hub can’t befriend itself.');
  const inv = db.prepare('SELECT * FROM friend_invites WHERE id = ?').get(String(b.invite || ''));
  const given = sha256(String(b.secret || ''));
  if (!inv || inv.used_at || inv.expires < now() || !crypto.timingSafeEqual(given, Buffer.from(inv.hash, 'base64url'))) {
    audit(String(hub.id || '?').slice(0, 40), 'friend.invite_rejected', null, ip);
    throw httpError(403, 'This invite is not valid. It may have been used already or expired. Ask for a new link.');
  }
  // Refuse a key clash before spending the invite on it.
  const known = getFriend(hub.id);
  if (known && known.pub !== hub.pub) throw httpError(409, 'A hub with this ID but a different key is already a friend.');
  // Mark used first and atomically, so the same link can't be accepted twice at once.
  if (db.prepare('UPDATE friend_invites SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL').run(now(), hub.id, inv.id).changes !== 1) {
    throw httpError(403, 'This invite was just used. Ask for a new link.');
  }
  let url = null;
  try { url = hub.url ? checkUrl(hub.url) : null; } catch { url = null; }
  const f = upsertFriend({ id: hub.id, name: cleanName(hub.name), pub: hub.pub, url, inbound: 1 });
  audit(f.id, 'friend.added', `${f.name} accepted "${inv.label}"`, ip);
  return { ok: true, name: hubName(), sig: sign(`TN1-WELCOME\n${hubId}\n${f.id}\n${inv.id}`) };
}

export function ping(req, raw) {
  const id = verifyRequest(req, '/api/friends/ping', raw);
  const f = getFriend(id);
  if (!f?.inbound) throw httpError(403, 'This hub hasn’t accepted you as a friend.');
  db.prepare('UPDATE friends SET last_seen = ? WHERE id = ?').run(now(), id);
  return { ok: true, name: hubName(), sig: sign(`TN1-PONG\n${hubId}\n${id}\n${String(req.headers['x-tethernet-nonce'])}`) };
}

export function bye(req, raw, ip) {
  const id = verifyRequest(req, '/api/friends/bye', raw);
  const f = getFriend(id);
  db.prepare('DELETE FROM friends WHERE id = ?').run(id);
  db.prepare('DELETE FROM friend_requests WHERE friend_id = ?').run(id);
  audit(id, 'friend.left', f ? `${f.name} removed this hub` : null, ip);
  return { ok: true };
}

// ---------- sharing devices with friends ----------

export function setPermission(id, share) {
  const f = getFriend(id);
  if (!f) throw httpError(404, 'No such friend.');
  if (!SHARE.includes(share)) throw httpError(400, 'Choose off, ask or always.');
  db.prepare('UPDATE friends SET share_devices = ? WHERE id = ?').run(share, f.id);
  if (share === 'off') db.prepare("UPDATE friend_requests SET status = 'revoked', decided_at = ? WHERE friend_id = ? AND status IN ('pending', 'approved')").run(now(), f.id);
  audit('me', 'friend.permission', `${f.name}: devices ${share}`);
  return view(getFriend(f.id));
}

export function decide(requestId, decision) {
  const r = db.prepare('SELECT * FROM friend_requests WHERE id = ?').get(String(requestId || ''));
  if (!r || r.status !== 'pending') throw httpError(404, 'That request is no longer waiting.');
  const f = getFriend(r.friend_id);
  if (!f) throw httpError(404, 'That friend was removed.');
  if (decision === 'deny') {
    db.prepare("UPDATE friend_requests SET status = 'denied', decided_at = ? WHERE id = ?").run(now(), r.id);
  } else if (decision === 'once' || decision === 'always') {
    db.prepare("UPDATE friend_requests SET status = 'approved', decided_at = ?, expires = ? WHERE id = ?").run(now(), now() + GRANT_MS, r.id);
    if (decision === 'always') db.prepare("UPDATE friends SET share_devices = 'always' WHERE id = ?").run(f.id);
  } else throw httpError(400, 'Choose once, always or deny.');
  audit('me', `friend.request_${decision}`, `${f.name} asked to see ${r.what}`);
  return { ok: true };
}

/** What a friend may see: devices on this tailnet that belong to you. No addresses, traffic, files or locations. */
async function sharedDevices() {
  const { devices } = await ts.status();
  return devices.filter((d) => d.mine).map((d) => ({ name: d.name, os: d.os, online: d.online, lastSeen: d.lastSeen, hub: !!d.self }));
}

/** Signed call from a friend's hub. Answers with the devices, a pending request id, or a refusal. */
export async function devicesFor(req, raw, ip) {
  const id = verifyRequest(req, '/api/friends/devices', raw);
  const f = getFriend(id);
  if (!f?.inbound) throw httpError(403, 'This hub hasn’t accepted you as a friend.');
  const b = parse(raw);
  const share = f.share_devices || 'off';
  const grant = () => db.prepare("SELECT * FROM friend_requests WHERE friend_id = ? AND what = 'devices' AND status = 'approved' AND expires > ? ORDER BY decided_at DESC LIMIT 1").get(id, now());
  let allowed = share === 'always';
  if (!allowed && share === 'ask') {
    if (grant()) allowed = true;
    else {
      const asked = b.request && db.prepare('SELECT * FROM friend_requests WHERE id = ? AND friend_id = ?').get(String(b.request), id);
      if (asked && asked.status === 'denied') { audit(id, 'friend.devices_denied', f.name, ip); return { status: 'denied' }; }
      if (asked && asked.status === 'pending' && asked.created > now() - REQUEST_MS) return { status: 'pending', request: asked.id };
      // One open request per friend: asking again (with or without its id) doesn't add another prompt.
      const open = db.prepare("SELECT id FROM friend_requests WHERE friend_id = ? AND what = 'devices' AND status = 'pending' AND created > ? ORDER BY created DESC LIMIT 1").get(id, now() - REQUEST_MS);
      if (open) return { status: 'pending', request: open.id };
      const reqId = b64u(crypto.randomBytes(9));
      db.prepare("INSERT INTO friend_requests (id, friend_id, what, created, status) VALUES (?, ?, 'devices', ?, 'pending')").run(reqId, id, now());
      audit(id, 'friend.devices_asked', f.name, ip);
      return { status: 'pending', request: reqId };
    }
  }
  if (!allowed) { audit(id, 'friend.devices_refused', `${f.name} (not shared)`, ip); throw httpError(403, `${hubName()} doesn’t share its devices with you.`); }
  db.prepare('UPDATE friends SET last_seen = ? WHERE id = ?').run(now(), id);
  audit(id, 'friend.devices_viewed', f.name, ip);
  return { status: 'ok', name: hubName(), devices: await sharedDevices() };
}

/** Asks a friend's hub for its devices (from this hub's Friends page). */
export async function viewDevices(id, request) {
  const f = getFriend(id);
  if (!f) throw httpError(404, 'No such friend.');
  if (!f.outbound || !f.url) throw httpError(409, `You can’t reach ${f.name} yet. Ask them for an invite link.`);
  const { json } = await call(f.url, '/api/friends/devices', request ? { request: String(request) } : {});
  return { status: json.status, request: json.request || null, devices: json.devices || null, name: f.name };
}
