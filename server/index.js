import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { ROOT, PUBLIC_DIR, PORT, BIND } from './config.js';
import { prune, getSetting, setSetting } from './db.js';
import * as auth from './auth.js';
import { CSP, WIDGET_FRAME_CSP, hostAllowed, applyHeaders, rateLimit, audit, recentAudit, verifyAudit } from './security.js';
import { metrics, latest, live, startSampler, stopSampler, systemInfo, history, topApps } from './metrics.js';
import * as apps from './apps.js';
import * as term from './terminal.js';
import * as ts from './tailscale.js';
import * as loc from './location.js';
import * as files from './files.js';
import * as hub from './hub.js';
import * as tasks from './tasks.js';
import * as ai from './ai.js';
import * as friends from './friends.js';
import * as power from './power.js';
import * as tiles from './tiles.js';
import * as grid from './grid.js';
import * as remote from './remote/index.js';
import * as hubHealth from './hubhealth.js';
import * as modelLib from './modellib.js';
import * as training from './training.js';
import * as netAccounts from './netaccounts.js';
import * as desk from './desk/index.js';
import * as spotify from './desk/integrations/spotify.js';
import QRCode from 'qrcode';
import { startLocalWorker, stopLocalWorker, restartLocalWorker } from './localworker.js';

// ---------- static files ----------

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

const NM = path.join(ROOT, 'node_modules');
const VENDOR = {
  'uplot.js': 'uplot/dist/uPlot.iife.min.js',
  'uplot.css': 'uplot/dist/uPlot.min.css',
  'leaflet.js': 'leaflet/dist/leaflet.js',
  'leaflet.css': 'leaflet/dist/leaflet.css',
  'xterm.mjs': '@xterm/xterm/lib/xterm.mjs',
  'xterm.css': '@xterm/xterm/css/xterm.css',
  'xterm-fit.mjs': '@xterm/addon-fit/lib/addon-fit.mjs',
};

const ICONS = [
  'activity', 'chart-spline', 'layout-grid', 'square-terminal', 'map-pin', 'laptop', 'smartphone', 'monitor', 'tablet', 'lock',
  'cpu', 'memory-stick', 'arrow-down-up', 'hard-drive', 'battery', 'battery-charging', 'battery-low', 'search', 'star', 'x', 'plus',
  'refresh-cw', 'log-out', 'sun', 'moon', 'sun-moon', 'copy', 'check', 'chevron-down', 'chevron-right', 'chevron-up', 'chevron-left',
  'arrow-up', 'arrow-down', 'arrow-left', 'arrow-right', 'locate-fixed', 'map', 'list', 'circle-alert', 'external-link',
  'clipboard-paste', 'a-arrow-up', 'a-arrow-down', 'app-window', 'navigation', 'loader-circle', 'server', 'globe', 'radio-tower',
  'key-round', 'monitor-off', 'settings', 'circle-x', 'square-x', 'corner-down-left',
  'download', 'upload', 'folder', 'folder-plus', 'file', 'file-text', 'file-image', 'file-video', 'file-audio', 'file-archive', 'pencil', 'trash-2',
  'gauge', 'sliders-horizontal', 'leaf', 'plug', 'history', 'fan', 'bot', 'send', 'play', 'square', 'rotate-ccw', 'ellipsis', 'hard-drive-upload', 'workflow', 'badge-check', 'triangle-alert', 'shield-check', 'circle-help', 'users', 'user-plus', 'link', 'eye', 'eye-off', 'lock-keyhole', 'layout-dashboard',
  // Continuity design: navigation, quick actions and appearance
  'house', 'zap', 'palette', 'image', 'pipette', 'menu', 'panel-left-close', 'panel-left-open', 'power', 'clipboard-copy', 'circle-user', 'sparkles', 'brain', 'layers', 'music', 'cloud', 'chevrons-up-down',
];

function buildSprite() {
  const dir = path.join(NM, 'lucide-static', 'icons');
  const symbols = ICONS.map((name) => {
    const file = path.join(dir, `${name}.svg`);
    if (!fs.existsSync(file)) { console.warn('missing icon', name); return ''; }
    const inner = fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    return `<symbol id="${name}" viewBox="0 0 24 24">${inner.trim()}</symbol>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${symbols.join('')}</svg>`;
}
const sprite = buildSprite();

function sendFile(res, file, cache = 'no-cache') {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': cache });
    fs.createReadStream(file).pipe(res);
  });
}

function send(res, status, body, headers = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}

const BODY_LIMIT = { default: 256 * 1024, big: 8 * 1024 * 1024 };
// Routes that legitimately carry large JSON: worker output and AI chunks, hub sync, task data, chat requests.
const BIG_BODY = (key) => key.startsWith('POST /api/worker/') || key === 'POST /api/hub/merge' || key === 'POST /api/tasks';

function readJson(req, limit = BODY_LIMIT.default) {
  return readRaw(req, limit).then((buf) => {
    try { const raw = buf.toString('utf8'); return raw ? JSON.parse(raw) : {}; } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
  });
}

function readRaw(req, limit = BODY_LIMIT.default) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, tooBig = false;
    req.on('data', (c) => {
      if (tooBig) return; // keep draining so the 413 reply can still be sent
      size += c.length;
      if (size > limit) { tooBig = true; chunks.length = 0; reject(Object.assign(new Error('Request too large'), { status: 413 })); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!tooBig) resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
    req.on('aborted', () => reject(Object.assign(new Error('Request aborted'), { status: 400 })));
  });
}

// ---------- API ----------

async function whoami(req) {
  const ip = auth.clientIp(req);
  const device = ip === 'local' ? await ts.selfDevice() : await ts.deviceForIp(ip);
  return device;
}

const routes = {
  'GET /api/auth/state': async (req) => ({
    hasPasscode: auth.hasPasscode(), authed: !!auth.session(req), canSetup: auth.isLocal(req), canReset: auth.isLocal(req),
  }),
  'POST /api/auth/setup': async (req, res, body) => {
    // Setup is for the very first passcode only. A stolen cookie must not be able to replace it; use Windows Hello reset instead.
    if (auth.hasPasscode()) throw Object.assign(new Error('A passcode is already set. Use “Forgot passcode?” on the laptop to change it.'), { status: 409 });
    if (!auth.isLocal(req)) throw Object.assign(new Error('Set the passcode from the laptop itself, at http://localhost:' + PORT), { status: 403 });
    auth.validatePasscode(body.passcode);
    await auth.setPasscode(body.passcode);
    audit('local', 'passcode set', null, auth.clientIp(req));
    await auth.login(req, res, body.passcode);
    return { ok: true };
  },
  'POST /api/auth/reset/verify': async (req) => ({ token: await auth.verifyForReset(req) }),
  'POST /api/auth/reset/finish': async (req, res, body) => { await auth.finishReset(req, res, String(body.token || ''), body.passcode); return { ok: true }; },
  'POST /api/auth/login': async (req, res, body) => { await auth.login(req, res, body.passcode); return { ok: true }; },
  'POST /api/auth/logout': async (req, res) => { auth.logout(req, res); return { ok: true }; },
  'GET /api/security/sessions': async (req) => ({ sessions: await auth.listSessions(req) }),
  'POST /api/security/sessions/revoke': async (req, res, body) => {
    const n = body.all ? auth.revokeOtherSessions(req) : auth.revokeSession(req, String(body.id || ''));
    audit('session', body.all ? 'signed out other devices' : 'signed out a device', null, auth.clientIp(req));
    return { ok: true, revoked: n };
  },
  ...hubHealth.routes, ...modelLib.routes, ...training.routes, ...netAccounts.routes,
  'GET /api/remote/info': async () => remote.info(),
  'POST /api/remote/settings': async (req, res, b) => { const r = remote.saveSettings(b || {}); audit('session', 'remote desktop settings changed', JSON.stringify(r), auth.clientIp(req)); return r; },
  'GET /api/security/settings': async () => ({ ipGeo: !!getSetting('ipGeo', false) }),
  'POST /api/security/settings': async (req, res, body) => {
    if (typeof body.ipGeo === 'boolean') { setSetting('ipGeo', body.ipGeo); audit('session', body.ipGeo ? 'turned on IP-based locations' : 'turned off IP-based locations', null, auth.clientIp(req)); }
    return { ipGeo: !!getSetting('ipGeo', false) };
  },
  'GET /api/security/audit': async (req, res, body, url) => ({ events: recentAudit(Number(url.searchParams.get('limit')) || 100), integrity: verifyAudit() }),

  'GET /api/system': async (req) => ({ ...systemInfo(), self: await ts.selfDevice(), you: await whoami(req) }),
  'GET /api/history': async (req, res, body, url) => history(url.searchParams.get('range')),
  'GET /api/history/apps': async (req, res, body, url) => {
    const to = Number(url.searchParams.get('to')) || Date.now();
    const from = Number(url.searchParams.get('from')) || to - 86_400_000;
    return topApps(from, to);
  },

  'GET /api/apps': async (req, res, body, url) => ({ ...(await apps.listApps({ refresh: url.searchParams.has('refresh') })), favorites: apps.favorites() }),
  'POST /api/apps/launch': async (req, res, body) => { const app = await apps.launch(body.id); audit('session', 'launched app', app?.name || body.id, auth.clientIp(req)); return { app }; },
  'POST /api/apps/favorite': async (req, res, body) => ({ favorites: apps.setFavorite(String(body.id), !!body.on) }),
  'POST /api/processes/close': async (req, res, body) => { audit('session', body.force ? 'force-closed process' : 'closed process', body.pid, auth.clientIp(req)); return apps.closeProcess(body.pid, !!body.force); },
  'POST /api/screen-off': async (req) => { audit('session', 'turned the screen off', null, auth.clientIp(req)); await apps.screenOff(); return { ok: true }; },
  'POST /api/lock': async (req) => { audit('session', 'locked the laptop', null, auth.clientIp(req)); apps.lockWorkstation(); return { ok: true }; },
  'POST /api/clipboard': async (req, res, b) => { const n = await apps.setClipboard(b?.text); audit('session', 'sent clipboard text to the laptop', `${n} characters`, auth.clientIp(req)); return { ok: true, length: n }; },

  'GET /api/devices': async (req) => ({ ...(await loc.devicesWithLocations()), you: (await whoami(req))?.id || null }),
  'POST /api/location': async (req, res, body) => {
    const device = await whoami(req);
    if (!device) throw Object.assign(new Error('Could not tell which Tailscale device this is.'), { status: 400 });
    loc.report(device.id, body, 'gps');
    return { ok: true, device: device.id };
  },
  'POST /api/location/refresh': async () => {
    const self = await ts.selfDevice();
    await Promise.all([loc.refreshWindowsLocation(self?.id), loc.refreshIpLocations()]);
    return loc.devicesWithLocations();
  },

  'GET /api/terminals': async () => ({ terminals: term.list() }),
  'POST /api/terminals': async (req, res, body) => { audit('session', 'opened a terminal', body.shell, auth.clientIp(req)); return term.create(body.shell, Number(body.cols) || 80, Number(body.rows) || 24); },
  'POST /api/terminals/kill': async (req, res, body) => ({ ok: term.kill(String(body.id)) }),

  // ----- files -----
  'GET /api/files/roots': async () => ({ roots: files.listRoots() }),
  'GET /api/files/list': async (req, res, body, url) => files.list(url.searchParams.get('root'), url.searchParams.get('path') || ''),
  'POST /api/files/mkdir': async (req, res, b) => files.mkdir(b.root, b.path, b.name),
  'POST /api/files/rename': async (req, res, b) => files.rename(b.root, b.path, b.name),
  'POST /api/files/delete': async (req, res, b) => files.remove(b.root, b.path),

  // ----- backup -----
  'GET /api/backup/summary': async () => ({ devices: files.backupSummary() }),
  'POST /api/backup/check': async (req, res, b) => {
    const device = (await whoami(req))?.name || 'this device';
    if (!Array.isArray(b.files) || b.files.length > 5000) throw Object.assign(new Error('Send up to 5000 files at a time.'), { status: 400 });
    return { device, missing: files.backupMissing(device, b.files) };
  },

  // ----- hub (browser side) -----
  'GET /api/hub/status': async () => ({ ...hub.status(), workers: hub.workers(), jobs: hub.listJobs(), syncKey: hub.syncKey(), shells: hub.SHELLS, port: PORT }),
  'POST /api/hub/jobs': async (req, res, b) => hub.submitJob(b),
  'POST /api/hub/jobs/cancel': async (req, res, b) => { hub.cancelJob(String(b.id)); return { ok: true }; },
  'POST /api/hub/jobs/rerun': async (req, res, b) => hub.rerunJob(String(b.id)),
  'POST /api/hub/jobs/clear': async () => { hub.clearFinished(); return { ok: true }; },
  'GET /api/hub/job': async (req, res, b, url) => hub.getJob(url.searchParams.get('id')),
  'POST /api/hub/workers': async (req, res, b) => hub.createWorker(b.name),
  'GET /api/fans': async () => ({ devices: hub.fans() }),

  // ----- AI sharing (browser side) -----
  'GET /api/ai/status': async () => ai.status(),
  'POST /api/ai/device': async (req, res, b) => { ai.setDeviceEnabled(String(b.id), !!b.enabled); return { ok: true }; },
  'POST /api/ai/model': async (req, res, b) => { ai.setModelEnabled(String(b.id), String(b.model), !!b.enabled); return { ok: true }; },
  'POST /api/ai/keys': async (req, res, b) => ai.createKey(b.name),
  'POST /api/ai/keys/revoke': async (req, res, b) => { ai.revokeKey(String(b.id)); return { ok: true }; },
  'GET /api/grid': async () => grid.view(),
  'POST /api/grid/llama': async (req, res, b) => { const dir = grid.setLlamaDir(b.dir); audit('session', 'grid llama.cpp folder set', dir || '(PATH)', auth.clientIp(req)); restartLocalWorker(); return grid.view(); },
  'POST /api/grid/folder': async (req, res, b) => { grid.addModelDir(b.dir); return grid.view(); },
  'POST /api/grid/start': async (req, res, b) => {
    const v = grid.start({ model: String(b.model || ''), devices: b.devices, ctx: b.ctx });
    audit('session', 'grid model started', `${v.session.model} on ${v.session.members.map((m) => m.name).join(', ') || 'the hub only'}`, auth.clientIp(req));
    return v;
  },
  'POST /api/grid/stop': async (req) => { grid.stop(); audit('session', 'grid model stopped', null, auth.clientIp(req)); return grid.view(); },

  'POST /api/hub/workers/benchmark': async (req, res, b) => { hub.requestBenchmark(String(b.id)); return { ok: true }; },

  // ----- tasks split across devices -----
  'GET /api/tasks': async () => ({ tasks: tasks.listTasks(), kinds: tasks.KINDS }),
  'GET /api/tasks/get': async (req, res, b, url) => tasks.getTask(url.searchParams.get('id')),
  'GET /api/tasks/output': async (req, res, b, url) => ({ output: tasks.taskOutput(url.searchParams.get('id')) }),
  'POST /api/tasks': async (req, res, b) => tasks.createTask(b),
  'POST /api/tasks/recommend': async (req, res, b) => tasks.recommendSplit(b),
  'POST /api/tasks/cancel': async (req, res, b) => { tasks.cancelTask(String(b.id)); return { ok: true }; },
  'POST /api/tasks/retry': async (req, res, b) => tasks.retryFailed(String(b.id)),
  'POST /api/tasks/delete': async (req, res, b) => { tasks.deleteTask(String(b.id)); return { ok: true }; },
  'POST /api/hub/workers/revoke': async (req, res, b) => { hub.revokeWorker(String(b.id)); return { ok: true }; },
  // The address phones should open, as text and as a QR code. Shown on the laptop's own login page too, so it is
  // also allowed before sign-in, but only from the laptop itself.
  'GET /api/connect': async (req) => {
    if (!auth.isLocal(req) && !auth.session(req)) throw Object.assign(new Error('Sign in first.'), { status: 401 });
    const url = await friends.hubUrl();
    if (!url) return { url: null };
    return { url, svg: await QRCode.toString(url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } }) };
  },
  'GET /api/power': async () => ({ modes: Object.entries(power.MODES).map(([key, m]) => ({ key, name: m.name })), plans: await power.plans(), fan: power.fanStatus() }),
  'POST /api/power/mode': async (req, res, b) => { const r = await power.setMode(String(b.mode)); audit('me', 'power.mode', r.mode, auth.clientIp(req)); return r; },
  'POST /api/power/plan': async (req, res, b) => { const r = await power.setPlan(b.guid); audit('me', 'power.plan', r.plan, auth.clientIp(req)); return r; },
  'POST /api/power/fan': async (req, res, b) => { const r = await power.setFan(String(b.mode)); audit('me', 'power.fan', r.fanMode, auth.clientIp(req)); return r; },
  'POST /api/power/fan/manual/learn': async (req) => { const r = await power.learnManual(); audit('me', 'power.fan_manual_learned', String(r.value), auth.clientIp(req)); return r; },
  // Switching fan profile control on or off is one Windows administrator prompt on the laptop, so it only makes sense when
  // someone is sitting at it. The outcome shows in GET /api/power (fan.request); see power.elevateFan.
  'POST /api/power/fan/enable': async (req) => {
    if (!auth.isLocal(req)) throw Object.assign(new Error('Turn on fan control from the laptop itself: Windows will ask for administrator permission there.'), { status: 403 });
    const r = power.elevateFan('allow');
    audit('me', 'power.fan_control_requested', null, auth.clientIp(req));
    return r;
  },
  'POST /api/power/fan/disable': async (req) => {
    if (!auth.isLocal(req)) throw Object.assign(new Error('Turn off fan control from the laptop itself: Windows will ask for administrator permission there.'), { status: 403 });
    const r = power.elevateFan('revoke');
    audit('me', 'power.fan_control_off_requested', null, auth.clientIp(req));
    return r;
  },
  'GET /api/friends': async () => friends.list(),
  'POST /api/friends/name': async (req, res, b) => ({ name: friends.setHubName(b.name) }),
  'POST /api/friends/invite': async (req, res, b) => { const r = await friends.createInvite(b); audit('me', 'friend.invite_created', String(b.label || ''), auth.clientIp(req)); return r; },
  'POST /api/friends/invite/cancel': async (req, res, b) => { friends.cancelInvite(b.id); return { ok: true }; },
  'POST /api/friends/accept': async (req, res, b) => friends.accept(b.code),
  'POST /api/friends/check': async (req, res, b) => friends.check(b.id),
  'POST /api/friends/remove': async (req, res, b) => friends.remove(b.id),
  'POST /api/friends/permission': async (req, res, b) => friends.setPermission(b.id, String(b.devices)),
  'POST /api/friends/requests/decide': async (req, res, b) => friends.decide(b.id, String(b.decision)),
  'POST /api/friends/view-devices': async (req, res, b) => friends.viewDevices(b.id, b.request),
};

// Called by other people's hubs (friends). No session: each request is signed with the calling hub's key (see friends.js).
const signedRoutes = {
  'POST /api/friends/handshake': (req, raw, ip) => friends.handshake(req, raw, ip),
  'POST /api/friends/ping': (req, raw) => friends.ping(req, raw),
  'POST /api/friends/bye': (req, raw, ip) => friends.bye(req, raw, ip),
  'POST /api/friends/devices': (req, raw, ip) => friends.devicesFor(req, raw, ip),
};

// Streamed bodies and downloads: signed-in, but the body is not parsed as JSON. fn(req, res, url).
const rawRoutes = {
  'GET /api/files/download': async (req, res, url) => files.download(req, res, url.searchParams.get('root'), url.searchParams.get('path') || '', url.searchParams.has('inline')),
  'PUT /api/files/upload': async (req, res, url) => files.upload(req, url.searchParams.get('root'), url.searchParams.get('path') || '', url.searchParams.get('name')),
  'PUT /api/backup/upload': async (req, res, url) => files.backupStore(req, (await whoami(req))?.name || 'this device',
    { key: url.searchParams.get('key'), name: url.searchParams.get('name'), modified: url.searchParams.get('modified') }),
};

// Called by workers and standby hubs with a bearer token instead of a browser session.
const bearerRoutes = {
  'POST /api/worker/poll': async (req, res, b) => {
    const w = hub.authWorker(req);
    ai.report(w, b.info); hub.setFans(w.id, b.info?.fans); grid.report(w, b.info?.grid);
    hubHealth.record(w, b.info?.health); modelLib.recordInventory(w, b.info?.models);
    return { ...hub.poll(w, b), grid: grid.instruction(w) };
  },
  'POST /api/worker/ai/next': async (req) => ai.next(hub.authWorker(req)),
  'POST /api/worker/ai/begin': async (req, res, b) => ai.begin(hub.authWorker(req), b),
  'POST /api/worker/ai/chunk': async (req, res, b) => ai.chunk(hub.authWorker(req), b),
  'POST /api/worker/ai/end': async (req, res, b) => ai.end(hub.authWorker(req), b),
  'POST /api/worker/output': async (req, res, b) => { hub.requireActive(); hub.appendOutput(hub.authWorker(req), String(b.id), b.text); return { ok: true }; },
  'POST /api/worker/finish': async (req, res, b) => { hub.requireActive(); hub.finishJob(hub.authWorker(req), String(b.id), { exit: Number(b.exit), status: b.status }); return { ok: true }; },
  'GET /api/hub/snapshot': async (req) => { hub.checkSyncKey(req); return hub.snapshot(); },
  'POST /api/hub/merge': async (req, res, b) => { hub.checkSyncKey(req); hub.merge(b); return { ok: true }; },
};

const RATE_LIMIT = Number(process.env.TETHER_RATE_LIMIT) || 6000;
const PUBLIC_ROUTES = new Set(['GET /api/connect', 'GET /api/auth/state', 'POST /api/auth/setup', 'POST /api/auth/login', 'POST /api/auth/reset/verify', 'POST /api/auth/reset/finish']);

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  applyHeaders(req, res);
  if (!auth.allowedNetwork(req)) return send(res, 403, { error: 'Tethernet only answers to this laptop and your Tailscale devices.' });
  if (!hostAllowed(req)) return send(res, 421, { error: 'Unrecognised host name. Open Tethernet by its Tailscale address, or add the name to TETHER_ALLOWED_HOSTS.' });
  // Flood brake for API calls only (the page's own files are exempt); raise with TETHER_RATE_LIMIT per minute.
  const wait = url.pathname.startsWith('/api/') || url.pathname.startsWith('/v1/') ? rateLimit('req', auth.clientIp(req), RATE_LIMIT, 60_000) : 0;
  if (wait) return send(res, 429, { error: 'Too many requests. Slow down.' }, { 'Retry-After': String(wait) });

  // OpenAI-style gateway: apps send an API key; Tethernet's own chat uses the signed-in session.
  if (url.pathname.startsWith('/v1/')) {
    const apiKey = ai.authKey(req);
    const signedIn = !apiKey && auth.session(req);
    const fail = (status, message) => send(res, status, { error: { message, type: 'invalid_request_error', code: status } });
    if (!apiKey && !signedIn) return fail(401, 'Send an API key as "Authorization: Bearer tk_…". Create one in Tethernet › AI.');
    if (signedIn && req.method !== 'GET' && !auth.sameOrigin(req)) return fail(403, 'Cross-site request blocked.');
    try { return await ai.handleV1(req, res, url, { client: apiKey ? apiKey.name : 'Tethernet chat' }); }
    catch (e) {
      if (!e.status) console.error('v1', e);
      if (res.headersSent) return res.destroy();
      return send(res, e.status || 500, { error: { message: e.status ? e.message : 'Something went wrong on the hub.', type: e.aiType || 'server_error', code: e.status || 500 } });
    }
  }

  // Desk panel API (PhoneBox-compatible, see docs/DESK.md). Signed-in sessions; webhooks may also use an API key.
  if (url.pathname === '/api/desk' || url.pathname.startsWith('/api/desk/')) {
    try {
      const sub = url.pathname.slice('/api/desk'.length);
      const webhook = /^\/(push(\/|$)|notify$|goto\/|refresh$)/.test(sub) && req.method !== 'GET';
      const key = webhook ? ai.authKey(req) : null;
      // Claude Code's permission hook (curl on this computer, see server/desk/ai-hook.js): no session, but only from
      // this computer, never from a web page (no Origin; JSON, which a page can't send cross-site without a preflight).
      const hook = sub === '/claude/hook-event' && req.method === 'POST' && auth.isLocal(req) && !req.headers.origin &&
        /^application\/json\b/i.test(req.headers['content-type'] || '');
      // Spotify's OAuth redirect comes back to this computer's address without the session cookie (another host name):
      // accepted only with a state value this hub issued moments ago and a code, which does nothing else.
      const spotifyBack = sub === '/controls/spotify/callback' && req.method === 'GET' && auth.isLocal(req) &&
        spotify.hasPendingState(url.searchParams.get('state'));
      if (!key && !hook && !spotifyBack) {
        if (req.method !== 'GET' && !auth.sameOrigin(req)) return send(res, 403, { error: 'Cross-site request blocked.' });
        if (!auth.session(req)) return send(res, 401, { error: 'Sign in first.' });
      }
      const ctx = { client: key ? key.name : 'session', via: key ? 'key' : 'session', ip: auth.clientIp(req), local: auth.isLocal(req) };
      return await desk.handle(req, res, url, ctx);
    } catch (e) {
      if (!e.status) console.error('desk', url.pathname, e);
      if (res.headersSent) return res.destroy();
      return send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong on the laptop. Check the Tethernet console.' });
    }
  }

  if (url.pathname.startsWith('/api/')) {
    const key = `${req.method} ${url.pathname}`;
    const kind = routes[key] ? 'json' : rawRoutes[key] ? 'raw' : bearerRoutes[key] ? 'bearer' : signedRoutes[key] ? 'signed' : null;
    if (!kind) return send(res, 404, { error: 'Unknown endpoint' });
    try {
      if (kind === 'signed') {
        const ip = auth.clientIp(req);
        const slow = rateLimit('friends', ip, 30, 60_000);
        if (slow) return send(res, 429, { error: 'Too many requests from this hub. Slow down.' }, { 'Retry-After': String(slow) });
        return send(res, 200, await signedRoutes[key](req, await readRaw(req, 64 * 1024), ip));
      }
      if (kind === 'bearer') {
        // Workers and standby hubs authenticate with a token (checked in the route), not a browser session.
        const body = req.method === 'POST' ? await readJson(req, BODY_LIMIT.big) : {};
        return send(res, 200, await bearerRoutes[key](req, res, body, url));
      }
      if (req.method !== 'GET' && !auth.sameOrigin(req)) return send(res, 403, { error: 'Cross-site request blocked.' });
      if (!PUBLIC_ROUTES.has(key) && !auth.session(req)) return send(res, 401, { error: 'Sign in first.' });
      if (kind === 'raw') {
        const out = await rawRoutes[key](req, res, url);
        if (!res.headersSent) send(res, 200, out);
        return;
      }
      const body = req.method === 'POST' ? await readJson(req, BIG_BODY(key) ? BODY_LIMIT.big : BODY_LIMIT.default) : {};
      return send(res, 200, await routes[key](req, res, body, url));
    } catch (e) {
      if (!e.status) console.error(key, e);
      if (res.headersSent) return res.destroy();
      if (kind === 'raw') req.resume(); // let the client finish sending so it can read this error
      const extra = e.standby ? { standby: true, primary: e.primary } : {};
      return send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong on the laptop. Check the Tethernet console.', ...extra });
    }
  }

  if (url.pathname === '/icons.svg') {
    // Re-checked every time so newly added icons show up straight after an update.
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache' });
    return res.end(sprite);
  }
  if (url.pathname.startsWith('/vendor/')) {
    const rel = VENDOR[url.pathname.slice(8)];
    if (rel) return sendFile(res, path.join(NM, rel), 'max-age=86400');
    if (url.pathname.startsWith('/vendor/images/')) return sendFile(res, path.join(NM, 'leaflet/dist/images', path.basename(url.pathname)), 'max-age=86400');
    return send(res, 404, { error: 'Not found' });
  }
  if (url.pathname === '/worker/tether-worker.js') {
    // The worker script holds no secrets; devices fetch it with curl before they have a login.
    return sendFile(res, path.join(ROOT, 'worker', 'tether-worker.js'));
  }
  if (url.pathname.startsWith('/tiles/')) {
    if (!auth.session(req)) return send(res, 401, { error: 'Sign in first.' });
    if (await tiles.serve(res, url.pathname)) return;
    return send(res, 404, { error: 'Not found' });
  }
  if (url.pathname.startsWith('/app-icons/')) {
    if (!auth.session(req)) return send(res, 401, { error: 'Sign in first.' });
    return sendFile(res, path.join(apps.ICON_DIR, path.basename(url.pathname)), 'max-age=86400');
  }

  // Static app shell; unknown paths fall back to index.html for client-side routes.
  let decoded;
  try { decoded = decodeURIComponent(url.pathname); } catch { return send(res, 400, { error: 'Bad path' }); }
  const safe = path.normalize(decoded).replace(/^([/\\])+/, '');
  // The desk panel is its own app: /desk/… is the panel, /desk/editor/… its layout editor.
  const deskRoot = /^desk([/\\]|$)/.test(safe) ? path.join(PUBLIC_DIR, 'desk', /^desk[/\\]editor([/\\]|$)/.test(safe) ? '' : 'panel') : null;
  if (deskRoot) {
    // Relative links in the panel need the trailing slash.
    if (url.pathname === '/desk' || url.pathname === '/desk/editor') { res.writeHead(302, { Location: `${url.pathname}/${url.search}` }); return res.end(); }
    const rel = safe.replace(/^desk[/\\]?/, '');
    let file = path.join(deskRoot, rel);
    if (!file.startsWith(path.join(PUBLIC_DIR, 'desk') + path.sep)) return send(res, 404, { error: 'Not found' });
    if (!path.extname(file)) file = path.join(file, 'index.html');
    if (rel === 'html-frame.html') {
      res.setHeader('Content-Security-Policy', WIDGET_FRAME_CSP);
      res.removeHeader('X-Frame-Options'); // framed by the panel (same origin); frame-ancestors still limits it to that
    } else {
      // The editor shows the panel in a live preview, so desk pages may be framed by Tethernet's own pages (only).
      res.setHeader('Content-Security-Policy', CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    }
    return sendFile(res, file);
  }
  let file = path.join(PUBLIC_DIR, safe);
  if (!file.startsWith(PUBLIC_DIR + path.sep) || !path.extname(file)) file = path.join(PUBLIC_DIR, 'index.html');
  sendFile(res, file);
}

// ---------- sockets ----------

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
const gridWss = new WebSocketServer({ noServer: true, maxPayload: 16 << 20 });

function onUpgrade(req, socket, head) {
  socket.on('error', () => {});
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/ws/grid') {
    // A helper device's worker, lending memory to the grid model: authenticated by its worker token, not a session.
    let w = null;
    try { if (auth.allowedNetwork(req) && hostAllowed(req)) { hub.requireActive(); w = hub.authWorker(req); } } catch {}
    if (!w || !grid.accepts(w, url.searchParams.get('session'))) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }
    return gridWss.handleUpgrade(req, socket, head, (ws) => grid.addSpare(w, ws));
  }
  if (!auth.allowedNetwork(req) || !hostAllowed(req) || !auth.sameOrigin(req) || !auth.session(req)) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (url.pathname === '/ws/live') {
      ws.send(JSON.stringify({ type: 'init', live, latest, system: systemInfo() }));
      const onTick = (s) => ws.readyState === 1 && ws.send(JSON.stringify({ type: 'tick', data: s }));
      metrics.on('tick', onTick);
      ws.on('close', () => metrics.off('tick', onTick));
    } else if (url.pathname === '/ws/term') {
      term.attach(url.searchParams.get('id'), ws);
    } else if (url.pathname === '/ws/remote') {
      remote.attach(ws, url, auth.clientIp(req)).catch((e) => { console.error('remote desktop:', e); try { ws.close(); } catch { /* gone */ } });
    } else ws.close(4404, 'Unknown socket');
  });
}

// ---------- start ----------

const servers = [];
async function listen() {
  const hosts = new Set();
  for (const b of BIND) {
    if (b === 'tailscale') {
      // With Tailscale built into the app the tailnet address belongs to its own virtual network: it is not an address of
      // this PC, so it can't be bound (and needn't be: the app's Tailscale hands tailnet traffic to the loopback address).
      if (process.env.TETHER_TSNET_STATUS) continue;
      const self = await ts.selfDevice();
      const ip4 = self?.ips.find((ip) => ip.includes('.'));
      if (ip4) hosts.add(ip4); else console.warn('Tailscale IP not available; skipping direct tailnet bind.');
    } else hosts.add(b);
  }
  for (const host of hosts) {
    const server = http.createServer((req, res) => handle(req, res).catch((e) => { console.error(e); send(res, 500, { error: 'Server error' }); }));
    server.on('upgrade', onUpgrade);
    server.on('error', (e) => {
      // An extra address that isn't this PC's (a stale TETHER_BIND, say) must not take the whole hub down with it.
      if (e.code === 'EADDRNOTAVAIL' && !['127.0.0.1', 'localhost', '::1'].includes(host) && servers.length > 1) {
        console.warn(`Not listening on ${host}: it isn't an address of this computer.`);
        return;
      }
      console.error(e.code === 'EADDRINUSE'
        ? `Port ${PORT} on ${host} is already in use — is Tethernet already running? Set TETHER_PORT to use another port.`
        : `Couldn't listen on ${host}:${PORT}: ${e.message}`);
      shutdown(1);
    });
    server.listen(PORT, host, () => console.log(`Tethernet listening on http://${host}:${PORT}`));
    servers.push(server);
  }
}

process.on('uncaughtException', (e) => console.error('uncaught exception (kept running):', e));
process.on('unhandledRejection', (e) => console.error('unhandled rejection (kept running):', e));

startSampler();
await listen();
hub.startHub();
startLocalWorker();
desk.start();

// Started by the Tethernet app: stop when the app goes away (its end of our stdin closes), even if it crashed.
if (process.env.TETHER_EXIT_WITH_STDIN === '1') {
  process.stdin.on('end', () => process.exit(0)).on('close', () => process.exit(0)).resume();
}
apps.listApps().catch((e) => console.error('app list failed', e.message));

prune();
files.pruneTrash();
setInterval(() => { prune(); files.pruneTrash(); tiles.prune(); }, 6 * 3_600_000);

const refreshLocations = async () => {
  const self = await ts.selfDevice();
  await loc.refreshWindowsLocation(self?.id).catch(() => {});
  await loc.refreshIpLocations().catch(() => {});
};
setTimeout(refreshLocations, 5000);
setInterval(refreshLocations, 15 * 60_000);

if (!auth.hasPasscode()) console.log(`\nFirst run: open http://localhost:${PORT} on this laptop to set a passcode.\n`);

function shutdown(code = 0) { remote.closeAll(); stopSampler(); grid.shutdown(); desk.stop(); stopLocalWorker(); term.killAll(); process.exit(typeof code === 'number' ? code : 0); }
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
