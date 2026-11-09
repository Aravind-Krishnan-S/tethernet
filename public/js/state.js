// The live metrics socket, shared by every view. Reconnects on its own (phones drop sockets in the background).
import { socketUrl } from './lib.js';

const listeners = new Map();

export const live = {
  system: null,
  latest: null,
  points: [], // [t, cpu, memUsed, rx, tx, dread, dwrite, [gpuUtil...]]
  connected: false,
  ws: null,
  retry: 0,
  stopped: true,

  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    if (event === 'status') fn(this.connected);
    if (event === 'system' && this.system) fn(this.system);
    return () => listeners.get(event).delete(fn);
  },
  emit(event, data) { for (const fn of listeners.get(event) || []) fn(data); },

  start() {
    this.stopped = false;
    this.connect();
  },
  stop() {
    this.stopped = true;
    this.ws?.close();
  },
  connect() {
    if (this.stopped) return;
    const ws = new WebSocket(socketUrl('/ws/live'));
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.connected = true; this.emit('status', true); };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'init') {
        this.system = msg.system;
        this.points = msg.live || [];
        this.latest = msg.latest;
        this.emit('system', msg.system);
        this.emit('reset', this);
      } else if (msg.type === 'tick') {
        const s = msg.data;
        this.latest = s;
        this.points.push([s.t, s.cpu, s.mem.used, s.net.rx, s.net.tx, s.disk.read, s.disk.write, (s.gpus || []).map((g) => g.util)]);
        if (this.points.length > 300) this.points.shift();
        this.emit('tick', s);
      }
    };
    ws.onclose = async () => {
      if (this.ws !== ws) return;
      this.connected = false;
      this.emit('status', false);
      if (this.stopped) return;
      // A socket refused for an expired sign-in looks like any other drop; ask, and go back to sign-in if so.
      if (this.retry >= 2) {
        try {
          const st = await fetch('/api/auth/state').then((r) => r.json());
          if (!st.authed) { window.dispatchEvent(new Event('tether:signedout')); return; }
        } catch {}
      }
      const wait = Math.min(10_000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), wait);
    };
  },
};

// Coming back to the tab: reconnect right away instead of waiting out the backoff.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !live.stopped && !live.connected) {
    live.retry = 0;
    live.ws?.close();
    live.connect();
  }
});
