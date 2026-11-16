// Cross-cutting protections: host allow-list (anti DNS-rebinding), response headers, rate limits, audit log.
import crypto from 'node:crypto';
import net from 'node:net';
import { db } from './db.js';
import { isTailnetIp } from './tailscale.js';

// ---------- Host header allow-list ----------
// A web page on another site can make a browser send requests to this machine under its own domain name (DNS rebinding),
// and from the server's side those requests look local. Refusing any Host we don't recognise closes that door.

const extraHosts = new Set((process.env.TETHER_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));

export function hostOnly(headerValue) {
  let h = String(headerValue || '').trim().toLowerCase();
  if (h.startsWith('[')) { const end = h.indexOf(']'); return end > 0 ? h.slice(1, end) : ''; }
  const i = h.lastIndexOf(':');
  return i > -1 && h.indexOf(':') === i ? h.slice(0, i) : h;
}

export function hostAllowed(req) {
  const h = hostOnly(req.headers.host);
  if (!h) return false;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost')) return true;
  if (net.isIP(h)) return isTailnetIp(h) || extraHosts.has(h);
  return h.endsWith('.ts.net') || extraHosts.has(h); // Tailscale MagicDNS names
}

// ---------- response headers ----------

// The Custom HTML widget's shell: the user's own widget code runs here, sandboxed (an opaque origin with no cookies,
// so it can't reach the hub or the panel), and may load what it likes from the web.
export const WIDGET_FRAME_CSP = [
  "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", "img-src data: blob: https:",
  "font-src data: https:", "media-src data: blob: https:", "connect-src https: wss:", "frame-ancestors 'self'", 'sandbox allow-scripts',
].join('; ');

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // charts and the map set inline styles
  "img-src 'self' data: blob:", // map tiles come through the hub (server/tiles.js)
  "font-src 'self' data:",
  "connect-src 'self'", // includes same-origin WebSockets
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-src 'self'", // the desk panel's Custom HTML widget (public/desk/panel/html-frame.html)
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

export function applyHeaders(req, res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=(), payment=(), usb=(), bluetooth=()');
  if (req.headers['x-forwarded-proto'] === 'https') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

// ---------- rate limiting (sliding window, in memory) ----------

const buckets = new Map(); // `${name}|${key}` -> number[] timestamps
setInterval(() => {
  const cutoff = Date.now() - 10 * 60_000;
  for (const [k, v] of buckets) if (!v.length || v[v.length - 1] < cutoff) buckets.delete(k);
}, 60_000).unref();

/** Returns 0 if allowed, else the seconds to wait. */
export function rateLimit(name, key, limit, windowMs) {
  const k = `${name}|${key}`;
  const now = Date.now();
  const hits = (buckets.get(k) || []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) { buckets.set(k, hits); return Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000)); }
  hits.push(now);
  buckets.set(k, hits);
  return 0;
}

// ---------- audit log ----------

// Each entry carries the hash of the one before it, so editing or deleting an entry in the middle breaks the chain and
// shows up in Security › Activity. (Someone with full access to the database file could rewrite the whole chain; this
// catches tampering with single entries, not a full rewrite.)
const entryHash = (prev, e) => crypto.createHash('sha256').update(JSON.stringify([prev || '', e.ts, e.actor, e.ip, e.action, e.detail])).digest('hex');
let lastHash = (() => { try { return db.prepare('SELECT hash FROM audit WHERE hash IS NOT NULL ORDER BY rowid DESC LIMIT 1').get()?.hash || ''; } catch { return ''; } })();

export function audit(actor, action, detail = null, ip = null) {
  try {
    const e = { ts: Date.now(), actor: String(actor || ''), ip: String(ip || ''), action: String(action).slice(0, 80), detail: detail == null ? null : String(detail).slice(0, 300) };
    const hash = entryHash(lastHash, e);
    db.prepare('INSERT INTO audit (ts, actor, ip, action, detail, prev, hash) VALUES (?, ?, ?, ?, ?, ?, ?)').run(e.ts, e.actor, e.ip, e.action, e.detail, lastHash, hash);
    lastHash = hash;
  } catch { /* never let logging break a request */ }
}

export function recentAudit(limit = 100) {
  return db.prepare('SELECT ts, actor, ip, action, detail FROM audit ORDER BY rowid DESC LIMIT ?').all(Math.min(500, Math.max(1, limit)));
}

/** Walks the chain oldest to newest. Old entries removed by the 180-day clean-up only shorten it from the start. */
export function verifyAudit() {
  let prev = null, checked = 0;
  for (const r of db.prepare('SELECT rowid, ts, actor, ip, action, detail, prev, hash FROM audit WHERE hash IS NOT NULL ORDER BY rowid').iterate()) {
    if ((prev !== null && r.prev !== prev) || entryHash(r.prev, r) !== r.hash) return { ok: false, checked, brokenAt: r.ts };
    prev = r.hash; checked++;
  }
  return { ok: true, checked };
}
