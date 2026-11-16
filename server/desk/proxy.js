// Feed proxy for the built-in public widget feeds (WidgetFeedProxy.cs): HTTPS only, a fixed host allowlist, public
// addresses only (checked at connect time, so DNS can't point it inside the network), no redirects, 1 MB, 10 s.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

export const MAX_RESPONSE_BYTES = 1_048_576;
export const ALLOWED_HOSTS = new Set([
  'api.open-meteo.com', 'air-quality-api.open-meteo.com', 'hacker-news.firebaseio.com', 'api.frankfurter.dev', 'api.coingecko.com',
  'geocoding-api.open-meteo.com', // the editor's city search (Tethernet addition)
]);

export function validTarget(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return null;
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || (u.port && u.port !== '443') || u.username || u.password) return null;
  if (!ALLOWED_HOSTS.has(u.hostname.toLowerCase())) return null;
  return u;
}

export function isPublicAddress(ip) {
  if (ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7))) ip = ip.slice(7);
  if (net.isIPv4(ip)) {
    const b = ip.split('.').map(Number);
    if ([0, 10, 127].includes(b[0])) return false;
    if (b[0] === 100 && (b[1] & 0xc0) === 64) return false; // CGNAT (and Tailscale)
    if (b[0] === 169 && b[1] === 254) return false;
    if (b[0] === 172 && b[1] >= 16 && b[1] <= 31) return false;
    if (b[0] === 192 && b[1] === 168) return false;
    if (b[0] === 192 && b[1] === 0 && (b[2] === 0 || b[2] === 2)) return false;
    if (b[0] === 198 && (b[1] === 18 || b[1] === 19 || (b[1] === 51 && b[2] === 100))) return false;
    if (b[0] === 203 && b[1] === 0 && b[2] === 113) return false;
    if (b[0] >= 224) return false;
    return true;
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === '::' || x === '::1') return false;
    if (/^fe[89ab]/.test(x) || /^fe[c-f]/.test(x) || x.startsWith('ff')) return false; // link-local, site-local, multicast
    if (/^f[cd]/.test(x)) return false; // unique local
    return true;
  }
  return false;
}

// Resolves, then connects only to a public address.
function lookup(hostname, opts, cb) {
  dns.lookup(hostname, { all: true }, (err, addrs) => {
    if (err) return cb(err);
    const a = addrs.find((x) => isPublicAddress(x.address));
    if (!a) return cb(new Error('Refused non-public address for feed host'));
    if (opts?.all) return cb(null, [a]);
    cb(null, a.address, a.family);
  });
}

/** Answers the request itself. */
export function fetchFeed(raw, res) {
  const target = validTarget(raw);
  const plain = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(body ? JSON.stringify(body) : ''); };
  if (!target) return plain(400, { error: 'Disallowed or invalid feed URL' });
  return new Promise((resolve) => {
    let settled = false;
    const end = (fn) => { if (!settled) { settled = true; fn(); } resolve(); };
    const req = https.request(target, { method: 'GET', lookup, agent: false, headers: { 'Accept-Encoding': 'identity', 'User-Agent': 'Tethernet' } }, (up) => {
      const code = up.statusCode || 502;
      if (code >= 300 && code < 400) { up.destroy(); return end(() => plain(502)); }
      if (Number(up.headers['content-length']) > MAX_RESPONSE_BYTES) { up.destroy(); return end(() => plain(502)); }
      const chunks = []; let n = 0;
      up.on('data', (d) => {
        n += d.length;
        if (n > MAX_RESPONSE_BYTES) { up.destroy(); end(() => plain(502)); } else chunks.push(d);
      });
      up.on('end', () => end(() => {
        res.writeHead(code, { 'Content-Type': up.headers['content-type'] || 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        res.end(Buffer.concat(chunks));
      }));
      up.on('error', () => end(() => plain(502)));
    });
    const timer = setTimeout(() => { end(() => plain(504)); req.destroy(); }, 10_000); // the whole exchange, not just idle time
    res.on('close', () => clearTimeout(timer));
    req.on('error', () => end(() => plain(502)));
    req.end();
  });
}
