// Shared bits of the Control Deck and its integrations: the desk config, widget options, errors and the
// public-address checks for anything fetched from a URL a third party may have chosen (radio streams, logos).
import dns from 'node:dns/promises';
import net from 'node:net';
import { getSetting } from '../../db.js';

// The core worker's config module; guarded so this module also loads before it exists.
let cfgMod = null;
try { cfgMod = await import('../config.js'); } catch { cfgMod = null; }

/** The whole desk config (PhoneBox config.json shape). */
export function config() {
  try { if (cfgMod?.get) return cfgMod.get() || {}; } catch { /* fall through */ }
  return getSetting('desk.config', {}) || {};
}
export const configEvents = cfgMod?.events || null;

export const controlsCfg = () => config().controls || {};
export const shortcuts = () => (Array.isArray(config().shortcuts) ? config().shortcuts : []);
export const actions = () => (Array.isArray(controlsCfg().actions) ? controlsCfg().actions : []);
export const profiles = () => (Array.isArray(controlsCfg().profiles) ? controlsCfg().profiles : []);
export const enabled = (a) => a?.enabled !== false;

/** Every widget on every page. */
export function widgets() {
  const out = [];
  for (const p of config().pages || []) for (const w of p?.widgets || []) if (w && typeof w === 'object') out.push(w);
  return out;
}
export const opt = (w, key) => (w?.options && typeof w.options === 'object' ? w.options[key] : undefined);
/** A widget of one of these types has the "allow control" option switched on. */
export const controlAllowed = (test) => widgets().some((w) => test(String(w.type || '')) && opt(w, 'control') === true);

export const httpError = (status, message) => Object.assign(new Error(message), { status });
export const localOnly = (ctx) => { if (!ctx?.local) throw httpError(403, 'Only from the computer running Tethernet.'); };

/** The JSON body: the router's, or read here if it passed none. */
export async function jsonBody(req, body) {
  if (body != null && typeof body === 'object' && !Buffer.isBuffer(body)) return body;
  if (Buffer.isBuffer(body) || typeof body === 'string') { try { return JSON.parse(String(body)); } catch { throw httpError(400, 'Send JSON.'); } }
  if (req.readableEnded || req.method === 'GET') return {};
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 1024 * 1024) throw httpError(413, 'Too large.'); chunks.push(c); }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw httpError(400, 'Send JSON.'); }
}

export function sendBytes(res, status, type, buf, headers = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': buf.length, 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(buf);
}
export function sendJson(res, status, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': b.length });
  res.end(b);
}

// ---------------------------------------------------------------- public addresses (ControlDeck.RadioDirectory.cs)
const LOCAL_SUFFIXES = ['.localhost', '.local', '.lan', '.home', '.home.arpa', '.internal', '.intranet', '.localdomain', '.corp', '.private', '.test', '.invalid'];

export function isPublicIp(ip) {
  if (net.isIPv4(ip)) {
    const b = ip.split('.').map(Number);
    if (b[0] === 0 || b[0] === 10 || b[0] === 127) return false;
    if (b[0] === 100 && b[1] >= 64 && b[1] <= 127) return false;
    if (b[0] === 169 && b[1] === 254) return false;
    if (b[0] === 172 && b[1] >= 16 && b[1] <= 31) return false;
    if (b[0] === 192 && b[1] === 168) return false;
    if (b[0] >= 224) return false;
    return true;
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(l);
    if (mapped) return isPublicIp(mapped[1]);
    if (l === '::' || l === '::1') return false;
    if (/^fe[89ab]/.test(l) || /^fe[c-f]/.test(l) || /^ff/.test(l) || /^f[cd]/.test(l)) return false;
    return true;
  }
  return false;
}

/** An http(s) URL whose host name does not point into a home network by its spelling. */
export function isSafePublicUrl(u) {
  let url; try { url = u instanceof URL ? u : new URL(u); } catch { return false; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (net.isIP(host)) return isPublicIp(host);
  if (!host.includes('.')) return false;
  const lower = host.toLowerCase();
  for (const s of LOCAL_SUFFIXES) if (lower === s.slice(1) || lower.endsWith(s)) return false;
  for (const m of lower.matchAll(/(?<![0-9])(?:[0-9]{1,3}[.-]){3}[0-9]{1,3}(?![0-9])/g)) if (!isPublicIp(m[0].replace(/-/g, '.'))) return false;
  return true;
}

/** Resolves the host and refuses it unless every address is public (the check right before connecting). */
export async function assertPublicHost(url) {
  if (!isSafePublicUrl(url)) throw httpError(400, 'local address, not checked');
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return;
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => !isPublicIp(a.address))) throw httpError(400, 'local address, not checked');
}

/** GET with manual redirects, each hop checked as public, never https→http. Returns the final Response or null. */
export async function publicGet(url, { timeoutMs = 5000, headers = {}, maxRedirects = 5 } = {}) {
  let current = new URL(url);
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertPublicHost(current);
    const res = await fetch(current, { redirect: 'manual', headers, signal });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      const next = new URL(res.headers.get('location'), current);
      try { await res.body?.cancel(); } catch { /* ignore */ }
      if (current.protocol === 'https:' && next.protocol === 'http:') return null;
      current = next;
      continue;
    }
    return res;
  }
  return null;
}

/** Reads at most `max` bytes of a response body, or null if it is larger. */
export async function readLimited(res, max) {
  const len = +res.headers.get('content-length');
  if (len > max) { try { await res.body?.cancel(); } catch { /* ignore */ } return null; }
  const chunks = []; let size = 0;
  for await (const c of res.body) { size += c.length; if (size > max) { try { await res.body.cancel(); } catch { /* ignore */ } return null; } chunks.push(Buffer.from(c)); }
  return Buffer.concat(chunks);
}
