// OBS Studio through obs-websocket 5 (built into OBS 28+), as PhoneBox's ObsMonitor.cs and ObsMonitor.Controls.cs:
// one connection while OBS is enabled in the desk settings and a panel is asking, status every two seconds, the
// Control Deck's mixer / scenes / sources / transitions / replay / virtual camera, and the old OBS widget's buttons.
// Controls run only if some OBS widget has "Allow control" on. The password never leaves the hub.
import crypto from 'node:crypto';
import { config, controlAllowed, httpError, jsonBody, localOnly } from './util.js';

const DEFAULT_URL = 'ws://127.0.0.1:4455';
const IDLE_MS = 60_000;     // drop the connection when no panel has asked for a minute

const empty = () => ({ connected: false, error: null, streaming: false, streamMs: 0, recording: false, recordPaused: false, recordMs: 0, scene: null, scenes: [], micMuted: null, micName: null });
let snap = empty();
let conn = null;            // { ws, pending: Map, url, password, closed }
let loop = null;
let lastAsked = 0;
let deck = null, deckAt = 0, deckRefresh = null;

const obsCfg = () => config().obs || {};
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('base64');
/** base64(sha256(base64(sha256(password + salt)) + challenge)), as obs-websocket 5 specifies. */
export const authAnswer = (password, salt, challenge) => sha(sha(password + salt) + challenge);

function validUrl(u) {
  try { const x = new URL(u || DEFAULT_URL); return x.protocol === 'ws:' || x.protocol === 'wss:' ? x.href : null; } catch { return null; }
}

/** Opens a socket, says Identify (with the challenge answer) and resolves once OBS answers Identified. */
function open(url, password, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    if (typeof WebSocket !== 'function') { reject(new Error('This Node.js has no WebSocket client (Node 22+ needed)')); return; }
    let ws;
    try { ws = new WebSocket(url, 'obswebsocket.json'); } catch (e) { reject(new Error('Check the OBS address')); return; }
    const c = { ws, pending: new Map(), closed: false, version: null };
    let identified = false;
    const timer = setTimeout(() => { fail(new Error('No answer: is OBS running with its WebSocket server on?')); }, timeoutMs);
    const fail = (e) => { clearTimeout(timer); try { ws.close(); } catch { /* ignore */ } if (!identified) reject(e); };
    ws.onerror = () => fail(new Error('OBS is not running or its WebSocket server is off'));
    ws.onclose = () => {
      c.closed = true;
      for (const p of c.pending.values()) { clearTimeout(p.timer); p.reject(new Error('OBS closed the connection')); }
      c.pending.clear();
      if (!identified) fail(new Error('OBS closed the connection'));
    };
    ws.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch { return; }
      if (msg.op === 0) {
        c.version = msg.d?.obsWebSocketVersion || null;
        const identify = { rpcVersion: 1, eventSubscriptions: 0 };
        const auth = msg.d?.authentication;
        if (auth) {
          if (!password) { fail(new Error('OBS asks for a password')); return; }
          identify.authentication = authAnswer(password, auth.salt, auth.challenge);
        }
        ws.send(JSON.stringify({ op: 1, d: identify }));
      } else if (msg.op === 2) {
        identified = true; clearTimeout(timer); resolve(c);
      } else if (msg.op === 7) {
        const d = msg.d || {};
        const p = c.pending.get(d.requestId);
        if (!p) return;
        c.pending.delete(d.requestId); clearTimeout(p.timer);
        if (d.requestStatus?.result) p.resolve(d.responseData || {}); else p.reject(new Error(d.requestStatus?.comment || 'OBS refused the request'));
      }
    };
    // OBS closes with 4009 on a wrong password before Identified
    ws.addEventListener?.('close', (ev) => { if (!identified && ev.code === 4009) fail(new Error('OBS rejected the password')); });
  });
}

function request(c, type, data) {
  return new Promise((resolve, reject) => {
    if (!c || c.closed) { reject(new Error('OBS is not connected')); return; }
    const id = crypto.randomUUID();
    const timer = setTimeout(() => { c.pending.delete(id); reject(new Error('OBS did not answer')); }, 5000);
    c.pending.set(id, { resolve, reject, timer });
    const d = { requestType: type, requestId: id };
    if (data) d.requestData = data;
    try { c.ws.send(JSON.stringify({ op: 6, d })); } catch (e) { c.pending.delete(id); clearTimeout(timer); reject(e); }
  });
}

async function poll() {
  const c = conn;
  const stream = await request(c, 'GetStreamStatus');
  const record = await request(c, 'GetRecordStatus');
  const scenes = await request(c, 'GetSceneList');
  if (c.mic === undefined) c.mic = (await request(c, 'GetSpecialInputs').catch(() => ({})))?.mic1 || null;
  const muted = c.mic ? (await request(c, 'GetInputMute', { inputName: c.mic }).catch(() => null))?.inputMuted ?? null : null;
  snap = {
    connected: true, error: null,
    streaming: !!stream.outputActive, streamMs: stream.outputDuration || 0,
    recording: !!record.outputActive, recordPaused: !!record.outputPaused, recordMs: record.outputDuration || 0,
    scene: scenes.currentProgramSceneName ?? null,
    // OBS lists scenes bottom-up
    scenes: (scenes.scenes || []).map((s) => s?.sceneName).filter(Boolean).reverse(),
    micMuted: muted, micName: c.mic,
  };
}

/** Keeps one connection while OBS is enabled and somebody asked recently (ObsMonitor.ExecuteAsync). */
function ensure() {
  lastAsked = Date.now();
  if (loop) return;
  loop = (async () => {
    while (Date.now() - lastAsked < IDLE_MS) {
      const o = obsCfg();
      if (!o.enabled) { snap = { ...snap, connected: false, error: null }; break; }
      const url = validUrl(o.url);
      if (!url) { snap = { ...empty(), error: 'Check the OBS address (ws://host:port)' }; break; }
      try {
        if (!conn || conn.closed || conn.url !== url || conn.password !== (o.password || '')) {
          try { conn?.ws.close(); } catch { /* ignore */ }
          conn = await open(url, o.password || '');
          conn.url = url; conn.password = o.password || '';
          deck = null;
        }
        await poll();
        await new Promise((r) => setTimeout(r, 2000).unref());
      } catch (e) {
        snap = { ...snap, connected: false, error: e.message || 'OBS is not running or its WebSocket server is off' };
        try { conn?.ws.close(); } catch { /* ignore */ }
        conn = null;
        await new Promise((r) => setTimeout(r, 5000).unref());
      }
    }
    try { conn?.ws.close(); } catch { /* ignore */ }
    conn = null; snap = { ...snap, connected: false };
  })().finally(() => { loop = null; });
}

/** Waits briefly for the first status after (re)connecting, so a first request does not just say "not connected". */
async function warm(ms = 1500) {
  ensure();
  const end = Date.now() + ms;
  while (!snap.connected && !snap.error && obsCfg().enabled && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
}

const deckAllowed = () => controlAllowed((t) => t === 'obs' || t.startsWith('obs-'));

async function buildDeck() {
  const c = conn;
  const optional = (type, data) => request(c, type, data).catch(() => null);
  const inputs = [];
  for (const input of ((await optional('GetInputList'))?.inputs || []).slice(0, 64)) {
    const name = input?.inputName; if (!name) continue;
    const volume = await optional('GetInputVolume', { inputName: name });
    const mute = await optional('GetInputMute', { inputName: name });
    inputs.push({ id: name, name, volume: volume?.inputVolumeMul != null ? Math.round(volume.inputVolumeMul * 100) : null, muted: mute?.inputMuted ?? null });
  }
  const scene = snap.scene;
  const items = scene ? (await optional('GetSceneItemList', { sceneName: scene }))?.sceneItems || [] : [];
  const transitions = await optional('GetSceneTransitionList');
  const transition = await optional('GetCurrentSceneTransition');
  const replay = await optional('GetReplayBufferStatus');
  const camera = await optional('GetVirtualCamStatus');
  deck = {
    connected: true, scene, scenes: snap.scenes, inputs,
    sources: items.map((i) => ({ id: i?.sceneItemId ?? null, name: i?.sourceName ?? null, enabled: i?.sceneItemEnabled ?? null })),
    streaming: snap.streaming, recording: snap.recording, recordPaused: snap.recordPaused, streamMs: snap.streamMs, recordMs: snap.recordMs,
    transitions: transitions?.transitions || [], transition: transition?.transitionName ?? null, duration: transition?.transitionDuration ?? null,
    replayAvailable: replay != null, replayActive: replay?.outputActive ?? null,
    cameraAvailable: camera != null, cameraActive: camera?.outputActive ?? null,
  };
  deckAt = Date.now();
  return deck;
}

/** GET /controls/obs: the Control Deck's OBS state (ObsMonitor.DeckSnapshot). */
export async function deckSnapshot() {
  if (!obsCfg().enabled) return { connected: false, error: 'Configure the OBS connection in desktop settings' };
  await warm();
  if (!snap.connected) return { connected: false, error: snap.error || 'Configure the OBS connection in desktop settings' };
  if (deck && Date.now() - deckAt < 1500) return deck;
  deckRefresh ??= buildDeck().finally(() => { deckRefresh = null; });
  // Discovery can involve many inputs; keep the panel responsive while one shared refresh completes.
  const done = await Promise.race([deckRefresh.then(() => true, () => true), new Promise((r) => setTimeout(() => r(false), 1000))]);
  if (done && deck) return deck;
  return deck || { connected: false, loading: true, error: 'Discovering OBS controls; waiting for OBS' };
}

/** POST /controls/obs/{action} (ObsMonitor.DeckAct). */
export async function deckAct(action, id, value, enabled) {
  if (!deckAllowed()) return { ok: false, error: "Enable OBS control in the widget's desktop settings" };
  await warm();
  if (!snap.connected) return { ok: false, error: 'OBS is not connected' };
  try {
    const state = await deckSnapshot();
    const inputs = state.inputs || [];
    const c = conn;
    switch (true) {
      case action === 'volume' && value >= 0 && value <= 100 && inputs.some((i) => i.id === id && i.volume != null):
        await request(c, 'SetInputVolume', { inputName: id, inputVolumeMul: value / 100 }); break;
      case action === 'mute' && enabled != null && inputs.some((i) => i.id === id && i.muted != null):
        await request(c, 'SetInputMute', { inputName: id, inputMuted: enabled }); break;
      case action === 'source' && enabled != null && /^\d+$/.test(id || '') && (state.sources || []).some((s) => s.id === +id):
        await request(c, 'SetSceneItemEnabled', { sceneName: state.scene, sceneItemId: +id, sceneItemEnabled: enabled }); break;
      case action === 'scene' && id != null && snap.scenes.includes(id):
        await request(c, 'SetCurrentProgramScene', { sceneName: id }); break;
      case action === 'transition' && (state.transitions || []).some((t) => t?.transitionName === id):
        await request(c, 'SetCurrentSceneTransition', { transitionName: id }); break;
      case action === 'duration' && value >= 50 && value <= 10000:
        await request(c, 'SetCurrentSceneTransitionDuration', { transitionDuration: value }); break;
      case action === 'record': await request(c, 'ToggleRecord'); break;
      case action === 'pause': await request(c, 'ToggleRecordPause'); break;
      case action === 'stream': await request(c, 'ToggleStream'); break;
      case action === 'replay' && state.replayAvailable === true: await request(c, 'ToggleReplayBuffer'); break;
      case action === 'save-replay' && state.replayActive === true: await request(c, 'SaveReplayBuffer'); break;
      case action === 'camera' && state.cameraAvailable === true: await request(c, 'ToggleVirtualCam'); break;
      default: return { ok: false, error: 'This OBS control is unavailable' };
    }
    deckAt = 0;
    return { ok: true };
  } catch { return { ok: false, error: 'OBS refused this control; check its settings' }; }
}

/** GET /obs: the OBS widget (enabled, status, whether a widget allows control). */
export async function widgetState() {
  if (obsCfg().enabled) await warm(1000);
  return { enabled: !!obsCfg().enabled, snapshot: snap, control: controlAllowed((t) => t === 'obs') };
}

/** POST /obs/{action}?scene=: the OBS widget's buttons; an error message, or null on success. */
export async function widgetAct(action, scene) {
  if (!deckAllowed()) return "controlling OBS is turned off in the widget's settings";
  await warm();
  if (!snap.connected) return snap.error || 'OBS is not connected';
  try {
    if (action === 'record') await request(conn, 'ToggleRecord');
    else if (action === 'pause') await request(conn, 'ToggleRecordPause');
    else if (action === 'stream') await request(conn, 'ToggleStream');
    else if (action === 'mic' && snap.micName) await request(conn, 'ToggleInputMute', { inputName: snap.micName });
    else if (action === 'scene' && scene && snap.scenes.includes(scene)) await request(conn, 'SetCurrentProgramScene', { sceneName: scene });
    else return 'unknown action';
    deckAt = 0;
    return null;
  } catch (e) { return e.message; }
}

/** Settings › Test: connects once with the given (possibly unsaved) address and password. */
export async function test(url, password) {
  const u = validUrl(url);
  if (!u) return 'Check the OBS address (ws://host:port)';
  try {
    const c = await open(u, password || '');
    try { c.ws.close(); } catch { /* ignore */ }
    return `Connected (obs-websocket ${c.version || '5'})`;
  } catch (e) { return /password/i.test(e.message) ? e.message.replace('OBS asks for a password', 'OBS asks for a password') : e.message; }
}

/** True while OBS streams or records (for "on air" style consumers). */
export const live = () => snap.connected && (snap.streaming || (snap.recording && !snap.recordPaused));

export const routes = [
  ['GET', /^\/controls\/obs$/, async () => deckSnapshot()],
  ['POST', /^\/controls\/obs\/([a-z-]+)$/, async (req, res, m, url) => {
    const q = url.searchParams;
    const value = q.has('value') ? parseInt(q.get('value'), 10) : null;
    const en = q.has('enabled') ? q.get('enabled') === 'true' : null;
    return deckAct(m[1], q.get('id'), Number.isFinite(value) ? value : null, en);
  }],
  ['GET', /^\/obs$/, async () => widgetState()],
  ['POST', /^\/obs\/([a-z-]+)$/, async (req, res, m, url) => {
    const error = await widgetAct(m[1], url.searchParams.get('scene'));
    if (error) throw httpError(400, error);
    return { ok: true };
  }],
  ['POST', /^\/obs-test$/, async (req, res, m, url, ctx, body) => {
    localOnly(ctx);
    const b = await jsonBody(req, body);
    return { result: await test(b.url, b.password) };
  }],
];

export function stop() { lastAsked = 0; try { conn?.ws.close(); } catch { /* ignore */ } conn = null; }
