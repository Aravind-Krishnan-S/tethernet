// Remote desktop: one WebSocket per viewer (/ws/remote). The screen goes out as H.264 frames, input comes back as small
// JSON messages. Protocol: docs/REMOTE.md. Nothing here opens a port; the hub's own socket upgrade authenticates first.
import { Capture, cleanSettings, probeEncoders } from './capture.js';
import { getSetting, setSetting } from '../db.js';
import { audit } from '../security.js';

// Input injection is Windows-only and lives in another module; without it the screen is view-only.
const input = await import('./input.js').catch(() => null);

export const MAX_VIEWERS = 2;
const sessions = new Set();

export function settings() {
  const s = getSetting('remote', {}) || {};
  return { enabled: s.enabled !== false, control: s.control !== false }; // on by default, like the terminal
}
export function saveSettings(patch) {
  const cur = settings();
  const next = { enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled, control: typeof patch.control === 'boolean' ? patch.control : cur.control };
  setSetting('remote', next);
  if (!next.enabled) for (const s of [...sessions]) s.close('Remote desktop was turned off on the PC.');
  return next;
}

export async function info() {
  const encoders = await probeEncoders();
  return {
    ...settings(),
    viewers: sessions.size,
    ffmpeg: !!encoders,
    encoders: encoders || [],
    input: !!(input && input.available),
    monitors: input?.monitors ? await input.monitors().catch(() => []) : [],
    platform: process.platform,
  };
}

const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };

/** Called by the hub for an authenticated, same-origin /ws/remote upgrade. */
export async function attach(ws, url, ip = '') {
  const cfg = settings();
  if (!cfg.enabled) { send(ws, { type: 'error', message: 'Remote desktop is turned off in Tethernet settings on the PC.' }); return ws.close(); }
  if (process.platform !== 'win32') { send(ws, { type: 'error', message: 'Remote desktop is only available when the hub runs on Windows.' }); return ws.close(); }
  if (sessions.size >= MAX_VIEWERS) { send(ws, { type: 'error', message: 'Two devices are already watching this PC.' }); return ws.close(); }

  let wantControl = url.searchParams.get('control') !== '0' && cfg.control;
  let s = cleanSettings(Object.fromEntries(url.searchParams));
  const stats = { frames: 0, bytes: 0, dropped: 0, since: Date.now() };
  let cap = null, closed = false, needKey = false, lastRestart = 0, inputSession = null, monitors = [];
  const ses = { close };
  sessions.add(ses);
  audit('session', 'remote desktop started', wantControl ? 'with control' : 'view only', ip);

  const hello = (ready) => ({ type: 'hello', w: ready.w, h: ready.h, fps: s.fps, bitrate: s.bitrate, scale: s.scale, codec: ready.codec, encoder: ready.encoder, monitor: s.monitor, monitors, control: !!(wantControl && input?.available) });

  function close(message) {
    if (closed) return;
    closed = true;
    sessions.delete(ses);
    clearInterval(statTimer);
    cap?.stop();
    inputSession?.release();
    if (message) send(ws, { type: 'error', message });
    try { ws.close(); } catch { /* gone */ }
    audit('session', 'remote desktop stopped', null, ip);
  }

  function startCapture() {
    cap?.stop();
    needKey = true;
    const c = (cap = new Capture(s));
    c.on('ready', (r) => { if (c !== cap || closed) return; send(ws, hello(r)); needKey = false; });
    c.on('frame', (unit, isKey) => {
      if (c !== cap || closed || ws.readyState !== 1) return;
      // Never queue old pictures: when the connection can't keep up, drop frames until the next key frame.
      const behind = ws.bufferedAmount > Math.max(200_000, (s.bitrate * 1000) / 8 / 4);
      if (behind && !isKey) { needKey = true; stats.dropped++; return; }
      if (needKey && !isKey) { stats.dropped++; return; }
      needKey = false;
      const head = Buffer.alloc(5);
      head[0] = isKey ? 1 : 2;
      head.writeUInt32LE(Date.now() >>> 0, 1);
      ws.send(Buffer.concat([head, unit]), { binary: true, compress: false });
      stats.frames++; stats.bytes += unit.length;
    });
    c.on('error', (e) => { if (c === cap) close(e.message); });
    c.on('end', () => { if (c === cap && !closed) close('The screen capture stopped (the PC may have locked or gone to sleep).'); });
    c.start();
  }

  const statTimer = setInterval(() => {
    const dt = (Date.now() - stats.since) / 1000 || 1;
    send(ws, { type: 'stats', fps: Math.round(stats.frames / dt), kbps: Math.round((stats.bytes * 8) / 1000 / dt), dropped: stats.dropped, encoder: cap?.encoder || null });
    stats.frames = stats.bytes = stats.dropped = 0; stats.since = Date.now();
  }, 1000);

  if (input?.available) {
    monitors = (await input.monitors().catch(() => [])).map((m) => ({ index: m.index, name: m.name, w: m.w, h: m.h, primary: !!m.primary }));
    if (closed) return;
    inputSession = input.createSession({ monitor: s.monitor, control: wantControl });
  }

  ws.on('message', (data, isBinary) => {
    if (isBinary || data.length > 2048) return;
    let m; try { m = JSON.parse(data.toString()); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    switch (m.t) {
      case 'ping': return send(ws, { type: 'pong', n: m.n, c: m.c });
      case 'cfg': {
        if (m.control !== undefined) { wantControl = (m.control === 1 || m.control === true) && settings().control; inputSession?.setControl(wantControl); send(ws, { type: 'control', on: !!(wantControl && input?.available) }); }
        const next = cleanSettings(m, s);
        const changed = JSON.stringify(next) !== JSON.stringify(s);
        s = next;
        inputSession?.setMonitor(s.monitor);
        if (changed) startCapture();
        return;
      }
      case 'key': {
        if (Date.now() - lastRestart > 1500) { lastRestart = Date.now(); startCapture(); } // a key frame arrives at most a second later anyway
        return;
      }
      default:
        if (!wantControl) return;
        // trackpad moves are in picture pixels; the screen may be bigger than a scaled-down picture
        if (m.t === 'rel' && s.scale < 100) { m.dx = Number(m.dx) * (100 / s.scale); m.dy = Number(m.dy) * (100 / s.scale); }
        inputSession?.handle(m);
    }
  });
  ws.on('close', () => close());
  ws.on('error', () => close());
  startCapture();
}

/** Close every viewer (hub shutdown). */
export function closeAll() { for (const s of [...sessions]) s.close(); }
