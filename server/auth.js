import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { db, getSetting, setSetting } from './db.js';
import { isTailnetIp, deviceForIp } from './tailscale.js';
import { PS_DIR } from './config.js';
import { audit } from './security.js';

const COOKIE = 'tether_session';
const IDLE_MS = Number(process.env.TETHER_SESSION_IDLE_DAYS || 7) * 86_400_000; // signed out after this long unused
const ABSOLUTE_MS = Number(process.env.TETHER_SESSION_MAX_DAYS || 30) * 86_400_000; // and never kept longer than this
export const MIN_PASSCODE = 10;

const scrypt = promisify(crypto.scrypt);
// scrypt cost: N=2^15, r=8, p=1 (~32 MB, ~100 ms). Stored with its parameters so they can be raised later.
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

const isLoopback = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

/**
 * The Tailscale address of whoever is on the other end, or 'local' for this computer.
 * `tailscale serve` proxies from loopback and reports the caller in X-Forwarded-For; that header is only believed
 * when Tailscale's own identity header comes with it, so a stray local request can't claim to be a tailnet device.
 */
export function clientIp(req) {
  const remote = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (isLoopback(remote)) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim().replace(/^::ffff:/, '');
    if (fwd && req.headers['tailscale-user-login'] !== undefined) return fwd;
    return 'local';
  }
  return remote;
}

/** Only this computer and devices on the tailnet may talk to Tethernet at all. */
export function allowedNetwork(req) {
  const ip = clientIp(req);
  return ip === 'local' || isLoopback(ip) || isTailnetIp(ip);
}

/** First-run setup and passcode reset are only allowed from the computer itself. */
export function isLocal(req) {
  return clientIp(req) === 'local' && req.headers['tailscale-user-login'] === undefined && req.headers['x-forwarded-for'] === undefined;
}

export function hasPasscode() {
  return !!getSetting('passcode');
}

async function hash(passcode) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(passcode, salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('hex')}$${key.toString('hex')}`;
}

/** Returns { ok, rehash } — accepts the older salt:hash format (N=16384) and asks for an upgrade. */
async function verify(passcode, stored) {
  let N, r, p, salt, want, legacy = false;
  if (stored.startsWith('scrypt$')) { const [, n, rr, pp, s, h] = stored.split('$'); N = +n; r = +rr; p = +pp; salt = Buffer.from(s, 'hex'); want = Buffer.from(h, 'hex'); }
  else { const [s, h] = stored.split(':'); N = 16384; r = 8; p = 1; salt = Buffer.from(s, 'hex'); want = Buffer.from(h, 'hex'); legacy = true; }
  const got = await scrypt(passcode, salt, want.length, { N, r, p, maxmem: 128 * 1024 * 1024 });
  const ok = got.length === want.length && crypto.timingSafeEqual(got, want);
  return { ok, rehash: ok && (legacy || N < SCRYPT.N) };
}

export function validatePasscode(passcode) {
  if (typeof passcode !== 'string' || passcode.length < MIN_PASSCODE) throw Object.assign(new Error(`Use at least ${MIN_PASSCODE} characters. A few random words make a strong passcode.`), { status: 400 });
  if (passcode.length > 200) throw Object.assign(new Error('That passcode is too long.'), { status: 400 });
  if (/^(.)\1+$/.test(passcode)) throw Object.assign(new Error('That passcode is too easy to guess.'), { status: 400 });
}

export async function setPasscode(passcode) {
  setSetting('passcode', await hash(passcode));
  db.prepare('DELETE FROM sessions').run(); // changing it signs every device out
}

/** Sessions are stored by the SHA-256 of their cookie value, so a copy of the database can't be used to sign in. */
const sha = (token) => crypto.createHash('sha256').update(token).digest('hex');
// One-time upgrade: sessions created before this change were stored in plain text (43 characters, not 64).
for (const r of db.prepare('SELECT token FROM sessions WHERE length(token) != 64').all()) {
  db.prepare('UPDATE sessions SET token = ? WHERE token = ?').run(sha(r.token), r.token);
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore a malformed cookie */ } }
  }
  return out;
}

export function session(req) {
  const token = parseCookies(req)[COOKIE];
  if (!token || token.length > 100) return null;
  const key = sha(token);
  const row = db.prepare('SELECT * FROM sessions WHERE token = ?').get(key);
  if (!row) return null;
  const now = Date.now();
  if (now - row.last_seen > IDLE_MS || now - row.created > ABSOLUTE_MS) { db.prepare('DELETE FROM sessions WHERE token = ?').run(key); return null; }
  if (now - row.last_seen > 60_000) db.prepare('UPDATE sessions SET last_seen = ? WHERE token = ?').run(now, key);
  return row;
}

function cookie(req, value, maxAgeSec) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure}`;
}

// --- brute-force protection: per address, plus a global brake for attempts spread over many addresses ---
const failures = new Map(); // ip -> { n, until }
let globalFails = []; // timestamps
const GLOBAL_LIMIT = 40, GLOBAL_WINDOW = 10 * 60_000;
setInterval(() => { const t = Date.now(); for (const [k, v] of failures) if (v.until < t && t - (v.last || 0) > 3_600_000) failures.delete(k); }, 600_000).unref();

function checkLocked(ip) {
  const now = Date.now();
  globalFails = globalFails.filter((t) => now - t < GLOBAL_WINDOW);
  // The global brake slows guessing spread over many addresses. Addresses that already hold a session are exempt,
  // so one device on the tailnet can't lock the owner out by failing on purpose (it is still limited per address).
  const known = ip === 'local' || db.prepare('SELECT 1 FROM sessions WHERE device = ? LIMIT 1').get(ip);
  if (globalFails.length >= GLOBAL_LIMIT && !known) throw Object.assign(new Error('Too many wrong passcodes across devices. Sign-in is paused for a few minutes.'), { status: 429 });
  const f = failures.get(ip);
  if (f && f.until > now) throw Object.assign(new Error(`Too many attempts. Try again in ${Math.ceil((f.until - now) / 1000)} s.`), { status: 429 });
}
function recordAttempt(ip) {
  const f = failures.get(ip);
  const n = (f?.n || 0) + 1;
  failures.set(ip, { n, last: Date.now(), until: n >= 5 ? Date.now() + 60_000 * Math.min(2 ** (n - 5), 30) : 0 });
  const t = Date.now();
  globalFails.push(t);
  return t;
}

export async function login(req, res, passcode) {
  const ip = clientIp(req);
  checkLocked(ip);
  const attempt = recordAttempt(ip); // counted before the slow check so parallel guesses can't all slip through
  const stored = getSetting('passcode');
  let ok = false;
  if (stored && typeof passcode === 'string' && passcode.length <= 200) {
    const v = await verify(passcode, stored);
    ok = v.ok;
    if (v.rehash) setSetting('passcode', await hash(passcode)); // quietly move old hashes to the current cost
  } else if (!stored) await scrypt('x', 'y', 32, SCRYPT); // keep timing similar when nothing is set
  if (!ok) { audit('anonymous', 'sign-in failed', null, ip); throw Object.assign(new Error('That passcode is not right.'), { status: 401 }); }
  failures.delete(ip);
  const i = globalFails.indexOf(attempt);
  if (i >= 0) globalFails.splice(i, 1); // a correct passcode doesn't count toward the global brake
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions (token, created, last_seen, device, ua) VALUES (?, ?, ?, ?, ?)').run(sha(token), Date.now(), Date.now(), ip, String(req.headers['user-agent'] || '').slice(0, 200));
  res.setHeader('Set-Cookie', cookie(req, token, Math.floor(ABSOLUTE_MS / 1000)));
  audit('session', 'signed in', null, ip);
}

export function logout(req, res) {
  const token = parseCookies(req)[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(sha(token));
  res.setHeader('Set-Cookie', cookie(req, '', 0));
}

/** Signed-in devices, for the Security page. */
export async function listSessions(req) {
  const mine = parseCookies(req)[COOKIE];
  const mineKey = mine ? sha(mine) : null;
  const rows = db.prepare('SELECT token, created, last_seen, device, ua FROM sessions ORDER BY last_seen DESC').all();
  const out = [];
  for (const r of rows) {
    const dev = r.device === 'local' ? null : await deviceForIp(r.device);
    out.push({ id: r.token.slice(0, 16), current: r.token === mineKey, created: r.created, lastSeen: r.last_seen,
      device: r.device === 'local' ? 'This computer' : dev?.name || r.device, agent: summariseAgent(r.ua) });
  }
  return out;
}
export function revokeSession(req, id) {
  const mine = parseCookies(req)[COOKIE];
  const mineKey = mine ? sha(mine) : '';
  let n = 0;
  for (const r of db.prepare('SELECT token FROM sessions').all()) {
    if (r.token.slice(0, 16) === id && r.token !== mineKey) { db.prepare('DELETE FROM sessions WHERE token = ?').run(r.token); n++; }
  }
  return n;
}
export function revokeOtherSessions(req) {
  const mine = parseCookies(req)[COOKIE];
  return Number(db.prepare('DELETE FROM sessions WHERE token != ?').run(mine ? sha(mine) : '').changes);
}
function summariseAgent(ua = '') {
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [br, os].filter(Boolean).join(' on ') || 'Unknown browser';
}

// --- Forgotten passcode: prove you're the Windows user with Windows Hello, on the laptop itself ---

const RESET_TOKEN_MS = 5 * 60_000;
const resetTokens = new Map(); // token -> expires
let verifying = null;

const HELLO_ERRORS = {
  Canceled: 'Cancelled on the laptop.',
  Timeout: 'Windows didn’t get an answer in time. Try again.',
  DeviceNotPresent: 'Windows Hello isn’t set up on this laptop. Add a PIN in Settings › Accounts › Sign-in options, then try again.',
  NotConfiguredForUser: 'Windows Hello isn’t set up for your account. Add a PIN in Settings › Accounts › Sign-in options, then try again.',
  DisabledByPolicy: 'Windows Hello is turned off by a policy on this laptop.',
  DeviceBusy: 'Windows Hello is busy. Close any other sign-in prompt and try again.',
  RetriesExhausted: 'Too many wrong tries. Wait a moment, then try again.',
};

function runHello() {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(PS_DIR, 'hello.ps1'),
      '-Message', 'Tethernet: confirm it’s you to reset your passcode', '-TimeoutSec', '120'],
    { windowsHide: false, timeout: 150_000 }, (err, stdout) => resolve(err ? 'Error' : stdout.trim().split(/\r?\n/).pop()));
  });
}

export async function verifyForReset(req) {
  if (!isLocal(req)) throw Object.assign(new Error('Reset the passcode on the laptop itself, at http://localhost:7777.'), { status: 403 });
  if (verifying) throw Object.assign(new Error('Windows is already asking — check the laptop’s screen.'), { status: 409 });
  verifying = runHello();
  let result;
  try { result = await verifying; } finally { verifying = null; }
  if (result !== 'Verified') {
    throw Object.assign(new Error(HELLO_ERRORS[result] || 'Windows couldn’t confirm it’s you. Try again.'), { status: 401 });
  }
  const token = crypto.randomBytes(24).toString('base64url');
  resetTokens.set(token, Date.now() + RESET_TOKEN_MS);
  return token;
}

export async function finishReset(req, res, token, passcode) {
  if (!isLocal(req)) throw Object.assign(new Error('Reset the passcode on the laptop itself.'), { status: 403 });
  const expires = resetTokens.get(token);
  resetTokens.delete(token);
  if (!expires || expires < Date.now()) throw Object.assign(new Error('That confirmation expired. Verify with Windows Hello again.'), { status: 401 });
  validatePasscode(passcode);
  await setPasscode(passcode);
  failures.clear();
  audit('local', 'passcode reset with Windows Hello', null, 'local');
  await login(req, res, passcode);
}

/** Blocks cross-site requests: state changes and sockets must come from Tethernet's own page. */
export function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return req.method === 'GET';
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}
