// The desk config: PhoneBox's config.json (pages, shortcuts, rules, …), kept in Tethernet's settings table.
// Normalising follows PhoneBox's ConfigStore.Normalize so the panel and editor see the same shapes.
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { getSetting, setSetting } from '../db.js';
import { clamp, isObj, slug, parseJsonc } from './util.js';

const CAT = new URL('./catalog/', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, CAT), 'utf8');

export const COLS = 12, ROWS = 6;
export const WIDGETS_JSON = read('widgets.json');
export const TEMPLATES_JSON = read('templates.json');
const WIDGETS = JSON.parse(WIDGETS_JSON);
const TEMPLATES = JSON.parse(TEMPLATES_JSON);
const SIZES = new Map(WIDGETS.map((w) => [w.type, [w.minW, w.minH]]));
const DEFAULT_TEXT = read('config.default.json');

export const isWidget = (type) => SIZES.has(type);
export const template = (id) => (id == null ? null : TEMPLATES.find((t) => t.id === id) || null);

export const TRIGGERS = ['session-waiting', 'session-busy', 'media-playing', 'process-running', 'mic-in-use', 'camera-in-use', 'obs-live', 'calendar-event',
  'cpu-above', 'idle', 'time', 'push', 'quota-above', 'review-requested', 'ci-failed', 'battery-low', 'ping-high', 'always'];
export const ACTIONS = ['goto', 'notify', 'push', 'shortcut'];
export const DEFAULT_PING_HOST = '1.1.1.1';
const LANGUAGES = ['auto', 'en', 'tr', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ru', 'zh'];
const DEFAULT_PAGES = ['home', 'ai', 'work', 'system', 'procs', 'deck'];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

// What the C# classes start with when a key is missing (Config.cs property initialisers).
const CLASS_DEFAULTS = {
  weather: { city: 'Tallinn', lat: 59.437, lon: 24.745 },
  ping: { host: DEFAULT_PING_HOST },
  night: { enabled: false, start: '00:30', end: '07:30', brightness: 0.02 }, // the black night clock is opt-in
  display: {
    language: 'auto', showSeconds: true, hour12: true, idleReturnSec: 90, vibrate: true, volumeKeys: true, orientation: 'landscape',
    theme: 'default', accent: '#5598e7', artTint: true, autoBrightness: false, nightWhenDark: false, proximityWake: true, pixelShift: false,
    idleDimMin: 0, pin: false, homeScreen: false, keepAwake: true, followComputerLock: false, homePage: null, switchCountdownSec: 3,
    touchGraceSec: 20, minDwellSec: 15, holdMaxMin: 30,
  },
  lan: { enabled: false, port: 8766 },
  updates: { auto: true, repo: 'ersinkoc/phonebox' },
  claude: { phoneApprovals: true, timeoutSec: 90, onlyWhenAway: false },
  charge: { enabled: false, min: 50, max: 80, method: 'ha' },
  obs: { enabled: false, url: 'ws://127.0.0.1:4455' },
  homeAssistant: {},
  codexBar: { providers: ['claude', 'codex', 'antigravity'], rotate: true, pageSize: 2, rotateInterval: 8 },
  controls: { allowListening: false, allowPower: false, allowOnlineRadioLogos: false, actions: [], profiles: [] },
};

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const blankToNull = (v) => (typeof v === 'string' && v.trim() !== '' ? v : null);
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const intOr = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : d);
const unique = (used, id) => { let u = id; for (let i = 2; used.has(u); i++) u = `${id}-${i}`; used.add(u); return u; };

function normalizeAppearance(a, widget = false) {
  if (!isObj(a)) return undefined;
  const b = (v, max) => (typeof v === 'number' ? clamp(Math.trunc(v), 0, max) : null);
  const out = {
    style: ['default', 'cards', 'flat', 'borderless', 'seamless'].includes(a.style) ? a.style : null,
    font: ['default', 'sans', 'rounded', 'condensed', 'serif', 'mono'].includes(a.font) ? a.font : null,
    fontScale: typeof a.fontScale === 'number' ? clamp(Math.trunc(a.fontScale), 50, 200) : null,
    radius: b(a.radius, 32), gap: widget ? null : b(a.gap, 24), padding: b(a.padding, 24), pagePadding: widget ? null : b(a.pagePadding, 32),
    border: typeof a.border === 'boolean' ? a.border : null, shadow: typeof a.shadow === 'boolean' ? a.shadow : null,
  };
  for (const k of Object.keys(out)) if (out[k] === null) delete out[k];
  return out;
}

function normalizePages(input) {
  const src = Array.isArray(input) && input.length ? input : DEFAULT_PAGES.map((t) => ({ template: t }));
  const pages = [], pageIds = new Set();
  for (const raw of src) {
    if (!isObj(raw)) continue;
    const p = { ...raw };
    const tpl = template(p.template ?? p.type);
    if ((!Array.isArray(p.widgets) || p.widgets.length === 0) && tpl) p.widgets = structuredClone(tpl.widgets);
    p.title = str(p.title).trim() || tpl?.title || 'Page';
    p.icon = str(p.icon) || tpl?.icon || '▫️';
    p.enabled = p.enabled !== false;
    if (typeof p.idleSec === 'number') p.idleSec = clamp(Math.trunc(p.idleSec), 0, 86400); else delete p.idleSec;
    if (p.appearance !== undefined) p.appearance = normalizeAppearance(p.appearance);
    p.id = unique(pageIds, slug(str(p.id).trim() ? p.id : (tpl?.id ?? p.title)) || 'page');
    delete p.template; delete p.type; delete p.options;
    const widgetIds = new Set(), widgets = [];
    for (const rw of Array.isArray(p.widgets) ? p.widgets : []) {
      if (!isObj(rw) || typeof rw.type !== 'string' || !isWidget(rw.type)) continue;
      const w = { ...rw };
      const [minW, minH] = SIZES.get(w.type);
      w.w = clamp(intOr(w.w, 1), Math.min(minW, COLS), COLS);
      w.h = clamp(intOr(w.h, 1), Math.min(minH, ROWS), ROWS);
      w.x = clamp(intOr(w.x, 0), 0, COLS - w.w);
      w.y = clamp(intOr(w.y, 0), 0, ROWS - w.h);
      if (w.appearance !== undefined) w.appearance = normalizeAppearance(w.appearance, true);
      if (w.options != null && !isObj(w.options)) delete w.options;
      w.id = unique(widgetIds, slug(str(w.id).trim() ? w.id : w.type) || w.type);
      widgets.push(w);
    }
    p.widgets = widgets;
    pages.push(p);
  }
  if (pages.length && pages.every((p) => !p.enabled)) pages[0].enabled = true;
  return pages;
}

export function normalizeDays(days) {
  if (typeof days !== 'string' || !days.trim()) return null;
  const set = new Set(days.toLowerCase().split(/[,; ]+/).filter(Boolean));
  if (set.delete('weekdays')) ['mon', 'tue', 'wed', 'thu', 'fri'].forEach((d) => set.add(d));
  if (set.delete('weekends')) ['sat', 'sun'].forEach((d) => set.add(d));
  const list = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].filter((d) => set.has(d));
  return list.length === 0 || list.length === 7 ? null : list.join(',');
}

export function normalizeRule(r) {
  const out = { ...r };
  out.name = str(r.name).trim();
  out.enabled = r.enabled !== false;
  out.whileActive = r.whileActive !== false;
  if (typeof r.value === 'number') out.value = clamp(r.value, 0, r.when === 'idle' ? 1440 : r.when === 'ping-high' ? 10000 : 100); else out.value = null;
  out.level = ['ok', 'warn', 'error'].includes(r.level) ? r.level : 'info';
  out.priority = clamp(intOr(r.priority, 5), 0, 9);
  out.forSec = clamp(intOr(r.forSec, 0), 0, 3600);
  out.cooldownMin = clamp(intOr(r.cooldownMin, 0), 0, 1440);
  out.countdownSec = typeof r.countdownSec === 'number' ? clamp(Math.trunc(r.countdownSec), 0, 30) : null;
  out.days = normalizeDays(r.days);
  out.during = blankToNull(r.during)?.trim() ?? null;
  out.op = ['>', '<', '=', '!='].includes(r.op) ? r.op : null;
  out.shortcut = blankToNull(r.shortcut)?.trim() ?? null;
  for (const k of ['match', 'page', 'text', 'key', 'pushValue', 'arg']) out[k] = r[k] == null ? null : str(r[k]);
  return out;
}

/** Fills in defaults, expands templates, keeps widgets on the grid and makes ids unique (ConfigStore.Normalize). */
export function normalize(input) {
  const c = isObj(input) ? { ...input } : {};
  for (const [k, d] of Object.entries(CLASS_DEFAULTS)) c[k] = { ...structuredClone(d), ...(isObj(c[k]) ? c[k] : {}) };

  c.codexBar.providers = [...new Set((Array.isArray(c.codexBar.providers) ? c.codexBar.providers : []).filter((p) => ['claude', 'codex', 'antigravity'].includes(p)))];
  c.codexBar.pageSize = clamp(intOr(c.codexBar.pageSize, 2), 0, 6);
  c.codexBar.rotateInterval = clamp(intOr(c.codexBar.rotateInterval, 8), 2, 300);

  const d = c.display;
  if (d.appearance !== undefined) d.appearance = normalizeAppearance(d.appearance);
  const h12 = String(d.hour12).trim().toLowerCase();
  d.hour12 = h12 === 'true' || h12 === '12h' ? true : h12 === 'auto' ? 'auto' : false;
  d.idleReturnSec = clamp(intOr(d.idleReturnSec, 90), 0, 3600);
  d.idleDimMin = clamp(intOr(d.idleDimMin, 0), 0, 1440);
  const lang = str(d.language).trim().toLowerCase();
  d.language = LANGUAGES.includes(lang) ? lang : 'auto';
  d.switchCountdownSec = clamp(intOr(d.switchCountdownSec, 3), 0, 30);
  d.touchGraceSec = clamp(intOr(d.touchGraceSec, 20), 0, 600);
  d.minDwellSec = clamp(intOr(d.minDwellSec, 15), 0, 600);
  d.holdMaxMin = clamp(intOr(d.holdMaxMin, 30), 0, 1440);
  d.homePage = blankToNull(d.homePage)?.trim() ?? null;

  // The ping host is handed to the ping program: printable ASCII only, and never something that reads as an option.
  let host = str(c.ping.host).trim();
  if (host.length > 253 || /[^\x21-\x7e]/.test(host) || host.startsWith('-')) host = DEFAULT_PING_HOST;
  c.ping.host = host;
  c.claude.timeoutSec = clamp(intOr(c.claude.timeoutSec, 90), 10, 3600);
  if (!str(c.updates.repo).trim()) c.updates.repo = 'ersinkoc/phonebox';
  c.lan.port = clamp(intOr(c.lan.port, 8766), 1024, 65535);
  c.night.brightness = clamp(num(c.night.brightness, 0.02), 0.01, 1);

  c.pages = normalizePages(c.pages);

  const used = new Set();
  c.shortcuts = (Array.isArray(c.shortcuts) ? c.shortcuts : []).filter(isObj).map((s0) => {
    const s = { ...s0 };
    s.label = str(s.label).trim();
    s.icon = str(s.icon);
    s.color = str(s.color) || '#6b7280';
    s.cmd = str(s.cmd);
    s.id = unique(used, (str(s.id).trim() ? slug(s.id) : slug(s.label)) || 'shortcut');
    s.toggle = s.toggle === true;
    for (const k of ['args', 'cwd', 'stateKey', 'offCmd', 'offArgs']) s[k] = blankToNull(s[k]);
    const steps = Array.isArray(s.steps) ? s.steps.filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean).slice(0, 50) : null;
    s.steps = steps && steps.length ? steps : null;
    return s;
  });

  const phoneIds = new Set();
  c.phones = (Array.isArray(c.phones) ? c.phones : []).filter((p) => isObj(p) && str(p.id).trim() && !phoneIds.has(p.id) && phoneIds.add(p.id)).slice(0, 20)
    .map((p) => ({ ...p, name: str(p.name).trim(), pages: Array.isArray(p.pages) && p.pages.length ? p.pages : null }));

  if (!str(c.obs.url).trim()) c.obs.url = 'ws://127.0.0.1:4455';
  c.homeAssistant.url = blankToNull(c.homeAssistant.url)?.trim().replace(/\/+$/, '') ?? null;
  c.homeAssistant.token = blankToNull(c.homeAssistant.token)?.trim() ?? null;
  c.calendars = (Array.isArray(c.calendars) ? c.calendars : []).filter(isObj).slice(0, 20)
    .map((x) => ({ ...x, name: str(x.name).trim(), url: str(x.url).trim(), color: blankToNull(x.color) }));

  c.charge.enabled = c.charge.enabled === true;
  c.charge.min = clamp(intOr(c.charge.min, 50), 5, 95);
  c.charge.max = clamp(intOr(c.charge.max, 80), c.charge.min + 5, 100);
  c.charge.method = c.charge.method === 'shortcuts' ? 'shortcuts' : 'ha';
  c.charge.entity = blankToNull(c.charge.entity)?.trim() ?? null;

  const ruleIds = new Set();
  c.rules = (Array.isArray(c.rules) ? c.rules : []).filter((r) => isObj(r) && TRIGGERS.includes(r.when ?? 'session-waiting') && ACTIONS.includes(r.then ?? 'goto'))
    .slice(0, 50).map((r0) => {
      const r = normalizeRule({ when: 'session-waiting', then: 'goto', ...r0 });
      r.id = unique(ruleIds, slug(str(r.id).trim() ? r.id : (r.name || r.when)) || 'rule');
      return r;
    });
  return c;
}

/** Problems Config.cs refuses to save, or null. */
function validate(c) {
  for (const s of c.shortcuts) if (!s.cmd.trim()) return `Shortcut '${s.label}' has no command`;
  if (!(c.weather.lat >= -90 && c.weather.lat <= 90) || !(c.weather.lon >= -180 && c.weather.lon <= 180)) return 'Invalid weather location';
  if (!HHMM.test(str(c.night.start)) || !HHMM.test(str(c.night.end))) return 'Night mode times must be in HH:MM format';
  return null;
}

// ---------- storage ----------

export const events = new EventEmitter();
let cached = null;

export function get() {
  if (!cached) {
    const stored = getSetting('desk.config', null);
    // Clocks now default to 12-hour. A config saved before that kept the old 24-hour default, so switch it once (the
    // setting can still be changed back afterwards).
    if (stored && !getSetting('desk.clock12', false)) {
      setSetting('desk.clock12', true);
      if (isObj(stored.display) && stored.display.hour12 !== true && stored.display.hour12 !== 'auto') {
        stored.display.hour12 = true;
        setSetting('desk.config', stored);
        setSetting('desk.configVersion', getSetting('desk.configVersion', 1) + 1);
      }
    }
    // The black night-clock screen used to be on by default (00:30 to 07:30). It is off now; a config saved before that is
    // switched off once (it can be turned back on in Settings).
    if (stored && !getSetting('desk.nightOff', false)) {
      setSetting('desk.nightOff', true);
      if (isObj(stored.night) && stored.night.enabled !== false) {
        stored.night.enabled = false;
        setSetting('desk.config', stored);
        setSetting('desk.configVersion', getSetting('desk.configVersion', 1) + 1);
      }
    }
    cached = normalize(stored ?? parseJsonc(DEFAULT_TEXT));
  }
  return cached;
}

/** Bumps on every save; the panel reloads its config when it changes (state.cfgVersion). */
export function version() {
  return getSetting('desk.configVersion', 1);
}

/** Validates and stores the whole config. Returns the new version; throws { status: 400 } with Config.cs's message. */
export function save(next) {
  if (!isObj(next)) throw Object.assign(new Error('Invalid JSON: expected an object'), { status: 400 });
  const c = normalize(next);
  const err = validate(c);
  if (err) throw Object.assign(new Error(err), { status: 400 });
  setSetting('desk.config', c);
  const v = Math.max(version() + 1, Date.now());
  setSetting('desk.configVersion', v);
  cached = c;
  events.emit('change', c);
  return v;
}

// ---------- what leaves the hub ----------

/** Smart Stack children (StackWidgets.Children): never stacks or command widgets inside a stack. */
export function stackChildren(w) {
  if (w?.type !== 'stack' || !isObj(w.options) || !('widgets' in w.options)) return [];
  let raw = w.options.widgets;
  try { if (typeof raw === 'string') raw = JSON.parse(raw || '[]'); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 12).filter((x) => isObj(x) && typeof x.type === 'string' && x.type !== 'stack' && x.type !== 'command' && isWidget(x.type))
    .map((x, i) => ({ id: typeof x.id === 'string' ? x.id : 'card-' + i, type: x.type, enabled: x.enabled !== false && x.active !== false, options: isObj(x.options) ? x.options : null }));
}

function publicOptions(w) {
  if (w.type === 'command') {
    if (!isObj(w.options)) return w.options ?? null;
    const o = {};
    for (const k of ['title', 'interval']) if (k in w.options) o[k] = w.options[k];
    return o;
  }
  if (w.type !== 'stack' || !isObj(w.options)) return w.options ?? null;
  const o = { ...w.options };
  if ('widgets' in o) o.widgets = stackChildren(w);
  return o;
}

/** Every widget, Smart Stack children included (AgentConfig.Widgets). */
export function widgets(c = get(), enabledPagesOnly = false) {
  const out = [];
  for (const p of c.pages) {
    if (enabledPagesOnly && !p.enabled) continue;
    for (const w of p.widgets) {
      out.push(w);
      for (const ch of stackChildren(w)) if (ch.enabled) out.push({ type: ch.type, options: ch.options });
    }
  }
  return out;
}

/** Ending processes is allowed when an enabled page has a processes widget that allows it (AgentConfig.AllowKill). */
export const allowKill = (c = get()) => widgets(c, true).some((w) => w.type === 'processes' && w.options?.allowKill !== false);

export function pagesFor(c, deviceId) {
  const ids = c.phones.find((p) => p.id === deviceId)?.pages;
  if (!ids?.length) return c.pages;
  const chosen = c.pages.filter((p) => ids.includes(p.id));
  return chosen.length ? chosen : c.pages;
}

/** What the panel gets (AgentConfig.ToPublic): no commands, scripts, feed addresses or keys. */
export function toPublic(deviceId = null, c = get()) {
  return {
    weather: c.weather, codexBar: c.codexBar, night: c.night, display: c.display,
    pages: pagesFor(c, deviceId).map((p) => ({
      id: p.id, title: p.title, icon: p.icon, enabled: p.enabled, idleSec: p.idleSec ?? null, appearance: p.appearance ?? null,
      widgets: p.widgets.map((w) => ({ id: w.id, type: w.type, x: w.x, y: w.y, w: w.w, h: w.h, appearance: w.appearance ?? null, options: publicOptions(w) })),
    })),
    shortcuts: c.shortcuts.map((s) => ({ id: s.id, label: s.label, icon: s.icon, color: s.color, toggle: s.toggle || s.cmd === 'builtin:mute' })),
    rules: c.rules.map((r) => ({ id: r.id, name: r.name, enabled: r.enabled, when: r.when })),
    charge: { enabled: c.charge.enabled, min: c.charge.min, max: c.charge.max },
  };
}

// ---------- secrets in the editor ----------
// Keys and feed addresses are shown masked; a masked value coming back means "keep what is stored".

export const MASK = '••••••••';
const SECRET_KEY = /(token|password|secret|apikey|api_key)$/i;
const isSecret = (pathKeys, key) => SECRET_KEY.test(key) || (pathKeys[0] === 'calendars' && key === 'url');

function walk(v, fn, pathKeys = []) {
  if (Array.isArray(v)) return v.map((x, i) => walk(x, fn, [...pathKeys, i]));
  if (!isObj(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = typeof x === 'string' && isSecret(pathKeys, k) ? fn(x, [...pathKeys, k]) : walk(x, fn, [...pathKeys, k]);
  return out;
}

export const masked = (c = get()) => walk(c, (s) => (s ? MASK : s));

/** The stored element an incoming array element replaces: same id, then same name, then same place. */
function counterpart(prevArr, el, i) {
  if (!Array.isArray(prevArr)) return undefined;
  if (isObj(el) && el.id != null) { const m = prevArr.find((p) => isObj(p) && p.id === el.id); if (m) return m; }
  if (isObj(el) && el.name != null) { const m = prevArr.find((p) => isObj(p) && p.name === el.name); if (m) return m; }
  return prevArr[i];
}

/** Puts the stored secrets back where the editor sent the mask. */
export function unmask(next, prev = get()) {
  if (Array.isArray(next)) return next.map((x, i) => unmask(x, counterpart(prev, x, i)));
  if (!isObj(next)) return next;
  const out = {};
  for (const [k, v] of Object.entries(next)) {
    const p = isObj(prev) ? prev[k] : undefined;
    out[k] = v === MASK ? (typeof p === 'string' ? p : '') : unmask(v, p);
  }
  return out;
}

/** The secret values of a config as "key=value" strings, to tell whether a save adds a new one (order-independent). */
export function secretList(c) {
  const list = [];
  walk(c, (s, p) => { if (s) list.push(`${p[p.length - 1]}=${s}`); return s; });
  return list;
}
