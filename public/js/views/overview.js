// Overview: the cockpit's home. Vital signs of this computer, one live row per device, what is running, what needs a look.
import { h, icon, clear, api, bytes, rate, pct, ago, clock, osName } from '../lib.js';
import { live } from '../state.js';
import { fleet } from '../fleet.js';
import { spark } from '../spark.js';
import { inspectDevice, inspectJob, inspectRun } from '../inspectors.js';
import { inspecting } from '../inspector.js';
import { gpuShortName } from '../gpu.js';

const tone = (v, warn = 75, bad = 90) => (v == null ? '' : v >= bad ? 'bad' : v >= warn ? 'warn' : '');
const POINTS = 90;

export function mount(main) {
  const offs = [];
  let alive = true;
  let runs = [];
  let audit = [];

  // ---------- vitals ----------
  const tile = (id, label, color, max) => {
    const v = h('div', { class: 'vital-v' }, '–');
    const sub = h('div', { class: 'vital-sub' }, ' ');
    const sp = spark({ color, max, label: `${label} over the last minutes`, height: 28 });
    const el = h('a', { class: 'vital', href: '#/live', 'data-id': id, 'aria-label': `${label}: open Live` },
      h('div', { class: 'vital-top' }, h('span', { class: 'vital-k' }, label), sub), v, sp.el);
    return { el, v, sub, sp };
  };
  const t = { cpu: tile('cpu', 'CPU', '--cpu', 100), gpu: tile('gpu', 'GPU', '--gpu-a', 100), mem: tile('mem', 'Memory', '--mem', 100), net: tile('net', 'Network', '--down', null), bat: tile('bat', 'Power', '--up', 100) };
  t.gpu.el.hidden = true; t.bat.el.hidden = true;
  t.mem.el.href = '#/processes';
  const vitals = h('section', { class: 'vitals', 'aria-label': 'Vital signs of this computer' }, Object.values(t).map((x) => x.el));

  const num = (el, big, unit) => clear(el, big, unit && h('small', null, unit));
  function paintVitals(s) {
    if (!s) return;
    const pts = live.points.slice(-POINTS);
    num(t.cpu.v, String(Math.round(s.cpu)), '%'); t.cpu.v.dataset.tone = tone(s.cpu);
    clear(t.cpu.sub, `${s.cores} threads${s.temps?.cpu != null ? ` · ${Math.round(s.temps.cpu)} °C` : ''}`);
    t.cpu.sp.set(pts.map((p) => p[1]));
    const g = s.gpus?.[0];
    t.gpu.el.hidden = !g;
    if (g) {
      num(t.gpu.v, String(Math.round(g.util || 0)), '%'); t.gpu.v.dataset.tone = tone(g.util);
      clear(t.gpu.sub, `${gpuShortName(g.name)}${g.temp != null ? ` · ${Math.round(g.temp)} °C` : ''}`);
      t.gpu.sp.set(pts.map((p) => p[7]?.[0] ?? null));
    }
    const mp = (s.mem.used / s.mem.total) * 100;
    num(t.mem.v, String(Math.round(mp)), '%'); t.mem.v.dataset.tone = tone(mp, 80, 92);
    clear(t.mem.sub, `${bytes(s.mem.used)} of ${bytes(s.mem.total)}`);
    t.mem.sp.set(pts.map((p) => (p[2] / s.mem.total) * 100));
    clear(t.net.v, h('span', { class: 'v-line' }, h('i', null, '↓'), rate(s.net.rx)), h('span', { class: 'v-line' }, h('i', null, '↑'), rate(s.net.tx)));
    t.net.v.classList.add('pair');
    clear(t.net.sub, 'Excludes the Tailscale tunnel');
    t.net.sp.set(pts.map((p) => p[3]));
    const b = s.battery;
    t.bat.el.hidden = !(b && b.percent != null);
    if (b && b.percent != null) {
      const charging = [6, 7, 8, 9].includes(b.status) || b.status === 2;
      num(t.bat.v, String(b.percent), '%'); t.bat.v.dataset.tone = !charging && b.percent < 10 ? 'bad' : !charging && b.percent < 20 ? 'warn' : '';
      clear(t.bat.sub, `${s.power ? (s.power.onAc ? 'Plugged in' : 'On battery') : charging ? 'Plugged in' : 'On battery'}${s.power?.mode ? ` · ${s.power.mode}` : ''}`);
      t.bat.sp.set([]);
    }
  }

  // ---------- devices ----------
  const rowsBox = h('div', { class: 'dt-body', role: 'rowgroup' });
  const cells = new Map(); // row id -> { el, set(r) }
  const head = h('div', { class: 'dt-head dt-grid', role: 'row' },
    h('span', { 'aria-hidden': 'true' }),
    ['Device', 'CPU', 'GPU', 'Memory', 'Power', 'Link', 'Jobs', 'Seen'].map((c, i) => h('span', { role: 'columnheader', class: `dt-h dt-c${i}` }, c)));
  const devSub = h('p');
  const devPanel = h('section', { class: 'panel', 'aria-labelledby': 'ov-dev' },
    h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'ov-dev' }, 'Devices'), devSub),
      h('a', { class: 'btn sm ghost', href: '#/devices' }, 'All devices', icon('chevron-right', 'sm'))),
    h('div', { class: 'dt', role: 'table', 'aria-label': 'Devices' }, head, rowsBox));

  const meterCell = (cls) => {
    const val = h('span', { class: 'mc-v' }, '–');
    const fill = h('i');
    const el = h('span', { class: `dt-cell mc ${cls}`, role: 'cell' }, val, h('span', { class: 'mc-bar', 'aria-hidden': 'true' }, fill));
    return { el, set(v, text, tn) { val.textContent = v == null ? '–' : text ?? pct(v); fill.style.width = v == null ? '0%' : `${Math.min(100, v)}%`; el.dataset.tone = v == null ? '' : tn ?? tone(v); el.dataset.empty = v == null ? '1' : ''; } };
  };

  function makeRow(r) {
    const dot = h('span', { class: 'dot' });
    const nameEl = h('span', { class: 'dn-name' });
    const badges = h('span', { class: 'dn-badges' });
    const sysEl = h('span', { class: 'dn-sys' });
    const ic = h('span', { class: 'dn-ic' });
    const dev = h('span', { class: 'dt-cell dt-dev', role: 'cell' }, ic, h('span', { class: 'dn' }, h('span', { class: 'dn-top' }, nameEl, badges), sysEl));
    const cpu = meterCell('c-cpu'), gpu = meterCell('c-gpu'), mem = meterCell('c-mem');
    const power = h('span', { class: 'dt-cell dt-power', role: 'cell' });
    const link = h('span', { class: 'dt-cell dt-link', role: 'cell' });
    const jobs = h('span', { class: 'dt-cell dt-jobs', role: 'cell' });
    const seen = h('span', { class: 'dt-cell dt-seen', role: 'cell' });
    const el = h('div', { class: 'dt-row dt-grid', role: 'row', tabindex: '0', 'data-id': r.id },
      h('span', { class: 'dt-status', role: 'cell' }, dot), dev, cpu.el, gpu.el, mem.el, power, link, jobs, seen);
    const open = () => inspectDevice(rowIdOf(el));
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    return {
      el,
      set(r) {
        el.dataset.id = r.id;
        el.dataset.online = r.online ? '1' : '0';
        el.setAttribute('aria-label', `${r.name}, ${r.online ? 'online' : 'offline'}. Press Enter for details.`);
        dot.className = `dot ${r.gate ? 'warn' : r.online ? 'on' : 'off'}`;
        clear(ic, icon(r.kind));
        nameEl.textContent = r.name;
        clear(badges, r.self && h('span', { class: 'badge', title: 'This computer runs Tethernet and the hub' }, 'Hub'), r.you && h('span', { class: 'badge' }, 'This browser'), r.gate && h('span', { class: 'badge warn', title: r.gate }, 'Paused'));
        sysEl.textContent = [osName(r.os), r.ip].filter(Boolean).join(' · ');
        cpu.set(r.online ? r.cpu : null); gpu.set(r.online ? r.gpu : null); mem.set(r.online ? r.mem : null, undefined, tone(r.mem, 80, 92));
        const b = r.battery, parts = [];
        if (b && r.online) parts.push(h('span', { class: `pw ${!b.charging && b.percent < 20 ? 'warn' : ''}` }, icon(b.charging ? 'battery-charging' : b.percent < 20 ? 'battery-low' : 'battery', 'sm'), `${b.percent}%`));
        if (r.temp != null && r.online) parts.push(h('span', { class: `pw ${r.temp >= 90 ? 'bad' : r.temp >= 80 ? 'warn' : ''}` }, `${Math.round(r.temp)}°`));
        clear(power, parts.length ? parts : h('span', { class: 'muted' }, '–'));
        link.textContent = r.online ? r.conn || '–' : '–';
        clear(jobs, r.worker ? (r.running ? h('span', { class: 'jr' }, r.running, ' running') : h('span', { class: 'muted' }, r.online ? 'idle' : '–')) : h('span', { class: 'muted' }, '–'));
        clear(seen, r.online ? (r.location?.label ? h('span', { class: 'seen-loc', title: r.location.label }, icon('map-pin', 'sm'), r.location.label) : h('span', { class: 'muted' }, 'now')) : h('span', { class: 'muted' }, r.lastSeen ? ago(r.lastSeen) : 'never'));
      },
    };
  }
  const rowIdOf = (el) => el.dataset.id;

  function paintDevices() {
    const rows = fleet.rows();
    if (!fleet.loaded.devices && !fleet.loaded.hub && !rows.length) { clear(rowsBox, h('div', { class: 'empty' }, icon('loader-circle', 'lg spin'), h('p', null, 'Looking for your devices…'))); return; }
    const online = rows.filter((r) => r.online).length;
    const d = fleet.devices;
    clear(devSub, d && !d.ok ? (d.error || `Tailscale is ${d.state}`) : `${rows.length} ${rows.length === 1 ? 'device' : 'devices'}${d?.tailnet ? ` on ${d.tailnet}` : ''} · ${online} online`);
    if (!rows.length) { clear(rowsBox, h('div', { class: 'empty' }, icon('radio-tower', 'lg'), h('strong', null, 'No devices yet'), h('p', null, 'Sign this computer in to Tailscale and its devices show up here.'))); cells.clear(); return; }
    rowsBox.querySelector('.empty')?.remove();
    const ids = new Set(rows.map((r) => r.id));
    for (const [id, c] of cells) if (!ids.has(id)) { c.el.remove(); cells.delete(id); }
    let prev = null;
    for (const r of rows) {
      let c = cells.get(r.id);
      if (!c) { c = makeRow(r); cells.set(r.id, c); }
      c.set(r);
      if (prev ? prev.nextSibling !== c.el : rowsBox.firstChild !== c.el) rowsBox.insertBefore(c.el, prev ? prev.nextSibling : rowsBox.firstChild);
      prev = c.el;
    }
    markSelected();
  }
  function markSelected() {
    const k = inspecting();
    for (const [id, c] of cells) c.el.setAttribute('aria-selected', String(k === `dev:${id}`));
  }

  // ---------- running now / attention / activity ----------
  const runningBox = h('div', { class: 'list' });
  const attnBox = h('div', { class: 'list' });
  const actBox = h('div', { class: 'list' });
  const panel = (id, title, sub, body, link) => h('section', { class: 'panel', 'aria-labelledby': id },
    h('div', { class: 'panel-head' }, h('div', null, h('h2', { id }, title), sub && h('p', null, sub)), link), body);
  const runPanel = panel('ov-run', 'Running now', 'Jobs and training runs. Pick one to see its output.', runningBox,
    h('a', { class: 'btn sm ghost', href: '#/hub' }, 'Work', icon('chevron-right', 'sm')));
  const attnPanel = panel('ov-attn', 'Needs a look', null, attnBox);
  const actPanel = panel('ov-act', 'Recent activity', 'Sign-ins, launches and actions.', actBox,
    h('a', { class: 'btn sm ghost', href: '#/security' }, 'Security log', icon('chevron-right', 'sm')));

  const row = (ic, title, subtitle, pill, onClick, href) => {
    const body = [icon(ic, 'sm'), h('span', { class: 'txt' }, h('strong', null, title), subtitle && h('span', null, subtitle)), pill];
    return h('div', { class: 'list-row compact' }, href
      ? h('a', { class: 'main-btn', href, style: { textDecoration: 'none', color: 'inherit' } }, ...body)
      : h('button', { class: 'main-btn', type: 'button', onclick: onClick }, ...body));
  };
  const pill = (t, label) => h('span', { class: `pill ${t}` }, h('span', { class: 'pdot' }), label);

  function paintRunning() {
    const jobs = (fleet.hub?.jobs || []).filter((j) => ['running', 'queued', 'cancelling'].includes(j.status));
    const wname = (id) => fleet.hub?.workers.find((w) => w.id === id)?.name;
    const liveRuns = runs.filter((r) => !['done', 'failed', 'cancelled'].includes(r.status));
    const items = [
      ...liveRuns.map((r) => row('workflow', r.name, `Training · ${r.devices.map((d) => d.name).join(', ')}`, pill('busy', r.status === 'waiting' ? 'Waiting' : 'Running'), () => inspectRun(r.id))),
      ...jobs.map((j) => row('play', j.title, `${wname(j.worker_id || j.target) || 'Any device'} · ${ago(j.created)}`, pill(j.status === 'queued' ? 'idle' : 'busy', j.status === 'queued' ? 'Queued' : j.status === 'cancelling' ? 'Stopping' : 'Running'), () => inspectJob(j.id, j))),
    ];
    clear(runningBox, items.length ? items : h('div', { class: 'empty slim' }, icon('check', 'lg'), h('strong', null, 'Nothing is running'), h('p', null, 'Start a job from the command bar (Ctrl K) or the Work place.')));
  }

  function paintAttention() {
    const items = [];
    const rows = fleet.rows();
    const d = fleet.devices;
    if (d && !d.ok) items.push(row('radio-tower', 'Tailscale isn’t connected', d.error || `State: ${d.state}`, pill('warn', 'Check'), null, '#/devices'));
    for (const r of rows) {
      if (r.self && r.battery && !r.battery.charging && r.battery.percent < 20) items.push(row('battery-low', `${r.name} battery is low`, `${r.battery.percent}% and not charging`, pill(r.battery.percent < 10 ? 'bad' : 'warn', `${r.battery.percent}%`), () => inspectDevice(r.id)));
      if (r.temp != null && r.temp >= 85 && r.online) items.push(row('thermometer', `${r.name} is running hot`, `Hottest sensor ${Math.round(r.temp)} °C`, pill(r.temp >= 95 ? 'bad' : 'warn', `${Math.round(r.temp)}°`), () => inspectDevice(r.id)));
      if (r.gate && r.online) items.push(row('circle-alert', `${r.name} is paused`, r.gate, pill('warn', 'Paused'), null, '#/hub/health'));
    }
    for (const x of d?.devices || []) {
      if (!x.keyExpiry) continue;
      const days = Math.round((new Date(x.keyExpiry) - Date.now()) / 86_400_000);
      if (days <= 14) items.push(row('key-round', `${x.name}’s Tailscale key ${days <= 0 ? 'has expired' : `expires in ${days} days`}`, 'Renew it in the Tailscale admin page', pill(days <= 3 ? 'bad' : 'warn', days <= 0 ? 'Expired' : `${days} d`), null, '#/devices'));
    }
    const c = fleet.jobCounts();
    if (c.failed) items.push(row('triangle-alert', `${c.failed} ${c.failed === 1 ? 'job has' : 'jobs have'} failed`, 'Open Work to read the output', pill('bad', 'Failed'), null, '#/hub'));
    if (fleet.requests) items.push(row('users', `${fleet.requests} friend ${fleet.requests === 1 ? 'request' : 'requests'} waiting`, 'A friend wants to look at something', pill('warn', 'Answer'), null, '#/friends'));
    if (fleet.hub?.mode === 'standby' && fleet.hub.active) items.push(row('triangle-alert', 'A standby hub took over', 'The primary hub isn’t reachable', pill('warn', 'Standby'), null, '#/hub'));
    clear(attnBox, items.length ? items : h('div', { class: 'empty slim' }, icon('check', 'lg'), h('strong', null, 'All clear'), h('p', null, 'Nothing needs your attention.')));
  }

  function paintActivity() {
    clear(actBox, audit.length ? audit.slice(0, 7).map((e) => row('scroll-text', e.action, [e.detail, clock(e.ts, true)].filter(Boolean).join(' · '), null, null, '#/security')) : h('div', { class: 'empty slim' }, h('p', null, 'Nothing yet.')));
  }

  async function loadSide() {
    try { runs = (await api('/api/training')).runs || []; } catch { runs = []; }
    try { audit = (await api('/api/security/audit?limit=8')).events || []; } catch { /* leave as is */ }
    if (!alive) return;
    paintRunning(); paintActivity();
  }

  const sub = h('div', { class: 'sub' });
  function paintHead() {
    const rows = fleet.rows(), c = fleet.jobCounts();
    clear(sub, h('span', null, `${rows.filter((r) => r.online).length} of ${rows.length} devices online`), h('span', null, c.running ? `${c.running} ${c.running === 1 ? 'job' : 'jobs'} running` : 'No jobs running'), live.system && h('span', null, `${live.system.hostname} · up ${Math.floor((live.latest?.uptime ?? live.system.uptime) / 3600)} h`));
  }
  const jobBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => { sessionStorage.setItem('tether.focusJob', '1'); location.hash = '#/hub'; } }, icon('play'), 'Run a job');

  main.append(h('div', { class: 'view overview' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'Overview'), sub), h('div', { class: 'actions' }, jobBtn)),
    vitals, devPanel,
    h('div', { class: 'ov-cols' }, runPanel, attnPanel, actPanel)));

  const repaint = () => { paintDevices(); paintHead(); paintAttention(); paintRunning(); };
  offs.push(fleet.on(repaint));
  offs.push(live.on('tick', (s) => { paintVitals(s); paintDevices(); }));
  offs.push(live.on('reset', () => paintVitals(live.latest)));
  const selTimer = setInterval(markSelected, 600);
  paintVitals(live.latest); repaint(); loadSide();
  const timer = setInterval(() => { if (!document.hidden) loadSide(); }, 5000);
  return () => { alive = false; clearInterval(timer); clearInterval(selTimer); offs.forEach((f) => f()); };
}
