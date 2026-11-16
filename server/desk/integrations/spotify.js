// Spotify for the queue / favorites widgets and playlist bindings, as PhoneBox's SpotifyControl.cs: PKCE sign-in from
// the desk settings, tokens kept in the hub's settings table (never sent to a panel), no browser sign-in during
// polling, a rate-limit pause, and playback only for URIs that are queued or configured.
import crypto from 'node:crypto';
import { getSetting, setSetting } from '../../db.js';
import { actions, controlsCfg, enabled, httpError, localOnly } from './util.js';

const KEY = 'desk.spotify';
const SCOPES = 'user-read-playback-state user-read-currently-playing user-modify-playback-state user-library-modify';
let pending = null;      // { state, verifier, clientId, redirectUri, expires }
let snapshotCache = null;
let readAt = 0;
let retryAt = 0;
let refreshing = null;

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const clientId = () => String(controlsCfg().spotifyClientId || '').trim();
const now = () => Date.now();
const fail = (msg) => Object.assign(new Error(msg), { spotify: true });

/** The address Spotify sends the browser back to: the hub's own port on the loopback address (Spotify's rule). */
export function redirectUri(req) {
  const port = req?.socket?.localPort || process.env.TETHER_PORT || 7777;
  const scheme = req?.socket?.encrypted ? 'https' : 'http';
  return `${scheme}://127.0.0.1:${port}/api/desk/controls/spotify/callback`;
}

export function begin(req) {
  const client = clientId();
  if (!client || client.length > 128) throw httpError(400, 'Save a Spotify Client ID in desktop settings first');
  const verifier = b64u(crypto.randomBytes(64));
  pending = { state: b64u(crypto.randomBytes(32)), verifier, clientId: client, redirectUri: redirectUri(req), expires: now() + 600_000 };
  const q = new URLSearchParams({
    client_id: client, response_type: 'code', redirect_uri: pending.redirectUri, state: pending.state,
    code_challenge_method: 'S256', code_challenge: b64u(crypto.createHash('sha256').update(verifier, 'ascii').digest()), scope: SCOPES,
  });
  return { url: `https://accounts.spotify.com/authorize?${q}`, redirectUri: pending.redirectUri };
}

export function hasPendingState(state) {
  if (!state || !pending || pending.expires <= now()) return false;
  const a = Buffer.from(String(state)), b = Buffer.from(pending.state);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function tokenRequest(fields, client, oldRefresh) {
  const res = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', body: new URLSearchParams(fields), signal: AbortSignal.timeout(8000), redirect: 'error' });
  if (!res.ok) throw fail('Spotify authorization failed; reconnect from desktop settings');
  const j = await res.json();
  if (!j.access_token) throw fail('Spotify returned no access token');
  const seconds = Math.max(30, Math.min(86400, +j.expires_in || 3600));
  return { clientId: client, access: j.access_token, refresh: j.refresh_token || oldRefresh || '', expires: now() + seconds * 1000 };
}

export async function complete(state, code) {
  if (!hasPendingState(state) || !code || code.length > 4096) return false;
  const p = pending; pending = null;
  if (p.clientId !== clientId()) return false;
  const token = await tokenRequest({ client_id: p.clientId, grant_type: 'authorization_code', code, redirect_uri: p.redirectUri, code_verifier: p.verifier }, p.clientId, '');
  setSetting(KEY, token);
  readAt = 0;
  return true;
}

export function disconnect() {
  pending = null;
  setSetting(KEY, { clientId: clientId(), access: '', refresh: '', expires: 0 });
  snapshotCache = null; readAt = 0;
}

/** True when a token (or a manual one from the config) is there to use. */
export function connected() {
  const t = getSetting(KEY, null);
  return !!((t && t.clientId === clientId() && (t.access || t.refresh)) || controlsCfg().spotifyToken);
}

async function access(force) {
  // one refresh at a time
  while (refreshing) await refreshing;
  const client = clientId();
  let t = getSetting(KEY, null);
  if (t && t.clientId !== client) t = null;
  if (!t && controlsCfg().spotifyToken) t = { clientId: client, access: controlsCfg().spotifyToken, refresh: controlsCfg().spotifyRefreshToken || '', expires: 0 };
  if (!t || (!t.access && !t.refresh)) return null;
  if (!force && (t.expires === 0 || t.expires - now() > 60_000)) return t.access;
  if (!t.refresh || !client) return null;
  refreshing = tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: client }, client, t.refresh)
    .then((n) => { setSetting(KEY, n); return n.access; })
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function api(method, path, body) {
  if (retryAt > now()) throw fail('Spotify is rate limited; try again later');
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await access(attempt > 0);
    if (!token) throw fail('Connect Spotify in desktop settings');
    const res = await fetch(`https://api.spotify.com/v1/${path}`, {
      method, signal: AbortSignal.timeout(8000), redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && attempt === 0) continue;
    if (res.status === 429) {
      retryAt = now() + Math.max(1000, Math.min(300_000, (+res.headers.get('retry-after') || 30) * 1000));
      throw fail('Spotify is rate limited; try again later');
    }
    if (!res.ok) throw fail(`Spotify returned HTTP ${res.status}; check account permissions and the active player`);
    if (res.status === 204) return null;
    const text = await res.text();
    return text.trim() ? JSON.parse(text) : null;
  }
  throw fail('Reconnect Spotify in desktop settings');
}

const track = (item) => (item ? { id: item.uri ?? null, name: item.name ?? null, artist: (item.artists || []).map((a) => a?.name || '').join(', ') } : null);

export async function snapshot() {
  if (snapshotCache && now() - readAt < 5000) return snapshotCache;
  try {
    const playing = await api('GET', 'me/player/currently-playing');
    const queue = await api('GET', 'me/player/queue');
    snapshotCache = { connected: true, current: track(playing?.item), playing: playing?.is_playing ?? null, queue: (queue?.queue || []).slice(0, 30).map(track) };
  } catch (e) {
    snapshotCache = { connected: false, error: e.spotify ? e.message : 'Spotify is unavailable' };
  }
  readAt = now();
  return snapshotCache;
}

export const playbackUri = (v) => /^spotify:(?:track|episode|playlist|album):[A-Za-z0-9]{22}$/.test(String(v || ''));
const deviceQuery = () => (controlsCfg().spotifyDevice ? `?device_id=${encodeURIComponent(controlsCfg().spotifyDevice)}` : '');

/** favorite | play-queued (id: a queued URI) | playlist (id: a configured playlist action). */
export async function act(action, id) {
  try {
    if (action === 'favorite') {
      const uri = (await snapshot()).current?.id;
      if (!uri || !playbackUri(uri)) return { ok: false, error: 'No Spotify item is playing' };
      await api('PUT', `me/library?uris=${encodeURIComponent(uri)}`);
    } else if (action === 'play-queued') {
      const s = await snapshot();
      if (!id || !playbackUri(id) || !(s.queue || []).some((t) => t?.id === id)) return { ok: false, error: 'That queue item is no longer available' };
      await api('PUT', `me/player/play${deviceQuery()}`, { uris: [id] });
    } else if (action === 'playlist') {
      const a = actions().find((x) => x.id === id && x.kind === 'playlist');
      if (!a) return { ok: false, error: 'Configure a Spotify playlist URI on the computer' };
      if (!enabled(a)) return { ok: false, error: 'Control is disabled' };
      if (!playbackUri(a.target)) return { ok: false, error: 'Configure a Spotify playlist URI on the computer' };
      const body = /^spotify:(track|episode):/.test(a.target) ? { uris: [a.target] } : { context_uri: a.target };
      await api('PUT', `me/player/play${deviceQuery()}`, body);
    } else return { ok: false, error: 'Unknown Spotify control' };
    readAt = 0;
    return { ok: true };
  } catch (e) { return { ok: false, error: e.spotify ? e.message : 'Spotify is unavailable' }; }
}

function sendText(res, status, text) {
  const b = Buffer.from(text);
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': b.length });
  res.end(b);
}

/** Routes; `onPlay` lets the Control Deck stop its radio when Spotify starts playing. */
export function routes(onPlay) {
  return [
    ['GET', /^\/controls\/spotify\/state$/, async () => snapshot()],
    ['POST', /^\/controls\/spotify\/action\/([a-z-]+)$/, async (req, res, m, url) => {
      const r = await act(m[1], url.searchParams.get('id'));
      if (r.ok && (m[1] === 'play-queued' || m[1] === 'playlist')) onPlay?.();
      return r;
    }],
    ['GET', /^\/controls\/spotify\/connect$/, async (req, res, m, url, ctx) => { localOnly(ctx); return begin(req); }],
    ['POST', /^\/controls\/spotify\/disconnect$/, async (req, res, m, url, ctx) => { localOnly(ctx); disconnect(); return { ok: true }; }],
    ['GET', /^\/controls\/spotify\/callback$/, async (req, res, m, url) => {
      const state = url.searchParams.get('state'), code = url.searchParams.get('code');
      try {
        if (state && code && await complete(state, code)) sendText(res, 200, 'Spotify connected. Return to the Tethernet desk settings; this tab can be closed.');
        else sendText(res, 400, 'Spotify sign-in expired or was refused. Start again from the desk settings.');
      } catch { sendText(res, 400, 'Spotify sign-in failed. Start again from the desk settings.'); }
    }],
  ];
}
