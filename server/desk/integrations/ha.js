// Home Assistant over its REST API with a long-lived access token, as PhoneBox's HomeAssistant.cs. A panel only sees
// the entities its Home Assistant widgets list, and may only switch those whose widget allows it. The token never
// leaves the hub.
import { audit } from '../../security.js';
import { config, httpError, jsonBody, localOnly, opt, widgets } from './util.js';

let states = new Map();
let statesAt = 0;
let error = null;
let reading = null;

const haCfg = () => config().homeAssistant || {};
const haWidgets = () => widgets().filter((w) => w.type === 'ha');
export const entitiesOf = (w) => String(opt(w, 'entities') || '').split(/[,\n ;]+/).map((e) => e.trim()).filter((e) => e.includes('.'));

function base(url) {
  let u; try { u = new URL(String(url || '')); } catch { return null; }
  return u.protocol === 'http:' || u.protocol === 'https:' ? u.href.replace(/\/+$/, '') : null;
}
async function ha(method, path, body, cfg = haCfg()) {
  const root = base(cfg.url);
  if (!root) throw new Error('Check the Home Assistant address');
  return fetch(root + path, {
    method, signal: AbortSignal.timeout(10_000), redirect: 'error',
    headers: { Authorization: `Bearer ${cfg.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}
const message = (e) => (e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'Home Assistant did not answer' : e?.message || 'Home Assistant is unavailable');

async function read(allowed) {
  try {
    const res = await ha('GET', '/api/states');
    if (!res.ok) throw new Error(`Home Assistant answered ${res.status} ${res.statusText}`);
    const map = new Map();
    for (const e of await res.json()) {
      const id = e?.entity_id;
      if (!allowed.has(id)) continue;
      const a = e.attributes && typeof e.attributes === 'object' ? e.attributes : {};
      const s = (k) => (typeof a[k] === 'string' ? a[k] : null);
      map.set(id, { id, state: String(e.state ?? ''), name: s('friendly_name') || id, unit: s('unit_of_measurement'), deviceClass: s('device_class'), icon: s('icon'), changed: Date.parse(e.last_changed) || 0 });
    }
    states = map; error = null;
  } catch (e) { error = message(e); }
}

/** States of the requested entities (only those a widget uses), refreshed at most every 3 seconds. */
export async function statesOf(ids) {
  const cfg = haCfg();
  if (!String(cfg.url || '').trim() || !String(cfg.token || '').trim()) return { configured: false, error: 'Set up Home Assistant in Settings › General', entities: [] };
  const allowed = new Set(haWidgets().flatMap(entitiesOf));
  if (Date.now() - statesAt > 3000) {
    statesAt = Date.now();
    reading ??= read(allowed).finally(() => { reading = null; });
  }
  if (reading) await reading;
  const entities = ids.filter((id) => allowed.has(id)).map((id) => states.get(id) || { id, state: 'unknown', name: id, unit: null, deviceClass: null, icon: null, changed: 0 });
  return { configured: true, error, entities };
}

/** Switches an entity (toggle, press, run…) if a widget lists it with "Allow switching" on. Error message or null. */
export async function toggle(id, ctx) {
  if (!haWidgets().some((w) => opt(w, 'control') === true && entitiesOf(w).includes(id))) return "switching this entity is not allowed in the widget's settings";
  const domain = id.split('.')[0];
  const state = states.get(id)?.state || '';
  const svc = {
    light: ['homeassistant', 'toggle'], switch: ['homeassistant', 'toggle'], fan: ['homeassistant', 'toggle'], input_boolean: ['homeassistant', 'toggle'],
    automation: ['homeassistant', 'toggle'], siren: ['homeassistant', 'toggle'], humidifier: ['homeassistant', 'toggle'], group: ['homeassistant', 'toggle'],
    cover: ['cover', 'toggle'], media_player: ['media_player', 'media_play_pause'], scene: ['scene', 'turn_on'], script: ['script', 'turn_on'],
    button: ['button', 'press'], input_button: ['input_button', 'press'],
    lock: ['lock', state === 'locked' ? 'unlock' : 'lock'], vacuum: ['vacuum', state === 'cleaning' ? 'return_to_base' : 'start'],
  }[domain];
  if (!svc) return `${domain} entities cannot be switched`;
  try {
    const res = await ha('POST', `/api/services/${svc[0]}/${svc[1]}`, { entity_id: id });
    audit(ctx?.client || 'session', 'desk.ha.toggle', `${svc[0]}.${svc[1]} ${id} -> ${res.status}`, ctx?.ip);
    statesAt = 0; // show the new state on the next poll
    return res.ok ? null : `Home Assistant answered ${res.status}`;
  } catch (e) { return message(e); }
}

/** Settings › Test: checks an address and token (possibly unsaved). */
export async function test(url, token) {
  if (!base(url)) return 'Check the address (http:// or https://)';
  try {
    const res = await ha('GET', '/api/', null, { url, token });
    return res.ok ? 'Connected' : res.status === 401 ? 'The token was rejected' : `Home Assistant answered ${res.status}`;
  } catch (e) { return e?.name === 'TimeoutError' ? 'No answer (check the address)' : message(e); }
}

export const routes = [
  ['GET', /^\/ha\/states$/, async (req, res, m, url) => statesOf(String(url.searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean))],
  ['POST', /^\/ha\/toggle\/([A-Za-z0-9_]+\.[A-Za-z0-9_]+)$/, async (req, res, m, url, ctx) => {
    const e = await toggle(m[1], ctx);
    if (e) throw httpError(400, e);
    return { ok: true };
  }],
  ['POST', /^\/ha\/test$/, async (req, res, m, url, ctx, body) => {
    localOnly(ctx);
    const b = await jsonBody(req, body);
    return { result: await test(b.url || '', b.token || '') };
  }],
];
