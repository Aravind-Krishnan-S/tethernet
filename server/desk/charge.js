// Charge guard (ChargeGuard.cs): keeps a docked phone's battery between two levels by switching its power supply,
// a Home Assistant switch or two saved shortcuts. Nothing is switched unless the user turned the guard on.
import * as config from './config.js';
import * as shortcuts from './shortcuts.js';

const RETRY_MS = 10 * 60_000;
const SILENT_MS = 10 * 60_000;
let report = null;
let last = null, lastAt = 0, error = null;
let timer = null;

export function setReport(level, plugged, temp, source, usb) {
  const s = (v) => (typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : null);
  report = { level: Math.min(100, Math.max(0, level)), plugged, temp, at: Date.now(), source: s(source), usb: s(usb) };
}

export const status = () => ({ phone: report, power: last, switchedAt: lastAt || null, error });

/** "on", "off" or null for a reading (ChargeGuard.Decide). */
export function decide(c, r, t, lastState, lastTime) {
  if (!r || t - r.at > SILENT_MS) return lastState === 'off' ? 'on' : null; // lost the phone: never leave it unpowered
  const retry = t - lastTime > RETRY_MS;
  if (r.level >= c.max && r.plugged && (lastState !== 'off' || retry)) return 'off';
  if (r.level <= c.min && !r.plugged && (lastState !== 'on' || retry)) return 'on';
  return null;
}

async function haSwitch(entity, on) {
  const ha = config.get().homeAssistant;
  if (!ha.url || !ha.token) return 'Home Assistant is not set up';
  try {
    const r = await fetch(`${ha.url}/api/services/switch/turn_${on ? 'on' : 'off'}`, {
      method: 'POST', headers: { Authorization: `Bearer ${ha.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entity_id: entity }), signal: AbortSignal.timeout(10_000),
    });
    return r.ok ? null : `Home Assistant answered ${r.status}`;
  } catch (e) { return 'Home Assistant: ' + e.message; }
}

export async function switchPower(c, action) {
  let err;
  if (c.method === 'shortcuts') {
    const id = action === 'on' ? c.onShortcut : c.offShortcut;
    err = id ? await shortcuts.runById(config.get(), id) : `no shortcut set for power ${action}`;
  } else err = c.entity ? await haSwitch(c.entity, action === 'on') : 'no Home Assistant switch set';
  // a failed "on" keeps the old state so the next pass asks again
  if (!err || action === 'off') last = action;
  lastAt = Date.now();
  error = err;
  return err;
}

async function check() {
  const c = config.get().charge;
  if (!c.enabled) { if (last === 'off') await switchPower(c, 'on'); return; } // turning the guard off restores the power
  const a = decide(c, report, Date.now(), last, lastAt);
  if (a) await switchPower(c, a);
}

export function start() {
  if (timer) return;
  timer = setInterval(() => check().catch((e) => console.error('desk charge guard:', e.message)), 30_000);
  timer.unref();
}
export function stop() { clearInterval(timer); timer = null; }
