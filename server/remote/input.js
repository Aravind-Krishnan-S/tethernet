// Remote desktop input (docs/REMOTE.md): validates the viewer's pointer / keyboard messages and injects them on Windows
// through the desk helper (SendInput in server/desk/native/helper.cs, class RemoteInput). Never injects unless control is on.
//
// Monitor index: `monitors()[i]` is the i-th monitor of EnumDisplayMonitors (physical pixels, per-monitor DPI aware).
// ffmpeg's ddagrab `output_idx` follows the DXGI output order, which matches this on ordinary setups but is not
// guaranteed; the lead should match monitors by x/y/w/h when it can, not by index alone.
import * as native from '../desk/native/index.js';

const IS_WIN = process.platform === 'win32';
const COALESCE_MS = 8;
const MAX_TEXT = 200;
const MAX_KEYS_IN_MSG = 8;      // a legitimate message has at most 5 fields
const MONITOR_TTL_MS = 5000;

/** True on Windows when the desk helper is usable. Live binding (refreshed by monitors() and failed calls). */
export let available = IS_WIN && native.available;

let nativeCall = native.call;
let mockActive = false;
let monCache = null;   // { at, ttl, list }

/** Tests only: replace the native call (`async (method, args, timeoutMs) => result`); null restores the real one. */
export function setNativeForTest(fake) {
  mockActive = typeof fake === 'function';
  nativeCall = mockActive ? fake : native.call;
  available = mockActive ? true : IS_WIN && native.available;
  monCache = null;
}

// KeyboardEvent.code -> hardware scan code (set 1) and whether it carries the E0 prefix. { vk } is for Pause, which has none.
const K = {};
function addAll(table, ext) {
  for (const s of table.split(',')) {
    const [code, hex] = s.split(':');
    K[code] = { scan: parseInt(hex, 16), ext };
  }
}
addAll('Escape:01,Digit1:02,Digit2:03,Digit3:04,Digit4:05,Digit5:06,Digit6:07,Digit7:08,Digit8:09,Digit9:0A,Digit0:0B,Minus:0C,Equal:0D,Backspace:0E,Tab:0F,'
  + 'KeyQ:10,KeyW:11,KeyE:12,KeyR:13,KeyT:14,KeyY:15,KeyU:16,KeyI:17,KeyO:18,KeyP:19,BracketLeft:1A,BracketRight:1B,Enter:1C,ControlLeft:1D,'
  + 'KeyA:1E,KeyS:1F,KeyD:20,KeyF:21,KeyG:22,KeyH:23,KeyJ:24,KeyK:25,KeyL:26,Semicolon:27,Quote:28,Backquote:29,ShiftLeft:2A,Backslash:2B,'
  + 'KeyZ:2C,KeyX:2D,KeyC:2E,KeyV:2F,KeyB:30,KeyN:31,KeyM:32,Comma:33,Period:34,Slash:35,ShiftRight:36,NumpadMultiply:37,AltLeft:38,Space:39,CapsLock:3A,'
  + 'F1:3B,F2:3C,F3:3D,F4:3E,F5:3F,F6:40,F7:41,F8:42,F9:43,F10:44,ScrollLock:46,'
  + 'Numpad7:47,Numpad8:48,Numpad9:49,NumpadSubtract:4A,Numpad4:4B,Numpad5:4C,Numpad6:4D,NumpadAdd:4E,Numpad1:4F,Numpad2:50,Numpad3:51,Numpad0:52,NumpadDecimal:53,'
  + 'IntlBackslash:56,F11:57,F12:58,IntlRo:73,IntlYen:7D,NumpadComma:7E,'
  + 'F13:64,F14:65,F15:66,F16:67,F17:68,F18:69,F19:6A,F20:6B,F21:6C,F22:6D,F23:6E,F24:76', false);
// extended (E0-prefixed) keys
addAll('NumpadEnter:1C,ControlRight:1D,NumpadDivide:35,PrintScreen:37,AltRight:38,NumLock:45,Home:47,ArrowUp:48,PageUp:49,ArrowLeft:4B,ArrowRight:4D,End:4F,'
  + 'ArrowDown:50,PageDown:51,Insert:52,Delete:53,MetaLeft:5B,OSLeft:5B,MetaRight:5C,OSRight:5C,ContextMenu:5D,'
  + 'AudioVolumeMute:20,MediaPlayPause:22,MediaStop:24,AudioVolumeDown:2E,AudioVolumeUp:30,MediaTrackNext:19,MediaTrackPrevious:10', true);
K.Pause = { scan: 0, ext: false, vk: 0x13 };

export const KEY_MAP = Object.freeze(K);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const known = (c) => Object.prototype.hasOwnProperty.call(K, c);

function fire(method, args) {
  try {
    const p = nativeCall(method, args, 2000);
    if (p && typeof p.catch === 'function') p.catch(() => { if (!mockActive) available = IS_WIN && native.available; });
  } catch { /* never throws into the socket handler */ }
}

/** Monitors of this computer: [{ index, name, x, y, w, h, primary }] (the array also has `.virtual = {x,y,w,h}`); [] without the helper. */
export async function monitors() {
  const now = Date.now();
  if (monCache && now - monCache.at < monCache.ttl) return monCache.list;
  let list = [];
  let ttl = 1000;
  try {
    const r = await nativeCall('input.monitors', {}, 8000);
    const raw = Array.isArray(r) ? r : (r && Array.isArray(r.monitors) ? r.monitors : []);
    list = raw.filter((m) => m && isNum(m.w) && isNum(m.h)).map((m, i) => ({
      index: isNum(m.index) ? m.index : i, name: String(m.name ?? ''), x: m.x | 0, y: m.y | 0, w: m.w | 0, h: m.h | 0, primary: !!m.primary,
    }));
    const v = r && r.virtual;
    list.virtual = v && isNum(v.w) ? { x: v.x | 0, y: v.y | 0, w: v.w | 0, h: v.h | 0 } : null;
    if (list.length) ttl = MONITOR_TTL_MS;
  } catch { list = []; list.virtual = null; }
  if (!mockActive) available = IS_WIN && native.available;
  monCache = { at: Date.now(), ttl, list };
  return list;
}

/** One viewer's input state. handle(msg) never throws and returns nothing. */
export function createSession({ monitor = 0, control = false } = {}) {
  let mon = Number.isInteger(monitor) && monitor >= 0 && monitor < 64 ? monitor : 0;
  let ctl = !!control;
  let done = false;
  let pendMove = null;           // newest { x, y }
  let pendRel = null;            // summed { dx, dy }: relative deltas must not be dropped
  let lastSend = 0;
  let timer = null;
  let accX = 0; let accY = 0;    // wheel remainders (WHEEL_DELTA units)
  const heldKeys = new Set();    // codes
  const heldButtons = new Set();

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (done || !ctl) { pendMove = null; pendRel = null; return; }
    lastSend = Date.now();
    if (pendRel) { const r = pendRel; pendRel = null; if (r.dx || r.dy) fire('input.rel', r); }
    if (pendMove) { const p = pendMove; pendMove = null; fire('input.move', { m: mon, x: p.x, y: p.y }); }
  }
  function schedule() {
    if (timer) return;
    const wait = COALESCE_MS - (Date.now() - lastSend);
    if (wait <= 0) flush();
    else { timer = setTimeout(flush, wait); timer.unref?.(); }
  }

  function releaseHeld() {
    if (timer) { clearTimeout(timer); timer = null; }
    pendMove = null; pendRel = null; accX = 0; accY = 0;
    fire('input.releaseAll', {});
    // belt and braces: a restarted helper forgot what it pressed, but Windows did not
    for (const c of heldKeys) { const k = K[c]; fire('input.key', { scan: k.scan, ext: k.ext, vk: k.vk || 0, down: false }); }
    for (const b of heldButtons) fire('input.button', { b, down: false });
    heldKeys.clear(); heldButtons.clear();
  }

  function handle(msg) {
    try {
      if (done || !ctl || !msg || typeof msg !== 'object' || Array.isArray(msg)) return;
      const t = msg.t;
      if (typeof t !== 'string') return;
      let n = 0;
      for (const _ in msg) { if (++n > MAX_KEYS_IN_MSG) return; }
      switch (t) {
        case 'mm':
          if (!isNum(msg.x) || !isNum(msg.y)) return;
          pendMove = { x: clamp(msg.x, 0, 1), y: clamp(msg.y, 0, 1) };
          schedule();
          return;
        case 'rel':
          if (!isNum(msg.dx) || !isNum(msg.dy)) return;
          pendRel = pendRel || { dx: 0, dy: 0 };
          pendRel.dx += Math.round(clamp(msg.dx, -2000, 2000));
          pendRel.dy += Math.round(clamp(msg.dy, -2000, 2000));
          schedule();
          return;
        case 'md': case 'mu': {
          const b = msg.b;
          if (!Number.isInteger(b) || b < 0 || b > 2) return;
          // the pointer must be where the viewer says before the button changes, and in order
          if (isNum(msg.x) && isNum(msg.y)) pendMove = { x: clamp(msg.x, 0, 1), y: clamp(msg.y, 0, 1) };
          flush();
          const down = t === 'md';
          if (down) heldButtons.add(b); else heldButtons.delete(b);
          fire('input.button', { b, down });
          return;
        }
        case 'wh': {
          const dx = isNum(msg.dx) ? clamp(msg.dx, -5000, 5000) : 0;
          const dy = isNum(msg.dy) ? clamp(msg.dy, -5000, 5000) : 0;
          if (!dx && !dy) return;
          // ~100 browser pixels per notch = 120 wheel units; positive dy (scroll down) is a negative wheel value
          accY += -dy * 1.2; accX += dx * 1.2;
          const oy = Math.trunc(Math.round(accY * 1e6) / 1e6); const ox = Math.trunc(Math.round(accX * 1e6) / 1e6);
          accY -= oy; accX -= ox;
          if (oy || ox) { flush(); fire('input.wheel', { dy: oy, dx: ox }); }
          return;
        }
        case 'kd': case 'ku': {
          const c = msg.c;
          if (typeof c !== 'string' || c.length > 32 || !known(c)) return;
          const k = K[c];
          const down = t === 'kd';
          if (down) heldKeys.add(c); else heldKeys.delete(c);
          fire('input.key', { scan: k.scan, ext: k.ext, vk: k.vk || 0, down });
          return;
        }
        case 'tx': {
          const s = msg.s;
          if (typeof s !== 'string' || !s || s.length > MAX_TEXT) return;
          fire('input.text', { s });
          return;
        }
        case 'rk':
          releaseHeld();
          return;
        default:
      }
    } catch { /* ignore */ }
  }

  return {
    handle,
    setMonitor(i) { if (Number.isInteger(i) && i >= 0 && i < 64) mon = i; },
    setControl(on) { const was = ctl; ctl = !!on; if (was && !ctl) releaseHeld(); },
    release() { if (done) return; done = true; releaseHeld(); },
  };
}
