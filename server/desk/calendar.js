// Upcoming events from iCalendar (ICS) feeds (CalendarMonitor.cs). Feeds are fetched every 10 minutes, right after
// the calendars change, and on /refresh; the URLs stay on the hub, the panel only gets the next two weeks of events.
// Recurrence: DAILY / WEEKLY / MONTHLY / YEARLY with INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH, BYSETPOS, WKST,
// EXDATE and moved / cancelled occurrences (RECURRENCE-ID), like PhoneBox's reader.
import * as config from './config.js';

const DAYS_AHEAD = 14;
const DAY = 86_400_000;
let snap = { events: [], updated: 0, errors: [] };
let sourcesKey = '';
let next = 0;
let timer = null;
let busy = false;
let wakeRequested = false;
const lastGood = new Map();

export const snapshot = () => snap;
export function wake() { wakeRequested = true; setTimeout(tick, 50).unref?.(); }

/** The event happening now (not all-day), optionally only titles containing one of the names. */
export function current(names = []) {
  const t = Date.now();
  return snap.events.find((e) => !e.allDay && e.start <= t && e.end > t
    && (names.length === 0 || names.some((n) => e.title.toLowerCase().includes(n.toLowerCase())))) || null;
}

async function tick() {
  if (busy) return;
  const sources = config.get().calendars.filter((c) => c.url.trim());
  const key = sources.map((s) => s.url + s.name + s.color).join('|');
  if (key === sourcesKey && Date.now() < next && !wakeRequested) return;
  busy = true; sourcesKey = key; wakeRequested = false;
  try { await refresh(sources); } finally { busy = false; next = Date.now() + 10 * 60_000; }
}

async function refresh(sources) {
  const events = [], errors = [];
  const from = Math.floor(Date.now() / DAY) * DAY - DAY;
  const to = from + (DAYS_AHEAD + 1) * DAY;
  for (const src of sources) {
    const name = src.name || 'Calendar';
    try {
      let url = src.url.trim();
      if (/^webcal:\/\//i.test(url)) url = 'https://' + url.slice(9);
      if (!/^https?:\/\//i.test(url)) throw new Error('the address must start with https://, http:// or webcal://');
      const r = await fetch(url, { headers: { 'User-Agent': 'Tethernet' }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const text = await r.text();
      const fresh = parse(text, from, to).map((e) => ({ ...e, calendar: name, color: src.color || '#60a5fa' }));
      lastGood.set(src.url, fresh);
      events.push(...fresh);
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
      if (lastGood.has(src.url)) events.push(...lastGood.get(src.url)); // keep the last good events of this feed
    }
  }
  for (const k of [...lastGood.keys()]) if (!sources.some((s) => s.url === k)) lastGood.delete(k);
  events.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
  snap = { events, updated: Date.now(), errors };
}

export function start() { if (!timer) { timer = setInterval(tick, 3000); timer.unref(); } }
export function stop() { clearInterval(timer); timer = null; }

// ---------- time zones: wall-clock times are kept as "UTC-shaped" milliseconds ----------

const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zoneCache = new Map();
const fmtCache = new Map();

function validZone(id) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: id }); return true; } catch { return false; }
}
function findZone(id) {
  id = String(id).replace(/^"|"$/g, '');
  if (zoneCache.has(id)) return zoneCache.get(id);
  let z = validZone(id) ? id : null;
  if (!z) { const tail = id.split('/').slice(-2).join('/'); z = validZone(tail) ? tail : null; } // "/mozilla.org/…/Europe/Tallinn"
  zoneCache.set(id, z);
  return z;
}

/** Offset of a zone at a UTC instant, in ms (wall - utc). */
function offset(zone, utc) {
  let f = fmtCache.get(zone);
  if (!f) fmtCache.set(zone, (f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })));
  const p = Object.fromEntries(f.formatToParts(new Date(utc)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(utc / 1000) * 1000;
}
/** A wall-clock time in a zone to UTC; a time skipped by a DST change moves an hour on. */
function wallToUtc(wall, zone) {
  let utc = wall - offset(zone, wall);
  utc = wall - offset(zone, utc);
  if (utc + offset(zone, utc) !== wall) utc = wall + 3600_000 - offset(zone, wall + 3600_000);
  return utc;
}
const utcToWall = (utc, zone) => utc + offset(zone, utc);

// ---------- parsing ----------

function unfold(text) {
  const out = [];
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    if (raw.length && (raw[0] === ' ' || raw[0] === '\t') && out.length) out[out.length - 1] += raw.slice(1);
    else if (raw.length) out.push(raw);
  }
  return out;
}

function parseLine(line) {
  let quoted = false, colon = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ':' && !quoted) { colon = i; break; }
  }
  if (colon <= 0) return null;
  const head = line.slice(0, colon).split(';');
  const params = {};
  for (const part of head.slice(1)) { const i = part.indexOf('='); if (i > 0) params[part.slice(0, i).toUpperCase()] = part.slice(i + 1).replace(/^"|"$/g, ''); }
  return { name: head[0].toUpperCase(), params, value: line.slice(colon + 1) };
}

function unescape(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\' || i + 1 === s.length) { out += s[i]; continue; }
    const n = s[++i];
    if (n === 'n' || n === 'N') out += ' ';
    else if (n === '\\' || n === ',' || n === ';') out += n;
    else out += '\\' + n;
  }
  return out.trim();
}

/** DTSTART-style value to UTC ms; dates (all-day) stay at midnight without a zone. */
function toUtc(p, local) {
  const v = p.value.trim();
  const allDay = v.length === 8 || p.params.VALUE === 'DATE';
  if (allDay) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
    return m ? { ms: Date.UTC(+m[1], +m[2] - 1, +m[3]), allDay } : null;
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (m[7]) return { ms: wall, allDay };
  const zone = (p.params.TZID && findZone(p.params.TZID)) || local;
  return { ms: wallToUtc(wall, zone), allDay };
}

function duration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const g = (i) => (m[i] ? +m[i] : 0);
  const d = ((g(2) * 7 + g(3)) * 24 * 3600 + g(4) * 3600 + g(5) * 60 + g(6)) * 1000;
  return m[1] === '-' ? -d : d;
}

const DAY_CODES = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
function parseDay(s) {
  s = s.trim();
  if (s.length < 2) return null;
  const day = DAY_CODES[s.slice(-2)];
  if (day === undefined) return null;
  const nth = s.length > 2 ? parseInt(s.slice(0, -2), 10) || 0 : 0;
  return [nth, day];
}

const dow = (wall) => new Date(wall).getUTCDay();
const tod = (wall) => ((wall % DAY) + DAY) % DAY;
const midnight = (wall) => wall - tod(wall);
const ymd = (wall) => { const d = new Date(wall); return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()]; };
const daysIn = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

function weekDays(first, weeks, byDay, wkst) {
  if (!byDay.length) return [first + weeks * 7 * DAY];
  const weekStart = midnight(first) - ((dow(first) - wkst + 7) % 7) * DAY + weeks * 7 * DAY;
  return byDay.map(([, d]) => weekStart + ((d - wkst + 7) % 7) * DAY + tod(first));
}

function monthDays(first, months, byDay, byMonthDay) {
  const [fy, fm, fd] = ymd(first);
  const total = fm + months;
  const y = fy + Math.floor(total / 12), m = ((total % 12) + 12) % 12;
  const start = Date.UTC(y, m, 1), days = daysIn(y, m), t = tod(first);
  const out = [];
  if (byDay.length) {
    for (const [nth, day] of byDay) {
      const all = [];
      for (let d = 1; d <= days; d++) { const w = start + (d - 1) * DAY; if (dow(w) === day) all.push(w); }
      if (nth === 0) all.forEach((w) => out.push(w + t));
      else if (nth > 0 && nth <= all.length) out.push(all[nth - 1] + t);
      else if (nth < 0 && -nth <= all.length) out.push(all[all.length + nth] + t);
    }
    return out;
  }
  for (const md of byMonthDay.length ? byMonthDay : [fd]) {
    const d = md > 0 ? md : days + md + 1;
    if (d >= 1 && d <= days) out.push(start + (d - 1) * DAY + t);
  }
  return out;
}

/** Occurrence starts (UTC ms) of a recurring event; wall-clock times stay put across DST changes. */
function* expand(firstUtc, rrule, zone, allDay, fromUtc, toUtcMs, localZone) {
  const r = {};
  for (const part of rrule.split(';')) { const i = part.indexOf('='); if (i > 0) r[part.slice(0, i).toUpperCase()] = part.slice(i + 1); }
  const freq = r.FREQ || '';
  const interval = parseInt(r.INTERVAL, 10) > 0 ? parseInt(r.INTERVAL, 10) : 1;
  const count = /^\d+$/.test(r.COUNT || '') ? parseInt(r.COUNT, 10) : Infinity;
  const until = r.UNTIL ? toUtc({ value: r.UNTIL, params: {} }, localZone)?.ms ?? null : null;
  const byDay = r.BYDAY ? r.BYDAY.split(',').map(parseDay).filter(Boolean) : [];
  const byMonthDay = r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map((x) => parseInt(x, 10) || 0).filter((n) => n !== 0) : [];
  const byMonth = r.BYMONTH ? [...new Set(r.BYMONTH.split(',').map((x) => parseInt(x, 10) || 0).filter((n) => n >= 1 && n <= 12))] : [];
  const ws = r.WKST ? parseDay(r.WKST) : null;
  const wkst = ws && ws[0] === 0 ? ws[1] : 1;
  const bySetPos = r.BYSETPOS ? r.BYSETPOS.split(',').map((x) => parseInt(x, 10) || 0).filter((n) => n !== 0) : [];

  const local = allDay || !zone ? firstUtc : utcToWall(firstUtc, zone);
  const toUtcTime = (l) => (allDay || !zone ? l : wallToUtc(l, zone));
  let skip = 0;
  if (count === Infinity && fromUtc > firstUtc) {
    const days = (fromUtc - firstUtc) / DAY;
    const period = { DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 }[freq] ?? Infinity;
    skip = Math.max(0, Math.floor(days / (period * interval)) - 2);
  }
  const [ly, lm, ld] = ymd(local);
  let emitted = 0;
  for (let period = skip; period < skip + 3000 && emitted < count; period++) {
    let candidates;
    if (freq === 'DAILY') {
      const day = local + period * interval * DAY;
      candidates = !byDay.length || byDay.some((b) => b[1] === dow(day)) ? [day] : [];
    } else if (freq === 'WEEKLY') candidates = weekDays(local, period * interval, byDay, wkst);
    else if (freq === 'MONTHLY') candidates = monthDays(local, period * interval, byDay, byMonthDay);
    else if (freq === 'YEARLY' && byMonth.length) candidates = byMonth.flatMap((m) => monthDays(local, period * interval * 12 + m - 1 - lm, byDay, byMonthDay));
    else if (freq === 'YEARLY') {
      const y = ly + period * interval;
      candidates = ld <= daysIn(y, lm) ? [Date.UTC(y, lm, ld) + tod(local)] : []; // 29 February only in leap years
    } else candidates = period === 0 ? [local] : [];
    let set = [...new Set(candidates)].sort((a, b) => a - b);
    if (bySetPos.length) {
      const all = set;
      set = [...new Set(bySetPos.map((p) => (p > 0 ? p - 1 : all.length + p)).filter((i) => i >= 0 && i < all.length))].sort((a, b) => a - b).map((i) => all[i]);
    }
    for (const l of set) {
      if (l < local) continue;
      const utc = toUtcTime(l);
      if (until != null && utc > until) return;
      if (utc >= toUtcMs) return;
      if (++emitted > count) return;
      yield utc;
    }
    if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq) && !set.length) return;
  }
}

/** Events of an ICS text between two UTC instants. */
export function parse(text, fromUtc, toUtcMs, local = LOCAL_ZONE) {
  const events = [];
  let cur = null;
  for (const line of unfold(text)) {
    if (line === 'BEGIN:VEVENT') { cur = []; continue; }
    if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const p = parseLine(line);
    if (p) cur.push(p);
  }
  const prop = (e, n) => e.find((p) => p.name === n);
  const overrides = new Set();
  for (const e of events) {
    const rid = prop(e, 'RECURRENCE-ID'), uid = prop(e, 'UID')?.value;
    const r = rid && uid != null ? toUtc(rid, local) : null;
    if (r) overrides.add(`${uid}|${r.ms}`);
  }
  const out = [];
  for (const e of events) {
    if (/^cancelled$/i.test(prop(e, 'STATUS')?.value || '')) continue;
    const dtStart = prop(e, 'DTSTART');
    const s0 = dtStart && toUtc(dtStart, local);
    if (!s0) continue;
    const { ms: start, allDay } = s0;
    const dtEnd = prop(e, 'DTEND');
    const durP = prop(e, 'DURATION');
    const endParsed = dtEnd && toUtc(dtEnd, local);
    const dur = durP ? duration(durP.value) : null;
    const end = endParsed ? endParsed.ms : dur != null ? start + dur : allDay ? start + DAY : start;
    const length = end - start;
    const title = unescape(prop(e, 'SUMMARY')?.value ?? '(no title)');
    const loc = prop(e, 'LOCATION')?.value;
    const location = loc ? unescape(loc) : null;
    const uid = prop(e, 'UID')?.value ?? '';
    const rrule = prop(e, 'RRULE')?.value;
    const isOverride = !!prop(e, 'RECURRENCE-ID');
    let starts = [start];
    if (rrule && !isOverride) {
      const exdates = new Set(e.filter((p) => p.name === 'EXDATE')
        .flatMap((p) => p.value.split(',').map((v) => toUtc({ name: 'EXDATE', params: p.params, value: v }, local)?.ms)).filter((x) => x != null));
      const zone = dtStart.value.trim().endsWith('Z') ? null : (dtStart.params.TZID && findZone(dtStart.params.TZID)) || local;
      starts = [...expand(start, rrule, zone, allDay, fromUtc, toUtcMs, local)].filter((s) => !exdates.has(s) && !overrides.has(`${uid}|${s}`));
    }
    for (const s of starts) {
      const f = s + length;
      if (f <= fromUtc && !(length === 0 && s >= fromUtc)) continue;
      if (s >= toUtcMs) break;
      out.push({ title, start: s, end: f, allDay, location, calendar: '', color: '' });
    }
  }
  return out;
}
