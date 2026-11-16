// The PhoneBox agent's API (Program.cs) for the desk panel and editor: same paths, query parameters and JSON shapes,
// answered from Tethernet's own data. Paths here are relative to /api/desk.
import fs from 'node:fs';
import os from 'node:os';
import * as native from './native/index.js';
import * as config from './config.js';
import * as push from './push.js';
import * as pc from './pc.js';
import * as shortcuts from './shortcuts.js';
import * as rules from './rules.js';
import * as commands from './commands.js';
import * as calendar from './calendar.js';
import * as ping from './ping.js';
import * as proxy from './proxy.js';
import * as charge from './charge.js';
import { audit } from '../security.js';
import { httpError, int, isObj, clamp, parseValue } from './util.js';
import { currentCover } from './artlookup.js';
import * as lyrics from './lyrics.js';

const VERSION = (() => { try { return JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version; } catch { return '0'; } })();
const OS = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';

// ---------- native helper and integrations: null whenever they are unavailable ----------

async function nativeCall(method, args = {}, timeout = 1500) {
  if (!native.available) return null;
  try { return (await native.call(method, args, timeout)) ?? null; } catch { return null; }
}
// A snapshot read for /state at most this often; the panel polls every second and rules read the same values.
function cached(fn, ms = 800) {
  let at = 0, value = null, pending = null;
  return async () => {
    if (Date.now() - at < ms) return value;
    pending ??= fn().then((v) => { value = v; at = Date.now(); return v; }).finally(() => { pending = null; });
    return pending;
  };
}
const media = cached(() => nativeCall('media.snapshot'));
const audio = cached(() => nativeCall('audio.snapshot'));
const privacy = cached(() => nativeCall('privacy.snapshot'));

let obsMod;
let obsTried = 0;
async function obsSnapshot() {
  if (obsMod === undefined || (obsMod === null && Date.now() - obsTried > 60_000)) {
    obsTried = Date.now();
    obsMod = await import('./integrations/obs.js').catch(() => null);
  }
  const fn = obsMod?.snapshot ?? obsMod?.default?.snapshot;
  if (typeof fn !== 'function') return null;
  try {
    const o = await fn();
    return o?.connected ? { streaming: !!o.streaming, recording: !!o.recording, recordPaused: !!o.recordPaused } : null;
  } catch { return null; }
}
const obs = cached(obsSnapshot, 1500);
rules.setInputs({ media, privacy, obs, audio });

// ---------- state ----------

let lastPanelSeen = 0;

async function state(ev) {
  const [m, a, p, o] = await Promise.all([media(), audio(), privacy(), obs()]);
  const cfg = config.get();
  return {
    update: null, // Tethernet updates itself; the desk panel never offers an update
    ts: Date.now(),
    host: os.hostname(),
    cfgVersion: config.version(),
    pushVersion: push.version(),
    evSeq: push.lastSeq(),
    events: ev != null ? push.since(ev) : [],
    pc: pc.snapshot(),
    media: m,
    audio: a,
    ping: ping.snapshot(),
    rules: rules.activeIds(),
    rulesPaused: rules.paused(),
    privacy: p,
    obs: o,
    toggles: shortcuts.states(cfg, a),
  };
}

// ---------- request helpers ----------

const sendJson = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body === undefined ? '' : JSON.stringify(body));
};
const q = (url, k) => url.searchParams.get(k);
const qBool = (url, k) => /^(1|true)$/i.test(q(url, k) || '');

/** A webhook body (PushStore.ReadBody): ?value= wins; JSON as-is; anything else a trimmed string or number / boolean. */
function webhookValue(url, body) {
  if (url.searchParams.has('value')) return parseValue(q(url, 'value'));
  const { text, contentType } = body;
  const t = text.trim();
  if (/json/i.test(contentType || '')) {
    try { return JSON.parse(t === '' ? 'null' : t); } catch (e) { throw httpError(400, 'invalid JSON: ' + e.message); }
  }
  return parseValue(t);
}

const killAllowedError = { killed: 0, failed: 0, error: 'Terminating processes is disabled in the settings' };

// ---------- routes ----------
// [method, regex, handler, options]; options.raw = the router passes { text, contentType } (≤ 64 KB) instead of JSON.

export const routes = [
  ['GET', /^\/state$/, async (req, res, m, url) => { lastPanelSeen = Date.now(); const ev = int(q(url, 'ev')); return state(ev); }],

  ['GET', /^\/config$/, async (req) => ({ version: config.version(), config: config.toPublic(String(req.headers['x-phonebox-device'] || '') || null) })],

  ['GET', /^\/settings$/, async (req, res) => sendJson(res, 200, config.masked(), { 'X-Config-Version': String(config.version()) })],

  // Saves over what the editor loaded only (X-Config-Version); secrets come back masked and are kept. Adding or
  // changing a key or feed address is accepted only from the hub computer itself (DESK.md: settings that store secrets).
  ['PUT', /^\/settings$/, async (req, res, m, url, ctx, body) => {
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return sendJson(res, 415, { error: 'Send the settings as application/json.' });
    if (ctx.via !== 'session') throw httpError(403, 'Sign in to change the desk settings.');
    const expected = int(req.headers['x-config-version']);
    if (expected != null && expected !== config.version()) {
      return sendJson(res, 409, { error: 'The settings were changed in another tab or window after this one loaded them. Reload the page to see them; the changes made here were not saved.' });
    }
    if (!isObj(body)) throw httpError(400, 'Invalid JSON: expected an object');
    const next = config.unmask(body);
    const before = new Set(config.secretList(config.get()));
    if (!ctx.local && config.secretList(next).some((s) => !before.has(s))) {
      throw httpError(403, 'Keys, passwords and calendar addresses can only be added or changed on the computer running Tethernet.');
    }
    const version = config.save(next);
    audit(ctx.client, 'desk.settings_saved', null, ctx.ip);
    return { version };
  }],

  ['GET', /^\/catalog$/, async (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(`{"cols":${config.COLS},"rows":${config.ROWS},"widgets":${config.WIDGETS_JSON},"templates":${config.TEMPLATES_JSON}}`);
  }],

  ['GET', /^\/info$/, async () => ({
    version: VERSION, os: OS, configPath: 'Tethernet (desk settings are stored in its database)', logPath: 'the Tethernet console',
    adb: null, connected: Date.now() - lastPanelSeen < 15_000, via: Date.now() - lastPanelSeen < 15_000 ? 'Tethernet' : null,
    devices: [], appMissing: [], usbProblem: null, webviewProblem: null, tethernet: true,
  })],

  // Settings › Shortcuts › Test: runs the shortcut being edited (it may be unsaved) for the signed-in user.
  ['POST', /^\/shortcuts\/test$/, async (req, res, m, url, ctx, body) => {
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return sendJson(res, 415, { error: 'Send the shortcut as application/json.' });
    if (ctx.via !== 'session') throw httpError(403, 'Sign in to test shortcuts.');
    if (!isObj(body) || typeof body.cmd !== 'string' || !body.cmd.trim()) throw httpError(400, 'command is empty');
    const sc = { id: 'test', label: String(body.label || 'test'), cmd: body.cmd, args: body.args || null, cwd: body.cwd || null,
      steps: Array.isArray(body.steps) ? body.steps.filter((s) => typeof s === 'string').slice(0, 50) : null };
    audit(ctx.client, 'desk.shortcut_test', sc.cmd.slice(0, 200), ctx.ip);
    const err = await shortcuts.execute(sc, config.get());
    if (err) throw httpError(400, err);
    return {};
  }],

  // ---------- processes ----------
  ['GET', /^\/procs$/, async (req, res, m, url) => pc.procs(clamp(int(q(url, 'top')) ?? 40, 1, 200))],
  ['GET', /^\/procs\/icon$/, async (req, res, m, url) => {
    const file = pc.iconFile(q(url, 'name') || '');
    if (!file) return sendJson(res, 404, { error: 'No icon' });
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=3600' });
    res.end(fs.readFileSync(file));
  }],
  ['GET', /^\/procs\/detail$/, async (req, res, m, url) => pc.detail(q(url, 'name') || '')],
  // ?name=X ends every instance of X; ?pid=N ends one process. Only while an enabled page shows a processes widget
  // that allows it (the panel holds to confirm).
  ['POST', /^\/procs\/kill$/, async (req, res, m, url, ctx) => {
    if (!config.allowKill()) return sendJson(res, 403, killAllowedError);
    const pid = int(q(url, 'pid'));
    const name = q(url, 'name') || '';
    const r = pid != null ? await pc.killPid(pid) : await pc.killName(name);
    audit(ctx.client, 'desk.process_end', pid != null ? `pid ${pid}` : name, ctx.ip);
    return sendJson(res, r.killed > 0 ? 200 : 409, r);
  }],

  // ---------- volume and media (desk helper) ----------
  ['POST', /^\/volume$/, async (req, res, m, url) => {
    const op = q(url, 'op'), level = int(q(url, 'level'));
    const args = op === 'mute' ? { op: 'toggle' } : op === 'up' || op === 'down' ? { op } : level != null ? { level: clamp(level, 0, 100) } : null;
    if (!args || !native.available) return sendJson(res, 400, { error: native.available ? 'Give a level or an op.' : 'Volume control needs the desk helper (Windows).' });
    try { await native.call('audio.set', args, 3000); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    return (await nativeCall('audio.snapshot')) ?? {};
  }],
  ['POST', /^\/media\/([a-z-]+)$/, async (req, res, m, url) => {
    const action = { playpause: 'toggle', 'play-pause': 'toggle', previous: 'prev' }[m[1]] || m[1];
    if (!['play', 'pause', 'toggle', 'next', 'prev', 'seek'].includes(action)) return sendJson(res, 400, { error: 'Unknown media action.' });
    if (!native.available) return sendJson(res, 400, { error: 'Media control needs the desk helper (Windows).' });
    const ms = int(q(url, 'ms'));
    try {
      // Apple Music is sought by clicking its own progress bar (see AppUi in helper.cs), which can take a moment and can
      // decline when the PC is in use: the helper then answers with the reason instead of true.
      const r = await native.call('media.action', ms != null ? { action, ms } : { action }, action === 'seek' ? 9000 : 3000);
      if (typeof r === 'string' && !r.startsWith('clicked')) return sendJson(res, 409, { error: `Couldn’t seek: ${r}` });
    } catch (e) { return sendJson(res, 400, { error: e.message }); }
    return { ok: true, media: await nativeCall('media.snapshot') };
  }],
  // The current song's lyrics (looked up in the background; 'loading' until they arrive). Timestamps are in the song's own time.
  ['GET', /^\/lyrics$/, async () => lyrics.get(await media())],
  ['GET', /^\/art$/, async (req, res) => {
    let art = await nativeCall('media.art', {}, 3000);
    if (!art?.base64) { // no cover from the player: the looked-up one, if there is one for this song
      const found = currentCover();
      if (found) art = { mime: found.mime, base64: found.bytes.toString('base64') };
    }
    if (!art?.base64) return sendJson(res, 404, { error: 'No artwork' });
    res.writeHead(200, { 'Content-Type': /^image\/[a-z0-9.+-]+$/i.test(art.mime || '') ? art.mime : 'image/png', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(Buffer.from(art.base64, 'base64'));
  }],

  // ---------- shortcuts: only ones in the saved config ----------
  ['POST', /^\/run\/([^/]+)$/, async (req, res, m, url, ctx) => {
    const id = decodeURIComponent(m[1]);
    const err = await shortcuts.runById(config.get(), id, await audio());
    audit(ctx.client, 'desk.shortcut', id, ctx.ip);
    if (err) return sendJson(res, 500, { type: 'https://tools.ietf.org/html/rfc9110#section-15.6.1', title: 'An error occurred while processing your request.', status: 500, detail: err, error: err });
    return {};
  }],

  // ---------- webhooks: pushed values, notifications, page switches ----------
  ['GET', /^\/push$/, async () => ({ version: push.version(), items: push.snapshot() })],
  ['GET', /^\/push\/([^/]+)$/, async (req, res, m) => push.getValue(decodeURIComponent(m[1])) ?? sendJson(res, 404, { error: 'Not found' })],
  ['POST', /^\/push\/([^/]+)$/, pushSet, { raw: true }],
  ['PUT', /^\/push\/([^/]+)$/, pushSet, { raw: true }],
  ['DELETE', /^\/push\/([^/]+)$/, async (req, res, m) => (push.remove(decodeURIComponent(m[1])) ? {} : sendJson(res, 404, { error: 'Not found' }))],
  ['DELETE', /^\/push$/, async () => { push.clear(); return {}; }],
  ['POST', /^\/notify$/, async (req, res, m, url, ctx, body) => {
    const d = webhookValue(url, body);
    const payload = isObj(d) ? d : { text: d == null ? '' : String(d) };
    if (!('text' in payload) && !('title' in payload)) throw httpError(400, 'give a text or a title');
    return push.emitEvent('notify', payload);
  }, { raw: true }],
  // ?countdown=0 switches at once; otherwise the panel counts down like for a rule.
  ['POST', /^\/goto\/([^/]+)$/, async (req, res, m, url) => {
    const c = int(q(url, 'countdown'));
    return push.emitEvent('goto', { page: decodeURIComponent(m[1]), countdown: c == null ? null : clamp(c, 0, 30) });
  }],
  ['POST', /^\/refresh$/, async (req, res, m, url) => {
    calendar.wake();
    refreshHook?.();
    return push.emitEvent(qBool(url, 'reload') ? 'reload' : 'refresh');
  }],

  // ---------- rules ----------
  ['POST', /^\/rules\/pause$/, async (req, res, m, url) => ({ pausedUntil: rules.pause(int(q(url, 'minutes')) ?? 60) })],
  ['POST', /^\/rules\/test$/, async (req, res, m, url, ctx, body) => {
    if (!isObj(body) || !config.ACTIONS.includes(body.then ?? 'goto')) throw httpError(400, 'unknown action');
    const rule = config.normalizeRule({ when: 'always', then: 'goto', ...body });
    rule.id = String(body.id || '').trim() || 'test';
    await rules.test(rule);
    return { ok: true };
  }],

  // ---------- command widgets: only the command saved in that widget ----------
  ['GET', /^\/widget\/([^/]+)\/([^/]+)$/, async (req, res, m, url) =>
    commands.get(decodeURIComponent(m[1]), decodeURIComponent(m[2]), qBool(url, 'force')) ?? sendJson(res, 404, { error: 'No such command widget' })],

  // ---------- calendar, feed proxy ----------
  ['GET', /^\/calendar$/, async () => calendar.snapshot()],
  ['GET', /^\/proxy$/, async (req, res, m, url) => proxy.fetchFeed(q(url, 'url'), res)],

  // ---------- phone battery and charge guard ----------
  ['POST', /^\/phone\/battery$/, async (req, res, m, url) => {
    const level = int(q(url, 'level'));
    if (level == null || !url.searchParams.has('plugged')) throw httpError(400, 'give level and plugged');
    const temp = Number(q(url, 'temp'));
    charge.setReport(level, qBool(url, 'plugged'), Number.isFinite(temp) ? temp : null, q(url, 'source'), q(url, 'usb'));
    return {};
  }],
  ['GET', /^\/charge$/, async () => charge.status()],
  // Settings › Charge › Test switches the real plug, so only from the hub computer.
  ['POST', /^\/charge\/test$/, async (req, res, m, url, ctx) => {
    const action = q(url, 'action');
    if (action !== 'on' && action !== 'off') return {};
    if (!ctx.local) throw httpError(403, 'Test the charge guard from the computer running Tethernet.');
    const err = await charge.switchPower(config.get().charge, action);
    if (err) throw httpError(400, err);
    return { ok: true };
  }],

  // ---------- phones, pairing, updates: Tethernet handles these ----------
  ['GET', /^\/phones$/, async () => {
    const c = config.get();
    const p = c.phones[0];
    return [{ id: p?.id || 'tethernet', model: null, lastSeen: lastPanelSeen || null, via: 'Tethernet', webView: null, webviewProblem: null, name: p?.name || null, pages: p?.pages || null }];
  }],
  ['GET', /^\/lan$/, async () => ({ configured: false, active: false, port: null, restartNeeded: false, hosts: [], fingerprint: null, handledBy: 'tethernet',
    message: 'Phones and tablets connect through Tethernet (Tailscale); there is no separate desk pairing.' })],
  ['GET', /^\/pair$/, async () => ({ enabled: false, pc: os.hostname(), handledBy: 'tethernet' })],
  ['POST', /^\/pair\/start$/, async () => ({ enabled: false, configured: false, handledBy: 'tethernet', message: 'Pair devices in Tethernet › Devices.' })],
  ['GET', /^\/pair\/status$/, async () => ({ claims: 0 })],
  ['POST', /^\/pair\/(cancel|claim)$/, async () => ({ handledBy: 'tethernet' })],
  ['GET', /^\/update$/, async () => ({ status: updateStatus(), auto: false, installed: true, handledBy: 'tethernet' })],
  ['POST', /^\/update\/check$/, async () => updateStatus()],
  ['POST', /^\/update\/apply$/, async () => { throw httpError(400, 'Tethernet updates the desk panel together with itself.'); }],
];

const updateStatus = () => ({ state: 'idle', agentVersion: VERSION, appVersion: null, latest: null, lastCheck: null, agentUpdate: false, appUpdate: false, error: null, handledBy: 'tethernet' });

async function pushSet(req, res, m, url, ctx, body) {
  const key = decodeURIComponent(m[1]);
  const data = webhookValue(url, body);
  const ttl = int(q(url, 'ttl'));
  const err = push.setValue(key, data, ttl);
  if (err) throw httpError(400, err);
  return { ok: true, key, version: push.version() };
}

// Approvals belong to ./ai.js; these answer only if it doesn't (the router puts them last).
export const fallbackRoutes = [
  ['GET', /^\/approvals$/, async () => ({ items: [] })],
  ['POST', /^\/approvals\/([^/]+)$/, async (req, res) => sendJson(res, 404, { error: 'No such prompt.' })],
];

let refreshHook = null;
/** Something else to refresh on /refresh (quotas, GitHub…). */
export function onRefresh(fn) { refreshHook = fn; }

/** Rule triggers answered from the AI worker's data (sessions, quotas, GitHub), when its modules are there. */
export async function wireAiConditions() {
  const work = await import('./ai-work.js').catch(() => null);
  const quota = await import('./ai-quota.js').catch(() => null);
  const has = (names, s) => names.length === 0 || names.some((n) => String(s || '').toLowerCase().includes(n.toLowerCase()));
  if (typeof work?.sessionSnapshot === 'function') {
    for (const [when, status] of [['session-waiting', 'waiting'], ['session-busy', 'busy']]) {
      rules.registerCondition(when, (r, names) => {
        const s = (work.sessionSnapshot() || []).find((x) => x.status === status && (names.length === 0
          || names.some((n) => String(x.project || '').toLowerCase().includes(n.toLowerCase()) || String(x.tool || '').toLowerCase() === n.toLowerCase())));
        return s ? [true, status === 'waiting' ? `${s.project}: ${s.waitingFor || 'needs you'}` : `${s.project} is working`] : [false, ''];
      });
    }
  }
  if (typeof work?.githubSnapshot === 'function') {
    rules.registerCondition('review-requested', (r, names) => {
      const reviews = work.githubSnapshot()?.reviewRequests || [];
      const pr = reviews.find((p) => !p.draft && has(names, p.repo));
      return pr ? [true, reviews.length > 1 ? `${reviews.length} reviews waiting` : `${pr.repo}#${pr.number}`] : [false, ''];
    });
    rules.registerCondition('ci-failed', (r, names) => {
      const pr = (work.githubSnapshot()?.myPrs || []).find((p) => ['FAILURE', 'ERROR'].includes(String(p.ci || '').toUpperCase()) && has(names, p.repo));
      return pr ? [true, `CI failed: ${pr.repo}#${pr.number}`] : [false, ''];
    });
  }
  if (typeof quota?.snapshot === 'function') {
    rules.registerCondition('quota-above', (r, names) => {
      const lim = r.value ?? 80;
      for (const p of quota.snapshot() || []) {
        if (names.length && !names.some((n) => [p.id, p.name].some((x) => String(x || '').toLowerCase().includes(n.toLowerCase())))) continue;
        const hit = (p.limits || []).filter((l) => l.percent >= lim).sort((a, b) => b.percent - a.percent)[0];
        if (hit) return [true, `${p.name} ${hit.label} ${Math.round(hit.percent)}%`];
      }
      return [false, ''];
    });
  }
}
