// Device health cards and scheduling policies (Hub tab). Owner: the "health" worker.
//
// One card per device: gauges that are updated in place, plus an "Availability" editor. A card is created once and then
// only touched through its refs, so nothing is rebuilt under someone who is typing in the editor. While the form has
// unsaved edits ("dirty"), fresh policy data from the server does not overwrite it.
import { h, icon, clear, api, toast, busy, ago, duration, osName } from '../lib.js';

const CSS_HREF = '/css/health.css';
const POLL_MS = 3000;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SVGNS = 'http://www.w3.org/2000/svg';
const DEFAULTS = { enabled: true, onlyCharging: false, minBattery: 0, maxCpu: 100, maxTempC: 0, quiet: [], maxJobs: null };

function ensureStylesheet() {
  if (document.querySelector(`link[href="${CSS_HREF}"]`)) return;
  document.head.append(h('link', { rel: 'stylesheet', href: CSS_HREF }));
}
const svg = (tag, attrs) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
const isDefault = (p) => JSON.stringify({ ...DEFAULTS, ...p }) === JSON.stringify(DEFAULTS);
const num = (v) => typeof v === 'number' && Number.isFinite(v);

/** A labelled bar. Colour changes with how full it is; `set(null)` shows a dash. */
function gauge(label, cls) {
  const val = h('span', { class: 'hg-val' }, '–');
  const fill = h('span');
  const bar = h('div', { class: 'hg-bar', role: 'meter', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100 }, fill);
  const el = h('div', { class: `hg ${cls}` }, h('div', { class: 'hg-top' }, h('b', null, label), val), bar);
  return {
    el,
    set(pct, text) {
      const ok = num(pct);
      fill.style.width = ok ? `${Math.min(100, Math.max(0, pct))}%` : '0%';
      el.classList.toggle('hot', ok && pct >= 90);
      el.classList.toggle('warn', ok && pct >= 75 && pct < 90);
      if (ok) bar.setAttribute('aria-valuenow', String(Math.round(pct))); else bar.removeAttribute('aria-valuenow');
      val.textContent = text ?? (ok ? `${Math.round(pct)}%` : '–');
    },
  };
}

/** A tiny line chart of the last readings, drawn as an SVG path that is updated in place. */
function sparkline() {
  const area = svg('path', { class: 'area' }), line = svg('path', { class: 'line' });
  const el = svg('svg', { class: 'hc-spark', viewBox: '0 0 100 30', preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Recent CPU use' });
  el.append(area, line);
  return {
    el,
    set(values) {
      const v = values.filter(num);
      if (v.length < 2) { line.setAttribute('d', ''); area.setAttribute('d', ''); return; }
      const pts = v.map((y, i) => `${((i / (v.length - 1)) * 100).toFixed(1)} ${(29 - (Math.min(100, y) / 100) * 28).toFixed(1)}`);
      line.setAttribute('d', `M${pts.join(' L')}`);
      area.setAttribute('d', `M0 30 L${pts.join(' L')} L100 30 Z`);
    },
  };
}

const bolt = () => {
  const s = svg('svg', { class: 'hc-bolt', viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': 'true' });
  s.append(svg('path', { d: 'M13 2 4 14h6l-1 8 9-12h-6z' }));
  return s;
};

/** The editor for one device's policy. `onSaved(policy)` is called after the server accepted a save or reset. */
function policyEditor(dev, onSaved) {
  let dirty = false;
  let quiet = []; // draft quiet-hours windows
  const id = dev.id;
  const idp = `hp-${id.slice(0, 8)}`;

  const mark = () => { dirty = true; unsaved.hidden = false; };
  const enabled = h('input', { type: 'checkbox', 'aria-label': 'Allow jobs on this device' });
  const charging = h('input', { type: 'checkbox', 'aria-label': 'Only run jobs while charging' });
  const numInput = (label, min, max, extra = {}) => h('input', { class: 'input', type: 'number', min, max, step: 1, inputmode: 'numeric', 'aria-label': label, ...extra });
  const minBat = numInput('Minimum battery percent', 0, 100);
  const maxCpu = numInput('Pause above this CPU percent', 10, 100);
  const maxTemp = numInput('Pause above this temperature in degrees Celsius, 0 for off', 0, 110);
  const maxJobs = numInput('Most jobs at once, empty for no limit', 1, 64, { placeholder: 'No limit', id: `${idp}-jobs` });
  const quietList = h('div', { class: 'hc-quiet' });
  const unsaved = h('span', { class: 'unsaved', hidden: true }, 'Unsaved changes');

  const renderQuiet = () => {
    clear(quietList, quiet.map((w, i) => {
      const days = h('div', { class: 'hc-days', role: 'group', 'aria-label': `Days for quiet hours ${i + 1}` }, DAYS.map((d, n) => {
        const b = h('button', { type: 'button', class: 'hc-day', 'aria-pressed': w.days.includes(n) ? 'true' : 'false', 'aria-label': DAY_LONG[n] }, d);
        b.onclick = () => {
          w.days = w.days.includes(n) ? w.days.filter((x) => x !== n) : [...w.days, n].sort();
          b.setAttribute('aria-pressed', w.days.includes(n) ? 'true' : 'false'); mark();
        };
        return b;
      }));
      const from = h('input', { class: 'input', type: 'time', value: w.from, 'aria-label': `Quiet hours ${i + 1} start` });
      const to = h('input', { class: 'input', type: 'time', value: w.to, 'aria-label': `Quiet hours ${i + 1} end` });
      from.oninput = () => { w.from = from.value; mark(); };
      to.oninput = () => { w.to = to.value; mark(); };
      const del = h('button', { type: 'button', class: 'btn sm ghost', 'aria-label': `Remove quiet hours ${i + 1}` }, icon('trash-2', 'sm'), 'Remove');
      del.onclick = () => { quiet.splice(i, 1); renderQuiet(); mark(); };
      return h('div', { class: 'hc-q' }, days, h('div', { class: 'hc-times' }, 'From', from, 'to', to, del));
    }));
  };
  const addQuiet = h('button', { type: 'button', class: 'btn sm' }, icon('plus', 'sm'), 'Add quiet hours');
  addQuiet.onclick = () => { quiet.push({ days: [0, 1, 2, 3, 4, 5, 6], from: '22:00', to: '07:00' }); renderQuiet(); mark(); };

  const fill = (p) => {
    const v = { ...DEFAULTS, ...p };
    enabled.checked = v.enabled; charging.checked = v.onlyCharging;
    minBat.value = v.minBattery; maxCpu.value = v.maxCpu; maxTemp.value = v.maxTempC; maxJobs.value = v.maxJobs ?? '';
    quiet = (v.quiet || []).map((w) => ({ days: [...w.days], from: w.from, to: w.to }));
    renderQuiet(); dirty = false; unsaved.hidden = true;
  };
  const read = () => ({
    enabled: enabled.checked, onlyCharging: charging.checked, minBattery: Number(minBat.value), maxCpu: Number(maxCpu.value), maxTempC: Number(maxTemp.value),
    maxJobs: maxJobs.value.trim() === '' ? null : Number(maxJobs.value), quiet: quiet.map((w) => ({ days: w.days, from: w.from, to: w.to })),
  });

  const save = h('button', { type: 'button', class: 'btn primary sm' }, 'Save');
  save.onclick = busy(save, async () => {
    const p = await api('/api/hub/policy', { worker: id, policy: read() });
    fill(p); onSaved(p); toast('Availability saved.');
  });
  const reset = h('button', { type: 'button', class: 'btn sm' }, icon('rotate-ccw', 'sm'), 'Reset');
  reset.onclick = busy(reset, async () => {
    const p = await api('/api/hub/policy/reset', { worker: id });
    fill(p); onSaved(p); toast('Back to the defaults.');
  });

  const row = (label, control, hint, forId) => h('div', { class: 'hc-row' }, h('label', { class: 'lbl', for: forId }, label), control, hint && h('span', { class: 'hint' }, hint));
  const form = h('div', { class: 'hc-form' },
    h('label', { class: 'switch' }, enabled, 'Allow jobs on this device'),
    h('label', { class: 'switch' }, charging, 'Only while charging'),
    h('div', { class: 'hc-row' }, h('span', { class: 'lbl' }, 'Pause new jobs when…'),
      h('div', { class: 'hc-num' }, 'battery is below', minBat, h('span', null, '%')),
      h('div', { class: 'hc-num' }, 'CPU is above', maxCpu, h('span', null, '% (100 = never)')),
      h('div', { class: 'hc-num' }, 'it is hotter than', maxTemp, h('span', null, '°C (0 = never)')),
      h('span', { class: 'hint' }, 'A job that is already running is never stopped by these rules. The CPU rule looks at the last few readings, not one spike.')),
    row('Most jobs at once', maxJobs, 'Leave empty for no limit.', maxJobs.id),
    h('div', { class: 'hc-row' }, h('span', { class: 'lbl', id: `${idp}-q` }, 'Quiet hours'),
      h('span', { class: 'hint' }, 'No new jobs start in these windows. A window can run past midnight. Times use the hub PC’s clock.'), quietList, h('div', null, addQuiet)),
    h('div', { class: 'hc-actions' }, save, reset, unsaved));
  form.addEventListener('input', (e) => { if (e.target.closest('.hc-quiet') === null) mark(); }); // quiet rows mark themselves
  form.addEventListener('change', (e) => { if (e.target.closest('.hc-quiet') === null) mark(); });
  fill(dev.policy);

  return {
    el: form,
    /** New data from the server: only applied while nothing here has been edited. */
    sync(policy) { if (!dirty) fill(policy); },
    get dirty() { return dirty; },
  };
}

function deviceCard(dev) {
  const dot = h('span', { class: 'dot off' });
  const name = h('span', { class: 'hc-name' });
  const plat = h('span', { class: 'badge hc-plat' });
  const badge = h('span', { class: 'badge' });
  const why = h('span', { class: 'why' });
  const state = h('div', { class: 'hc-state', role: 'status' }, badge, why);

  const cpu = gauge('CPU', 'cpu'), mem = gauge('Memory', 'mem'), gpu = gauge('GPU', 'gpu'), disk = gauge('Disk', 'disk');
  gpu.el.hidden = true;
  const gauges = h('div', { class: 'hc-gauges' }, cpu.el, mem.el, gpu.el, disk.el);
  const facts = h('div', { class: 'hc-facts' });
  const spark = sparkline();
  const sparkNote = h('small');
  const sparkWrap = h('div', { class: 'hc-spark-wrap' }, spark.el, sparkNote);
  const none = h('p', { class: 'hc-none' });
  const summaryNote = h('span', { class: 'custom' });
  const editor = policyEditor(dev, (p) => { summaryNote.textContent = isDefault(p) ? '' : '· custom rules'; });
  const details = h('details', { class: 'hc-edit' }, h('summary', null, 'Availability', summaryNote), editor.el);

  const root = h('article', { class: 'hc-card', 'aria-label': `Health of ${dev.name}` },
    h('div', { class: 'hc-head' }, dot, name, plat), state, none, gauges, facts, sparkWrap, details);

  const chip = (...kids) => h('span', { class: 'chip' }, ...kids);

  function update(d) {
    name.textContent = d.name; name.title = d.name;
    dot.className = `dot ${d.online ? 'on' : 'off'}`;
    dot.setAttribute('title', d.online ? 'Online' : 'Offline');
    plat.textContent = d.local ? 'This PC' : osName({ win32: 'windows', darwin: 'macos' }[d.platform] || d.platform || '');
    plat.hidden = !plat.textContent;
    root.classList.toggle('offline', !d.online);
    summaryNote.textContent = isDefault(d.policy) ? '' : '· custom rules';

    // the badge: Offline, Available, or Paused with the reason
    const g = d.gate || { ok: true };
    const st = !d.online ? 'off' : g.ok ? 'ok' : 'paused';
    state.className = `hc-state ${st}`;
    badge.textContent = !d.online ? 'Offline' : g.ok ? 'Available' : 'Paused';
    why.textContent = !d.online ? (d.healthAgeS != null ? `Last report ${ago(Date.now() - d.healthAgeS * 1000)}.` : 'It will show up here when it connects.') : g.ok ? '' : g.why;

    const hl = d.health;
    none.hidden = !!hl;
    none.textContent = hl ? '' : d.online ? 'No health report yet. Devices running an older worker don’t send one; update the worker there to see it.' : '';
    gauges.hidden = facts.hidden = sparkWrap.hidden = !hl;
    if (hl) {
      cpu.set(hl.cpu);
      mem.set(hl.mem?.usedPct, hl.mem?.usedPct != null ? `${Math.round(hl.mem.usedPct)}%${hl.mem.totalGb ? ` of ${hl.mem.totalGb.toFixed(hl.mem.totalGb >= 10 ? 0 : 1)} GB` : ''}` : '–');
      const g0 = hl.gpus?.[0];
      gpu.el.hidden = !g0;
      if (g0) {
        const vram = g0.memTotalMb ? ` · ${(g0.memUsedMb / 1024).toFixed(1)}/${(g0.memTotalMb / 1024).toFixed(0)} GB` : '';
        gpu.set(g0.util, `${num(g0.util) ? Math.round(g0.util) + '%' : '–'}${vram}${hl.gpus.length > 1 ? ` (+${hl.gpus.length - 1} more)` : ''}`);
        gpu.el.title = g0.name;
      }
      const dk = hl.disk;
      disk.set(dk?.totalGb ? 100 * (1 - dk.freeGb / dk.totalGb) : null, dk?.totalGb ? `${Math.round(dk.freeGb)} GB free` : '–');

      const b = hl.battery, t = hl.temps;
      clear(facts,
        chip(b ? [`Battery ${b.percent}%`, b.charging === true && bolt(), b.charging === true ? 'charging' : b.charging === false ? 'on battery' : ''] : 'No battery'),
        chip(t ? [t.cpu != null && `CPU ${Math.round(t.cpu)} °C`, t.gpu != null && `GPU ${Math.round(t.gpu)} °C`].filter(Boolean).join(' · ') : 'Temperature unavailable'),
        hl.uptimeS != null && chip(`Up ${duration(hl.uptimeS)}`));
      spark.set((d.history || []).map((s) => s.cpu));
      sparkNote.textContent = 'CPU over the last couple of minutes';
    }
    editor.sync(d.policy);
  }
  update(dev);
  return { el: root, update, editor };
}

/** { el, update(st), destroy() } - st is the /api/hub/status payload. */
export function createHealth({ getState, refreshAll, only = null }) {
  // `only`: show just that device's card (used by a device sheet); the panel heading is then left out.
  ensureStylesheet();
  const cards = new Map(); // device id -> card
  const list = h('div', { class: 'hc-grid' });
  const empty = h('div', { class: 'hc-empty' }, h('div', { class: 'notice' }, icon('circle-alert'), h('div', { class: 'grow' },
    h('strong', null, 'No devices yet'), h('span', null, 'Add a device below. Once it connects, its CPU, memory, battery and temperature show up here.'))));
  const errorBox = h('div', { class: 'hc-empty', hidden: true }, h('div', { class: 'notice warn', role: 'alert' }, icon('circle-alert'), h('div', { class: 'grow' }, 'Can’t load device health right now. It will retry.')));
  const el = h('section', { class: 'panel', 'aria-labelledby': 'health-h' },
    !only && h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'health-h' }, 'Device health'),
      h('p', null, 'How each device is doing, and when it is allowed to take jobs.'))),
    errorBox, empty, list);
  empty.hidden = true;

  let alive = true, loading = false, lastLoad = 0, loaded = false;

  function render(devices) {
    empty.hidden = devices.length > 0;
    const seen = new Set();
    for (const d of devices) {
      seen.add(d.id);
      const c = cards.get(d.id);
      if (c) c.update(d);
      else { const nc = deviceCard(d); cards.set(d.id, nc); list.append(nc.el); }
    }
    for (const [id, c] of cards) if (!seen.has(id)) { c.el.remove(); cards.delete(id); }
    // keep the server's order, but only touch the DOM when it actually differs (moving a node would drop focus)
    const want = devices.map((d) => cards.get(d.id).el);
    if (want.some((e, i) => list.children[i] !== e)) list.append(...want);
  }

  async function load() {
    if (!alive || loading) return;
    loading = true; lastLoad = Date.now();
    try {
      const r = await api('/api/hub/health');
      if (!alive) return;
      loaded = true; errorBox.hidden = true;
      render((Array.isArray(r.devices) ? r.devices : []).filter((d) => !only || d.id === only));
    } catch { if (alive) errorBox.hidden = loaded; } // complain only while there is nothing to show; later blips just keep the last data
    finally { loading = false; }
  }
  const visible = () => el.isConnected && document.visibilityState === 'visible';
  const timer = setInterval(() => { if (visible()) load(); }, POLL_MS);
  const onVis = () => { if (visible() && Date.now() - lastLoad > 1000) load(); };
  document.addEventListener('visibilitychange', onVis);
  load();

  return {
    el,
    /** The Hub refreshes its own status now and then; use that as a nudge (a new device appears without waiting). */
    update() { if (visible() && Date.now() - lastLoad > 1500) load(); },
    destroy() { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVis); },
  };
}
