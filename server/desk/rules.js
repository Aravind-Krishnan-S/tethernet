// Automation rules (RuleEngine.cs): checked once a second; when a condition starts to hold the rule switches the
// panel to a page, shows a notification, pushes a value or runs a saved shortcut. "While active" rules undo their
// effect when the condition ends. Conditions that need data another desk module owns (Claude sessions, quotas,
// GitHub, device batteries, idle time) are plugged in with registerCondition().
import * as config from './config.js';
import * as push from './push.js';
import * as shortcuts from './shortcuts.js';
import * as calendar from './calendar.js';
import * as ping from './ping.js';
import * as pc from './pc.js';
import { truthy, isObj, parseValue } from './util.js';

const CPU_SUSTAIN_SEC = 15;
const RELEASE_SEC = 4;

const states = new Map(); // serialized rule -> { rule, active, trueSince, falseSince }
const fired = new Map();  // rule id -> when it last fired (cooldown)
let active = [];
let pausedUntil = 0;
let timer = null;
let busy = false;
const extra = new Map(); // when -> async (rule, names) => [holds, detail]
let inputs = { media: async () => null, privacy: async () => null, obs: async () => null, audio: async () => null };

/** Lets other modules answer a trigger: fn(rule, names) → [holds, detail] (may be async). */
export function registerCondition(when, fn) { extra.set(when, fn); }
/** Wiring from core.js: async getters for the native / integration snapshots. */
export function setInputs(i) { inputs = { ...inputs, ...i }; }

export const activeIds = () => active;
export const paused = () => (pausedUntil > Date.now() ? pausedUntil : null);

export function pause(minutes) {
  pausedUntil = minutes <= 0 ? 0 : Date.now() + Math.min(minutes, 24 * 60) * 60_000;
  return paused();
}

export function onDay(days, day) {
  return !days || days.split(',').map((s) => s.trim().toLowerCase()).includes(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][day]);
}

function clock(text) {
  if (text === '24:00' || text === '24:00:00') return 24 * 60;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text || '');
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return +m[1] * 60 + +m[2] + (m[3] ? +m[3] / 60 : 0);
}

/** "22:00-07:00" (may wrap past midnight) or a single "08:30" (that minute); minutes since midnight. */
export function inWindow(window, minutes) {
  const parts = String(window).split('-').map((s) => s.trim());
  const from = clock(parts[0]);
  if (from == null) return false;
  const t2 = parts.length > 1 ? clock(parts[1]) : null;
  const to = t2 ?? from + 1;
  return from <= to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

const minutesNow = (d = new Date()) => d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
export const allowed = (r, d = new Date()) => onDay(r.days, d.getDay()) && (!r.during || inWindow(r.during, minutesNow(d)));

/** Compares a pushed value: above / below a number, equal / different text (case-insensitive). */
export function compare(d, op, arg) {
  const v = isObj(d) && 'value' in d ? d.value : d;
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
  const a = arg != null && String(arg).trim() !== '' && Number.isFinite(Number(arg)) ? Number(arg) : null;
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  const eq = String(s).toLowerCase() === String(arg ?? '').toLowerCase();
  switch (op) {
    case '>': return n != null && a != null && n > a;
    case '<': return n != null && a != null && n < a;
    case '=': return n != null && a != null ? n === a : eq;
    case '!=': return n != null && a != null ? n !== a : !eq;
    default: return false;
  }
}
const text = (d) => (typeof d === 'string' ? d : JSON.stringify(d));

async function check(r) {
  const match = (r.match || '').trim();
  const names = match.split('|').map((s) => s.trim()).filter(Boolean);
  const has = (s) => names.length === 0 || names.some((n) => String(s || '').toLowerCase().includes(n.toLowerCase()));
  switch (r.when) {
    case 'media-playing': {
      const m = await inputs.media();
      return m?.playing && has(m.app) ? [true, m.artist ? `${m.title} · ${m.artist}` : m.title || ''] : [false, ''];
    }
    case 'process-running': {
      const procs = pc.processNames();
      const hit = names.map((n) => n.replace(/\.exe$/i, '')).find((n) => procs.has(n.toLowerCase())
        || [...procs].some((p) => p.length >= 15 && n.toLowerCase().startsWith(p)));
      return hit ? [true, hit] : [false, ''];
    }
    case 'mic-in-use':
    case 'camera-in-use': {
      const p = await inputs.privacy();
      const mic = r.when === 'mic-in-use';
      const list = (mic ? p?.micApps : p?.cameraApps) || [];
      const hit = list.find((a) => has(a));
      if (hit) return [true, hit];
      // a helper that only reports flags: { mic: true, camera: false }
      if (!list.length && names.length === 0 && (mic ? p?.mic : p?.camera) === true) return [true, mic ? 'microphone in use' : 'camera in use'];
      return [false, ''];
    }
    case 'obs-live': {
      const o = await inputs.obs();
      return o && (o.streaming || o.recording) ? [true, o.streaming ? 'OBS is streaming' : 'OBS is recording'] : [false, ''];
    }
    case 'calendar-event': {
      const e = calendar.current(names);
      return e ? [true, e.title] : [false, ''];
    }
    case 'cpu-above': {
      const cpu = pc.snapshot()?.cpu;
      return cpu != null && cpu >= (r.value ?? 85) ? [true, `CPU ${Math.round(cpu)}%`] : [false, ''];
    }
    case 'time':
      return inWindow(match, minutesNow()) ? [true, match] : [false, ''];
    case 'ping-high': {
      const p = ping.snapshot();
      if (!p) return [false, ''];
      if (p.ms == null || p.lossPct >= 50) return [true, `${p.host} unreachable`];
      return p.ms >= (r.value ?? 150) ? [true, `${p.host} ${Math.round(p.ms)} ms`] : [false, ''];
    }
    case 'always':
      return [true, ''];
    case 'push': {
      const item = match ? push.getValue(match) : null;
      if (!item) return [false, ''];
      if (r.op && r.op !== 'on') return compare(item.data, r.op, r.arg) ? [true, text(item.data)] : [false, ''];
      return truthy(item.data) ? [true, text(item.data)] : [false, ''];
    }
    default: {
      const fn = extra.get(r.when); // session-*, quota-above, review-requested, ci-failed, battery-low, idle
      if (!fn) return [false, ''];
      const out = await fn(r, names);
      return Array.isArray(out) ? [!!out[0], String(out[1] ?? '')] : [false, ''];
    }
  }
}

async function act(r, detail) {
  switch (r.then) {
    case 'goto':
      if (r.page) push.emitEvent('goto', { page: r.page, rule: r.id, hold: r.whileActive, name: r.name || null, detail, priority: r.priority, countdown: r.countdownSec });
      break;
    case 'notify': {
      const title = r.name || 'Desk';
      const t = r.text ? r.text.replaceAll('{detail}', detail) : detail;
      push.emitEvent('notify', { title, text: t, level: r.level || 'info', wake: r.level === 'warn' || r.level === 'error' });
      break;
    }
    case 'push':
      if (r.key && push.validKey(r.key)) push.setValue(r.key, parseValue((r.pushValue ?? 'true').replaceAll('{detail}', detail)), null);
      break;
    case 'shortcut':
      if (r.shortcut) {
        const err = await shortcuts.runById(config.get(), r.shortcut);
        if (err) console.error(`desk rule ${r.id}: ${err}`);
      }
      break;
  }
}

async function undo(r) {
  if (r.then === 'goto') push.emitEvent('back', { rule: r.id });
  else if (r.then === 'push' && r.key) push.remove(r.key);
  else if (r.then === 'shortcut') {
    const sc = config.get().shortcuts.find((s) => s.id === r.shortcut);
    if (sc?.toggle && shortcuts.state(sc, await inputs.audio()) !== false) await shortcuts.runById(config.get(), sc.id); // a toggle switches back off
  }
}

/** Runs a rule's action once regardless of its condition (Settings › Rules › Test). */
export const test = (rule) => act(rule, 'test');

export async function evaluate() {
  const rules = config.get().rules.filter((r) => r.enabled);
  const keys = new Map(rules.map((r) => [JSON.stringify(r), r]));
  const isPaused = paused() != null;
  for (const [key, st] of [...states]) {
    if (!isPaused && keys.has(key)) continue;
    if (st.active && st.rule.whileActive) { await undo(st.rule); fired.delete(st.rule.id); }
    states.delete(key);
  }
  if (isPaused) { active = []; return; }
  const t = performance.now();
  const d = new Date();
  const list = [];
  for (const [key, rule] of keys) {
    let st = states.get(key);
    if (!st) states.set(key, (st = { rule, active: false, trueSince: 0, falseSince: 0 }));
    let holds = false, detail = '';
    if (allowed(rule, d)) { try { [holds, detail] = await check(rule); } catch { holds = false; } }
    if (holds) { st.falseSince = 0; if (!st.trueSince) st.trueSince = t; } else { st.trueSince = 0; if (!st.falseSince) st.falseSince = t; }
    const sustainSec = rule.forSec > 0 ? rule.forSec : rule.when === 'cpu-above' ? CPU_SUSTAIN_SEC : 0;
    const sustained = holds && t - st.trueSince >= sustainSec * 1000;
    const lastFired = fired.get(rule.id);
    const cooled = lastFired == null || t - lastFired >= rule.cooldownMin * 60_000;
    if (sustained && !st.active && cooled) {
      st.active = true;
      fired.set(rule.id, t);
      await act(rule, detail);
    } else if (!holds && st.active && (t - st.falseSince >= RELEASE_SEC * 1000 || rule.when === 'time')) {
      st.active = false;
      if (rule.whileActive) await undo(rule);
    }
    if (st.active) list.push(rule.id);
  }
  active = list;
}

export function start() {
  if (timer) return;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await evaluate(); } catch (e) { console.error('desk rules:', e.message); } finally { busy = false; }
  };
  timer = setTimeout(() => { timer = setInterval(tick, 1000); timer.unref(); }, 3000); // let the monitors take a first reading
  timer.unref();
}
export function stop() { clearTimeout(timer); clearInterval(timer); timer = null; }
