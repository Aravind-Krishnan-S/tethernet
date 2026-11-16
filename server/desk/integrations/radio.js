// Internet radio helpers, as PhoneBox's ControlDeck.RadioDirectory.cs and ControlDeck.RadioLogos.cs: the public
// radio-browser.info directory for the editor (countries, popular stations, a stream check that refuses local
// addresses), and station logos for the radio cards (the binding's own image URL, an optional online lookup, else a
// monogram SVG). Everything fetched from the internet goes to public addresses only and is size-limited.
import crypto from 'node:crypto';
import { actions, controlsCfg, enabled, isSafePublicUrl, jsonBody, localOnly, publicGet, readLimited, sendBytes, sendJson } from './util.js';

const MIRRORS = ['de1.api.radio-browser.info', 'de2.api.radio-browser.info', 'fi1.api.radio-browser.info', 'nl1.api.radio-browser.info', 'at1.api.radio-browser.info'];
let preferred = null;
const UA = { 'User-Agent': 'Tethernet-desk', Accept: 'application/json' };

class DirectoryUnavailable extends Error {}

async function directory(rel) {
  const hosts = [...new Set([preferred, ...MIRRORS].filter(Boolean))];
  for (const host of hosts) {
    try {
      const res = await publicGet(`https://${host}/json/${rel}`, { timeoutMs: 5000, headers: UA });
      if (!res?.ok) continue;
      const buf = await readLimited(res, 4 * 1024 * 1024);
      const json = buf && JSON.parse(buf.toString('utf8'));
      // a mirror that answers 200 with something else (a maintenance page) is skipped like a failing one
      if (!Array.isArray(json)) continue;
      preferred = host;
      return json;
    } catch { /* next mirror */ }
  }
  throw new DirectoryUnavailable('Could not reach radio-browser.info mirrors. Check your internet connection or try again shortly.');
}

export async function countries() {
  const map = new Map();
  for (const c of await directory('countries?hidebroken=true')) {
    const code = String(c?.iso_3166_1 || '').trim().toUpperCase();
    const name = String(c?.name || '').trim();
    const count = +c?.stationcount || 0;
    if (code.length !== 2 || !name || count <= 0) continue;
    if (!map.has(code) || count > map.get(code).stationCount) map.set(code, { code, name, stationCount: count });
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 80);
const slug = (s) => cleanName(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'station';

export async function stations(country, limit) {
  const cc = String(country || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return [];
  const max = Math.max(1, Math.min(100, +limit > 0 ? +limit : 40));
  const raw = await directory(`stations/search?countrycode=${encodeURIComponent(cc)}&hidebroken=true&order=clickcount&reverse=true&limit=${max * 2}`);
  const urls = new Set(), names = new Set(), out = [];
  for (const el of raw) {
    const name = cleanName(el?.name);
    const stream = String(el?.url_resolved || el?.url || '').trim();
    if (!name || !stream || !isSafePublicUrl(stream) || urls.has(stream.toLowerCase()) || names.has(name.toLowerCase())) continue;
    urls.add(stream.toLowerCase()); names.add(name.toLowerCase());
    const fav = String(el?.favicon || '').trim();
    out.push({ id: `radio-${cc.toLowerCase()}-${slug(name)}`, label: name, streamUrl: stream, logoUrl: fav && isSafePublicUrl(fav) ? fav : null, clickCount: +el?.clickcount || 0, votes: +el?.votes || 0 });
    if (out.length >= max) break;
  }
  return out;
}

async function probe(item) {
  const id = String(item?.id || '');
  const url = String(item?.streamUrl || '');
  if (!/^https?:\/\//i.test(url)) return { id, ok: false, status: 'Invalid URL' };
  if (!isSafePublicUrl(url)) return { id, ok: false, status: 'local address, not checked' };
  try {
    const res = await publicGet(url, { timeoutMs: 5000, headers: { 'Icy-MetaData': '0', 'User-Agent': UA['User-Agent'] } });
    if (!res) return { id, ok: false, status: 'Invalid redirect' };
    try { await res.body?.cancel(); } catch { /* ignore */ }
    if (!res.ok) return { id, ok: false, status: `HTTP ${res.status}` };
    if (/text\/html/i.test(res.headers.get('content-type') || '')) return { id, ok: false, status: 'HTML page (not a stream)' };
    return { id, ok: true, status: 'Live' };
  } catch (e) {
    if (e.status === 400) return { id, ok: false, status: 'local address, not checked' };
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return { id, ok: false, status: 'Timed out' };
    const code = e.cause?.code;
    return { id, ok: false, status: code === 'ENOTFOUND' || code === 'EAI_AGAIN' ? 'Host not found' : code === 'ECONNREFUSED' ? 'Connection refused' : 'Connection failed' };
  }
}

export async function check(items) {
  const list = (Array.isArray(items) ? items : []).slice(0, 40);
  const out = [];
  for (let i = 0; i < list.length; i += 6) out.push(...await Promise.all(list.slice(i, i + 6).map(probe)));
  return out;
}

// ---------------------------------------------------------------- logos
const MAX_IMAGE = 512 * 1024;
const logos = new Map();   // key -> { bytes, mime, fallback, until }

export const cacheKey = (a, online) => crypto.createHash('sha256').update(`${String(a.icon || '').trim()}\n${String(a.label || '').trim()}\n${String(a.target || '').trim()}\n${online ? 1 : 0}`).digest('hex').slice(0, 24);

function rasterMime(b) {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  return null;
}

async function downloadRaster(url) {
  try {
    if (!isSafePublicUrl(url)) return null;
    const res = await publicGet(url, { timeoutMs: 2500 });
    if (!res?.ok) { try { await res?.body?.cancel(); } catch { /* ignore */ } return null; }
    const bytes = await readLimited(res, MAX_IMAGE);
    const mime = bytes && rasterMime(bytes);   // sniffed: never SVG or HTML from the internet
    return mime ? { bytes, mime } : null;
  } catch { return null; }
}

const normalize = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
const searchName = (label) => String(label || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();

async function lookupOnline(label) {
  const name = searchName(label);
  const target = normalize(name);
  if (name.length < 2 || !target) return null;
  try {
    const res = await publicGet(`https://de1.api.radio-browser.info/json/stations/search?name=${encodeURIComponent(name)}&order=clickcount&reverse=true&limit=6&hidebroken=true`, { timeoutMs: 3000, headers: UA });
    const buf = res?.ok ? await readLimited(res, 1024 * 1024) : null;
    for (const item of buf ? JSON.parse(buf.toString('utf8')) : []) {
      const n = normalize(item?.name);
      if (!n || !(n === target || n.includes(target) || target.includes(n))) continue;
      const fav = String(item?.favicon || '').trim();
      if (!fav || /tunein\.com/i.test(fav)) continue;
      const img = await downloadRaster(fav);
      if (img) return img;
    }
  } catch { /* fall back to the monogram */ }
  return null;
}

export function monogram(label) {
  const clean = searchName(label || 'FM');
  const words = clean.split(/[\s\-_.]+/).filter(Boolean);
  const chars = (s, n) => Array.from(s).slice(0, n).join('');
  const initials = words.length === 0 ? 'FM' : words.length === 1 ? chars(words[0], 2).toUpperCase() : (chars(words[0], 1) + chars(words[1], 1)).toUpperCase();
  const hue = Math.floor(crypto.createHash('sha256').update(clean).digest()[0] * 360 / 256);
  const hue2 = (hue + 38) % 360;
  const esc = initials.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="hsl(${hue},72%,36%)"/><stop offset="100%" stop-color="hsl(${hue2},78%,18%)"/></linearGradient></defs>
  <rect width="160" height="160" rx="28" fill="url(#g)"/>
  <circle cx="80" cy="80" r="60" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="2"/>
  <text x="80" y="96" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="52" font-weight="800" letter-spacing="1" fill="#ffffff">${esc}</text>
</svg>`);
}

/** The logo of a configured radio binding: { bytes, mime, fallback } or null for an unknown id. */
export async function logo(id) {
  if (!id || id.length > 128) return null;
  const a = actions().find((x) => x.id === id && x.kind === 'radio');
  if (!a) return null;
  const online = !!controlsCfg().allowOnlineRadioLogos;
  const key = cacheKey(a, online);
  const hit = logos.get(key);
  if (hit && hit.until > Date.now()) return hit;
  let img = null;
  const icon = String(a.icon || '').trim();
  if (/^https?:\/\//i.test(icon)) img = await downloadRaster(icon);
  if (!img && online) img = await lookupOnline(a.label);
  const entry = img ? { ...img, fallback: false, until: Date.now() + 24 * 3600_000 } : { bytes: monogram(a.label), mime: 'image/svg+xml', fallback: true, until: Date.now() + 10 * 60_000 };
  if (logos.size > 128) logos.delete(logos.keys().next().value);
  logos.set(key, entry);
  return entry;
}

export const routes = [
  ['GET', /^\/controls\/radio-logo$/, async (req, res, m, url) => {
    const l = await logo(url.searchParams.get('id') || '');
    if (!l) { sendJson(res, 404, { error: 'No such radio station' }); return; }
    sendBytes(res, 200, l.mime, l.bytes, { 'Cache-Control': l.fallback ? 'no-store' : 'public, max-age=3600', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
  }],
  ['GET', /^\/controls\/radio-directory\/countries$/, async (req, res) => {
    try { return { countries: await countries() }; } catch (e) { sendJson(res, 502, { ok: false, error: e instanceof DirectoryUnavailable ? e.message : 'Radio directory is temporarily unavailable.' }); }
  }],
  ['GET', /^\/controls\/radio-directory\/stations$/, async (req, res, m, url) => {
    try { return { stations: await stations(url.searchParams.get('country'), url.searchParams.get('limit')) }; } catch (e) { sendJson(res, 502, { ok: false, error: e instanceof DirectoryUnavailable ? e.message : 'Radio directory is temporarily unavailable.' }); }
  }],
  // probes URLs the editor sends: only from the hub computer itself
  ['POST', /^\/controls\/radio-directory\/check$/, async (req, res, m, url, ctx, body) => {
    localOnly(ctx);
    const b = await jsonBody(req, body);
    return { results: await check(b?.stations) };
  }],
];

export const radioEnabled = (id) => actions().some((a) => a.kind === 'radio' && a.id === id && enabled(a));
