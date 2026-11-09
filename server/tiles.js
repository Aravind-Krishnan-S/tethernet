// Map tiles, fetched by the hub and cached on disk. OpenStreetMap's tile policy asks apps to identify themselves,
// cache, and keep to two connections; browsers loading tiles straight from it got "Access blocked" (403).
// TETHER_TILE_URL switches to another tile server, e.g. https://tiles.example.com/{z}/{x}/{y}.png.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ROOT } from './config.js';

const SOURCE = process.env.TETHER_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DIR = path.join(DATA_DIR, 'tiles');
const FRESH_MS = 7 * 86_400_000;
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch { return '0'; } })();
const UA = `Tethernet/${VERSION} (self-hosted personal device hub; tiles cached ${FRESH_MS / 86_400_000} days)`;

// At most two downloads at a time, as the policy asks; the rest wait their turn.
let active = 0;
const waiting = [];
async function slot(fn) {
  if (active >= 2) await new Promise((r) => waiting.push(r));
  active++;
  try { return await fn(); } finally { active--; waiting.shift()?.(); }
}

const inflight = new Map(); // same tile asked twice at once -> one download

function download(key, file) {
  if (!inflight.has(key)) {
    const [z, x, y] = key.split('/');
    const url = SOURCE.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    inflight.set(key, slot(async () => {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw Object.assign(new Error(`tile server said ${r.status}`), { status: 502 });
      const buf = Buffer.from(await r.arrayBuffer());
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, buf);
      fs.renameSync(`${file}.tmp`, file);
      return buf;
    }).finally(() => inflight.delete(key)));
  }
  return inflight.get(key);
}

/** Serves /tiles/{z}/{x}/{y}.png. Returns false if the path isn't a valid tile. */
export async function serve(res, pathname) {
  const m = /^\/tiles\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.png$/.exec(pathname);
  if (!m) return false;
  const [z, x, y] = m.slice(1).map(Number);
  if (z > 19 || x >= 2 ** z || y >= 2 ** z) return false;
  const key = `${z}/${x}/${y}`;
  const file = path.join(DIR, String(z), String(x), `${y}.png`);
  const send = (buf, age) => { res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': `private, max-age=${age}` }); res.end(buf); };
  let stat = null;
  try { stat = fs.statSync(file); } catch { /* not cached */ }
  if (stat && Date.now() - stat.mtimeMs < FRESH_MS) { send(fs.readFileSync(file), 86_400); return true; }
  try {
    send(await download(key, file), 86_400);
  } catch (e) {
    if (stat) send(fs.readFileSync(file), 300); // offline or refused: an old tile beats a blank square
    else { res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end(e.message); }
  }
  return true;
}

/** Drops tiles nobody looked at for 60 days, so the cache doesn't grow forever. */
export function prune() {
  const cutoff = Date.now() - 60 * 86_400_000;
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else { try { if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p); } catch { /* fine */ } }
    }
  };
  walk(DIR);
}
