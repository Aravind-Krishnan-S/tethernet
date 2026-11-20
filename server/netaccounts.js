// Switching Tailscale accounts from Tethernet.
//
// Built-in Tailscale (the Tethernet app): the sidecar (apps/net/accounts.go) owns the accounts; this module passes requests to
// it over loopback with a private token that only the app, the sidecar and this hub know. The sidecar refuses everything else.
// Tailscale app / CLI (npm start on a computer with the Tailscale app): `tailscale switch` lists and switches accounts; adding,
// removing and signing out are done in the Tailscale app itself.
//
// Every change needs a signed-in Tethernet session (like every route here) and is written to the audit log (never with the
// account's e-mail address).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { audit } from './security.js';
import * as auth from './auth.js';
import * as ts from './tailscale.js';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const TAILSCALE = () => process.env.TAILSCALE_BIN || 'tailscale';
const sidecar = () => {
  const status = process.env.TETHER_TSNET_STATUS, token = process.env.TETHER_NET_TOKEN;
  if (!status || !token) return null;
  try { return { base: new URL(status).origin, token }; } catch { return null; }
};

async function call(method, path, body) {
  const s = sidecar();
  let res;
  try {
    res = await fetch(s.base + path, {
      method, headers: { Authorization: `Bearer ${s.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(25_000),
    });
  } catch { throw httpError(502, 'The built-in Tailscale isn’t answering. Wait a moment and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res.status === 401 ? 502 : res.status === 404 ? 501 : 400, data.error || `The built-in Tailscale said no (${res.status}).`);
  return data;
}

function cli(args, timeout = 15_000) {
  return new Promise((resolve, reject) => {
    execFile(TAILSCALE(), args, { windowsHide: true, timeout, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      if (err) return reject(httpError(400, (String(stderr || '').trim().split('\n').pop() || 'The Tailscale app didn’t accept that.').slice(0, 200)));
      resolve(String(stdout));
    });
  });
}

/** `tailscale switch --list`: "ID  Tailnet  Account" rows; the one in use has a * after its id. */
export function parseSwitchList(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim() || /^\s*ID\s+Tailnet/i.test(line)) continue;
    const cols = line.trim().split(/\s{2,}/);
    if (cols.length < 2) continue;
    const idRaw = cols[0].replace(/\s+/g, '');
    const current = idRaw.endsWith('*');
    const id = idRaw.replace(/\*$/, '');
    if (!/^[\w-]{1,64}$/.test(id)) continue;
    out.push({ id, tailnet: cols.length >= 3 ? cols[1] : '', login: cols[cols.length - 1], dnsName: '', current });
  }
  return out;
}

const validId = (id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id);
const ipOf = (req) => { try { return auth.clientIp(req); } catch { return null; } };

async function list() {
  if (sidecar()) {
    const d = await call('GET', '/accounts');
    return { mode: 'builtin', accounts: d.accounts || [], state: d.state || null, authURL: d.authURL || null, canAdd: true };
  }
  try {
    const accounts = parseSwitchList(await cli(['switch', '--list']));
    const st = await ts.status().catch(() => null);
    return { mode: 'cli', accounts, state: st?.state || null, authURL: null, canAdd: false };
  } catch {
    return { mode: 'none', accounts: [], state: null, authURL: null, canAdd: false };
  }
}

const LOGIN_URL = /^https:\/\/login\.tailscale\.com\/[A-Za-z0-9\/_?=&.%-]{1,300}$/;

/** Opens a Tailscale sign-in address in this computer's default browser (test hook: TETHER_OPEN_LOG=<file> writes it there instead). */
function openInBrowser(url) {
  if (process.env.TETHER_OPEN_LOG) { fs.appendFileSync(process.env.TETHER_OPEN_LOG, url + '\n'); return; }
  const [cmd, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  execFile(cmd, args, { windowsHide: true }, () => {}); // no shell: the address is one argument
}

async function after() { await new Promise((r) => setTimeout(r, 400)); await ts.status({ fresh: true }).catch(() => {}); return list(); }

export const routes = {
  'GET /api/net/accounts': async () => list(),

  'POST /api/net/accounts/switch': async (req, res, b) => {
    if (!validId(b?.id)) throw httpError(400, 'Say which account to switch to.');
    if (sidecar()) await call('POST', '/accounts/switch', { id: b.id });
    else await cli(['switch', b.id]);
    audit('session', 'tailscale account switched', null, ipOf(req));
    return after();
  },

  'POST /api/net/accounts/add': async (req) => {
    if (!sidecar()) throw httpError(400, 'This computer uses the Tailscale app. Add another account there (click its tray icon › your account name › Add another account), then switch to it here.');
    await call('POST', '/accounts/add', {});
    audit('session', 'tailscale account added', null, ipOf(req));
    return after();
  },

  // The Tethernet app window can't open links itself: the hub opens the sign-in page that Tailscale reported (never an address
  // sent by the page), and only for a request that comes from this computer.
  'POST /api/net/accounts/open-login': async (req) => {
    if (!auth.isLocal(req)) throw httpError(403, 'Open the link on the device you are using.');
    const d = await list();
    if (!d.authURL || !LOGIN_URL.test(d.authURL)) throw httpError(400, 'No sign-in is waiting right now.');
    openInBrowser(d.authURL);
    return { ok: true };
  },

  'POST /api/net/accounts/login': async () => {
    if (!sidecar()) throw httpError(400, 'Sign in from the Tailscale app on this computer.');
    await call('POST', '/accounts/login', {});
    return after();
  },

  'POST /api/net/accounts/remove': async (req, res, b) => {
    if (!validId(b?.id)) throw httpError(400, 'Say which account to remove.');
    if (b.confirm !== true) throw httpError(400, 'Confirm the removal first.');
    if (!sidecar()) throw httpError(400, 'Remove accounts in the Tailscale app on this computer.');
    await call('POST', '/accounts/remove', { id: b.id });
    audit('session', 'tailscale account removed', null, ipOf(req));
    return after();
  },

  'POST /api/net/accounts/signout': async (req, res, b) => {
    if (b?.confirm !== true) throw httpError(400, 'Confirm signing out first.');
    if (!sidecar()) throw httpError(400, 'Sign out in the Tailscale app on this computer.');
    await call('POST', '/accounts/signout', {});
    audit('session', 'tailscale signed out', null, ipOf(req));
    return after();
  },
};
