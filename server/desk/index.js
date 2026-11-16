// Desk panel API router (/api/desk/*): PhoneBox's agent API answered by the hub; see docs/DESK.md.
// Each module exports routes = [[method, /^\/path$/, async (req, res, m, url, ctx, body) => result, options?]].
// A returned object is sent as JSON 200; a handler that needs another status, a binary or a stream writes res itself.
import * as core from './core.js';
import * as controlsMod from './controls.js';
import * as aiMod from './ai.js';
import * as fansMod from './fans.js';
import * as ping from './ping.js';
import * as rules from './rules.js';
import * as calendar from './calendar.js';
import * as charge from './charge.js';
import * as push from './push.js';
import { seedWeather } from './seed.js';
import { httpError } from './util.js';

const MAX_JSON = 1 << 20;

// Core first so its contract holds; other workers' routes next; fallbacks (approvals) only if nobody else answers.
const ROUTES = [...core.routes, ...fansMod.routes, ...(controlsMod.routes || []), ...(aiMod.routes || []), ...core.fallbackRoutes];

async function readBody(req, limit) {
  const declared = Number(req.headers['content-length']);
  if (declared > limit) { req.resume(); return { tooLarge: true }; }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) return { tooLarge: true };
    chunks.push(c);
  }
  return { text: Buffer.concat(chunks).toString('utf8') };
}

export async function handle(req, res, url, ctx) {
  const p = url.pathname.slice('/api/desk'.length) || '/';
  for (const [method, re, fn, opts] of ROUTES) {
    if (req.method !== method) continue;
    const m = re.exec(p);
    if (!m) continue;
    let body = null;
    if (method !== 'GET' && method !== 'HEAD') {
      if (opts?.raw) {
        // webhook bodies: JSON or plain text, 64 KB like PushStore (?value= needs no body)
        const r = await readBody(req, push.MAX_BYTES);
        if (r.tooLarge) throw httpError(400, `body too large (max ${push.MAX_BYTES / 1024} KB)`);
        body = { text: r.text, contentType: req.headers['content-type'] || '' };
      } else if (!opts?.stream) {
        const r = await readBody(req, MAX_JSON);
        if (r.tooLarge) throw httpError(413, 'The request is too large (1 MB at most).');
        if (r.text.trim()) {
          try { body = JSON.parse(r.text); }
          catch (e) { if (/json/i.test(req.headers['content-type'] || '')) throw httpError(400, 'Invalid JSON: ' + e.message); }
        }
      }
    }
    const out = await fn(req, res, m, url, ctx, body);
    if (!res.headersSent && !res.writableEnded) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(out ?? {}));
    }
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ error: 'Unknown desk endpoint' }));
}

let started = false;
let seedTimer = null;

export function start() {
  if (started) return;
  started = true;
  ping.start();
  rules.start();
  calendar.start();
  charge.start();
  core.wireAiConditions().catch(() => {});
  if (typeof aiMod.refresh === 'function') core.onRefresh(() => aiMod.refresh().catch(() => {}));
  // other desk modules with background work (quotas, sessions, Control Deck…)
  for (const mod of [aiMod, controlsMod]) if (typeof mod.start === 'function') { try { mod.start(); } catch (e) { console.error('desk start:', e.message); } }
  // the push TTL sweep: expired values go away even while no panel polls
  sweep = setInterval(() => push.purge(), 30_000);
  // weather where this computer is, once its location is known (Tethernet looks it up shortly after start)
  seedTimer = setTimeout(() => seedWeather().catch(() => {}), 20_000);
  seedTimer.unref?.();
  sweep.unref();
}

let sweep = null;
export function stop() {
  ping.stop(); rules.stop(); calendar.stop(); charge.stop();
  clearInterval(sweep); clearTimeout(seedTimer);
  push.flush();
  for (const mod of [aiMod, controlsMod]) if (typeof mod.stop === 'function') { try { mod.stop(); } catch {} }
  started = false;
}
