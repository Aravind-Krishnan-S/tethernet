// Pushed values and the panel's event log (PushStore.cs): webhooks, rules and scripts put data into the panel;
// notify / goto / refresh events queue here until the panel polls /state?ev=<seq>.
// Values survive restarts (settings table, written at most every 2 s); events live in memory only.
import { EventEmitter } from 'node:events';
import { getSetting, setSetting } from '../db.js';
import { isObj } from './util.js';

export const MAX_BYTES = 64 * 1024;
const MAX_ITEMS = 200;
const MAX_EVENTS = 50;
const KEY = /^[A-Za-z0-9_.-]{1,64}$/;

export const emitter = new EventEmitter(); // 'event' (panel event), 'change' (values)
const items = new Map();
const log = [];
let seq = 0;
let ver = Date.now();
let saveTimer = null;

for (const [k, v] of Object.entries(getSetting('desk.push', {}) || {})) if (KEY.test(k) && isObj(v)) items.set(k, v);

export const validKey = (key) => KEY.test(String(key ?? ''));

function changed() {
  ver = Math.max(Date.now(), ver + 1);
  emitter.emit('change');
  if (saveTimer) return; // at most one write per 2 s, never postponed
  saveTimer = setTimeout(() => { saveTimer = null; persist(); }, 2000);
  saveTimer.unref?.();
}

function persist() {
  try { setSetting('desk.push', Object.fromEntries(live())); } catch (e) { console.error('desk: could not save pushed values:', e.message); }
}

/** Drops values whose TTL has passed; that is a change too, so the panel drops them as well. */
export function purge() {
  const t = Date.now();
  let removed = false;
  for (const [k, v] of items) if (v.expiresAt != null && v.expiresAt <= t) { items.delete(k); removed = true; }
  if (removed) changed();
}

function live() {
  const t = Date.now();
  return [...items].filter(([, v]) => v.expiresAt == null || v.expiresAt > t);
}

/** Changes whenever a value is set, removed or expires; the panel refetches /push when it changes. */
export function version() { purge(); return ver; }
export const lastSeq = () => seq;

export function snapshot() { purge(); return Object.fromEntries(live()); }
export function getValue(key) { return snapshot()[key] ?? null; }

/** Sets a pushed value. Returns an error message or null (PushStore.Set). */
export function setValue(key, data, ttlSec = null) {
  if (!validKey(key)) return "key must be 1-64 characters: letters, digits, '.', '_' or '-'";
  purge(); // expired values do not count against the limit
  if (!items.has(key) && items.size >= MAX_ITEMS) return `too many keys (max ${MAX_ITEMS}); delete some first`;
  // {"ttl": 300, ...} inside the payload works too
  if (ttlSec == null && isObj(data) && Number.isInteger(data.ttl)) ttlSec = data.ttl;
  const t = Date.now();
  items.set(key, { data: data === undefined ? null : data, at: t, expiresAt: ttlSec > 0 ? t + ttlSec * 1000 : null });
  changed();
  return null;
}

export function remove(key) {
  const ok = items.delete(key);
  if (ok) changed();
  return ok;
}

export function clear() { items.clear(); changed(); }

/** Queues an event for the panel: notify | goto | back | refresh | reload | approval | approval-done | … */
export function emitEvent(kind, data = null) {
  const e = { seq: ++seq, kind, data, at: Date.now() };
  log.push(e);
  while (log.length > MAX_EVENTS) log.shift();
  emitter.emit('event', e);
  return e;
}

/** Events after seq, at most a minute old (a panel that was away does not get a flood). */
export function since(after) {
  const cutoff = Date.now() - 60_000;
  return log.filter((e) => e.seq > after && e.at > cutoff);
}

/** Writes pending values now (shutdown). */
export function flush() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; persist(); }
}
