import { h, icon, clear, api, toast, busy, busyNow, bytes, rate, pct, duration, clock, copyText } from '../lib.js';
import { live } from '../state.js';
import { chart } from '../charts.js';
import { appIcon, loadAppIcons } from '../appicons.js';
import { dotText } from '../dotmatrix.js';
import { gpuColor, gpuShortName, gpuKind, engineLine, gpuMemory, sensorLine, memText } from '../gpu.js';

const SORTS = [['cpu', 'CPU'], ['mem', 'Memory'], ['gpu', 'GPU']];

const SHOW = 10;

export function mount(main) {
  const offs = [];
  const charts = [];
  let sortBy = 'cpu';
  let showAll = false;
  const expanded = new Set();
  const confirming = new Map(); // pid -> 'force'
  let hovering = false;

  // ---- header ----
  const title = h('h1', null, live.system?.hostname || 'Laptop');
  const sub = h('div', { class: 'sub' });
  const modes = h('div', { class: 'modes', 'aria-label': 'Power and cooling modes' });
  const powerBox = h('div', { class: 'power-box', hidden: true });
  const powerBtn = h('button', { class: 'chip chip-btn', 'aria-expanded': 'false', onclick: () => togglePower() }, icon('settings', 'sm'), 'Change');
  let modesKey = '';
  const screenBtn = h('button', { class: 'btn' }, icon('monitor-off'), 'Screen off');
  screenBtn.onclick = busy(screenBtn, async () => { await api('/api/screen-off', {}); toast(`${live.system?.hostname || 'Laptop'}’s screen is off. Move its mouse to wake it.`); });
  const lockBtn = h('button', { class: 'btn primary' }, icon('lock'), 'Lock laptop');
  lockBtn.onclick = busy(lockBtn, async () => { await api('/api/lock', {}); toast(`${live.system?.hostname || 'Laptop'} is locked`); });

  // ---- performance rows ----
  const rows = {
    cpu: perfRow('CPU', '--cpu'),
    mem: perfRow('Memory', '--mem'),
    net: perfRow('Network', null),
    disk: perfRow('Disk', null),
  };
  rows.net.value.classList.add('pair');
  rows.disk.value.classList.add('pair');

  const timeFormat = (t) => new Date(t * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  const memTotal = () => live.latest?.mem.total || live.system?.memTotal || 1;

  charts.push(chart(rows.cpu.chart, cols([1]), [{ label: 'CPU', color: '--cpu' }], { max: 100, format: (v) => pct(v), timeFormat }));
  charts.push(chart(rows.mem.chart, cols([2]), [{ label: 'Memory', color: '--mem' }], { max: 100, format: (v) => pct(v), timeFormat }));
  charts.push(chart(rows.net.chart, cols([3, 4]), [{ label: 'Download', color: '--down' }, { label: 'Upload', color: '--up', fill: false }], { minMax: 50 * 1024, format: (v) => rate(v), timeFormat }));
  charts.push(chart(rows.disk.chart, cols([5, 6]), [{ label: 'Read', color: '--dread' }, { label: 'Write', color: '--dwrite', fill: false }], { minMax: 1024 * 1024, format: (v) => rate(v), timeFormat }));

  function cols(idx) {
    const p = live.points;
    const out = [p.map((x) => x[0] / 1000)];
    for (const i of idx) out.push(p.map((x) => (i === 2 ? (x[2] / memTotal()) * 100 : x[i])));
    return out;
  }

  // Fans: one bar per fan. Windows often hides fan speeds, so this explains what is missing instead of staying blank.
  const fanValue = h('div', { class: 'perf-value' }, '–');
  const fanDetail = h('div', { class: 'perf-detail' });
  const fanList = h('div', { class: 'fan-list' });
  const fanRow = h('div', { class: 'perf-row', hidden: true },
    h('div', { class: 'perf-label' }, h('div', { class: 'name' }, icon('fan', 'sm'), 'Fans'), fanValue, fanDetail), fanList);
  const perfPanel = h('section', { class: 'panel', 'aria-label': 'Performance' }, rows.cpu.el, rows.mem.el, rows.net.el, rows.disk.el, fanRow);

  async function loadFans() {
    let d;
    try { d = (await api('/api/fans')).devices.find((x) => x.local); } catch { return; }
    if (!d?.fans) { fanRow.hidden = true; return; }
    fanRow.hidden = false;
    const f = d.fans;
    if (!f.list.length) {
      fanValue.textContent = 'Not available';
      fanValue._dm = null;
      clear(fanDetail, f.hint || 'This device doesn’t report fan speeds.');
      clear(fanList);
      return;
    }
    const top = Math.max(...f.list.map((x) => x.rpm));
    setValue(fanValue, String(top));
    fanValue.querySelector('small').textContent = 'RPM';
    clear(fanDetail, f.list.length === 1 ? f.list[0].name : `${f.list.length} fans · fastest shown`, f.source && h('div', null, `via ${f.source}`));
    const scale = Math.max(6000, top);
    clear(fanList, f.list.map((x) => h('div', { class: 'fan' },
      h('span', { class: 'fn' }, x.name), h('span', { class: 'fv' }, x.rpm ? `${x.rpm.toLocaleString()} RPM` : 'Stopped'),
      h('div', { class: 'meter', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': scale, 'aria-valuenow': x.rpm, 'aria-label': `${x.name} speed` }, h('i', { style: { width: `${Math.min(100, (x.rpm / scale) * 100)}%` } })))));
  }
  loadFans();
  const fanTimer = setInterval(() => { if (!document.hidden) loadFans(); }, 4000);

  // One row per GPU, created once the laptop reports its adapters.
  let gpuRows = [];
  function ensureGpuRows(s) {
    const gpus = s?.gpus || [];
    if (gpus.length === gpuRows.length && gpus.every((g, i) => gpuRows[i].name === g.name)) return;
    for (const r of gpuRows) { r.chart.destroy(); r.row.el.remove(); }
    gpuRows = gpus.map((g, i) => {
      const row = perfRow(gpuShortName(g.name), gpuColor(i));
      row.el.querySelector('.name').append(h('span', { class: 'badge' }, gpuKind(g)));
      perfPanel.append(row.el);
      const c = chart(row.chart, gpuCols(i), [{ label: gpuShortName(g.name), color: gpuColor(i) }], { max: 100, format: (v) => pct(v), timeFormat });
      return { name: g.name, row, chart: c };
    });
  }
  const gpuCols = (i) => [live.points.map((x) => x[0] / 1000), live.points.map((x) => x[7]?.[i] ?? null)];

  // ---- apps table ----
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Sort apps by' });
  const segBtns = SORTS.map(([k, label]) => h('button', {
    'aria-pressed': String(k === sortBy),
    onclick: () => { sortBy = k; segBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(SORTS[i][0] === k))); renderApps(true); },
  }, label));
  seg.append(...segBtns);
  const paused = h('span', { class: 'muted', style: { fontSize: '12.5px' }, hidden: true }, 'Paused while you point');
  const tbody = h('tbody');
  const more = h('div', { class: 'more', hidden: true });
  const appsPanel = h('section', { class: 'panel', 'aria-labelledby': 'apps-h' },
    h('div', { class: 'panel-head' },
      h('div', null, h('h2', { id: 'apps-h' }, 'Apps using resources'), h('p', null, 'Tap an app to see its processes.')),
      h('div', { style: { display: 'flex', gap: '12px', alignItems: 'center' } }, paused, seg),
    ),
    h('div', { style: { overflowX: 'auto' } },
      h('table', { class: 'table live-apps' },
        h('colgroup', null, h('col'), h('col', { class: 'c' }), h('col', { class: 'm' }), h('col', { class: 'g' })),
        h('thead', null, h('tr', null, h('th', null, 'App'), h('th', { class: 'r' }, 'CPU'), h('th', { class: 'r' }, 'Memory'), h('th', { class: 'r' }, 'GPU'))),
        tbody)),
    more,
  );
  // The table rebuilds every tick; hold it still while someone is pointing at, tapping or tabbing through it,
  // so a tap never lands on a row that was just replaced.
  let quietUntil = 0;
  const hold = () => { quietUntil = Date.now() + 4000; };
  appsPanel.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hovering = true; paused.hidden = false; } });
  appsPanel.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { hovering = false; paused.hidden = true; renderApps(true); } });
  appsPanel.addEventListener('pointerdown', hold);
  appsPanel.addEventListener('focusin', hold);
  appsPanel.addEventListener('keydown', hold);

  const view = h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, title, sub, modes, powerBox), h('div', { class: 'actions' }, screenBtn, lockBtn)),
    perfPanel, appsPanel,
  );
  main.append(view);
  loadAppIcons().then(() => renderApps(true));

  // ---- updates ----
  function renderHeader(s) {
    const sys = live.system;
    if (!sys) return;
    title.textContent = sys.hostname;
    const bits = [sys.os, sys.cpuModel, `Up ${duration(s?.uptime ?? sys.uptime)}`];
    clear(sub, bits.filter(Boolean).map((t) => h('span', null, t)), batteryLine(s?.battery));
    renderModes(s?.power);
  }

  // Power source, Windows power mode, power plan, battery saver and (ASUS) fan mode, each labelled with where it comes from.
  function renderModes(p) {
    if (!p) { clear(modes); modesKey = ''; return; }
    const key = JSON.stringify(p);
    if (key === modesKey) return; // unchanged: keep the same elements rather than redrawing them every tick
    modesKey = key;
    const chip = (ic, label, value, { on = false, title } = {}) => h('span', { class: `chip${on ? ' on' : ''}`, title }, icon(ic, 'sm'), h('span', { class: 'k' }, label), h('b', null, value));
    clear(modes,
      chip(p.onAc ? 'plug' : 'battery', 'Power', p.onAc ? 'Plugged in' : 'On battery'),
      chip('gauge', 'Power mode', p.mode || 'Unknown', { title: 'Windows Settings > System > Power & battery > Power mode' }),
      p.plan && chip('sliders-horizontal', 'Power plan', p.plan, { title: 'The active Windows power plan (ASUS names its plans after the fan mode)' }),
      p.fanMode && chip('fan', 'Fan mode', p.fanMode.name, { title: `As set in ${p.fanMode.source} for ${p.onAc ? 'plugged in' : 'battery'}. The name is inferred from its saved setting; if it looks wrong, check ${p.fanMode.source}.` }),
      chip('leaf', 'Battery saver', p.batterySaver ? 'On' : 'Off', { on: p.batterySaver, title: 'Windows battery saver' }),
      powerBtn);
    if (!powerBox.hidden) loadPower();
  }

  // ---- power controls (opened with "Change") ----
  function togglePower() {
    powerBox.hidden = !powerBox.hidden;
    powerBtn.setAttribute('aria-expanded', String(!powerBox.hidden));
    if (!powerBox.hidden) { if (!powerBox.firstChild) clear(powerBox, h('p', { class: 'muted' }, 'Loading…')); loadPower(); }
  }

  let powerBusy = false;
  let fanPoll = 0; // re-checks while Windows is asking for permission or the installer is running
  offs.push(() => clearTimeout(fanPoll));
  async function loadPower() {
    if (powerBusy) return;
    let d;
    try { d = await api('/api/power'); } catch (e) { clear(powerBox, h('p', { class: 'muted' }, e.message)); return; }
    const p = live.latest?.power || {};
    const act = (fn, done) => (e) => {
      powerBusy = true;
      // busy() shows errors itself; the success toast only follows a call that worked.
      return busyNow(e, async () => { await fn(); toast(done()); }).finally(() => { powerBusy = false; loadPower(); });
    };
    const seg = (items, current, onPick) => h('div', { class: 'seg', role: 'group' }, items.map((it) =>
      h('button', { type: 'button', 'aria-pressed': String(it.name === current), onclick: onPick(it) }, it.label || it.name)));

    const planSel = h('select', { class: 'input', 'aria-label': 'Power plan', style: { width: 'auto' } }, d.plans.map((pl) => h('option', { value: pl.guid, selected: pl.active }, pl.name)));
    planSel.onchange = async () => {
      try { const r = await api('/api/power/plan', { guid: planSel.value }); toast(`Power plan: ${r.plan}`); } catch (err) { toast(err.message, { error: true }); }
    };

    const fan = d.fan, rq = fan.request;
    const waiting = !!rq && ['asking', 'working'].includes(rq.state);
    const fanOrder = ['silent', 'balanced', 'turbo', 'manual']; // quiet to fast; Manual is the profile set up in Armoury Crate
    const fanModes = Object.entries(fan.modes || {}).map(([key, name]) => ({ key, name })).sort((a, b) => fanOrder.indexOf(a.key) - fanOrder.indexOf(b.key));

    // The same thing as a command, for when the Windows prompt doesn't show.
    const byHand = (command) => h('details', { class: 'fan-hand' }, h('summary', null, 'No prompt? Do it yourself'),
      h('p', { class: 'muted' }, 'Open PowerShell as administrator (Start menu › type PowerShell › Run as administrator) and paste:'),
      h('div', { class: 'codeblock' }, h('div', { class: 'cb-head' }, h('span', null, 'PowerShell (administrator)'),
        h('button', { class: 'copy', 'aria-label': 'Copy command', onclick: () => copyText(command) }, icon('copy', 'sm'))), h('pre', null, command)));

    // Starts the one Windows prompt, then keeps checking until it has been answered and the installer has finished.
    const ask = (action, confirmText, sent) => async (e) => {
      if (!confirm(confirmText)) return;
      await busyNow(e, async () => { await api(`/api/power/fan/${action}`, {}); toast(sent); });
      loadPower();
    };

    let fanRow;
    if (!fan.available) fanRow = null;
    else if (waiting) {
      fanRow = h('div', { class: 'notice' }, icon('loader-circle', 'spin'), h('div', { class: 'grow' },
        h('span', null, h('strong', null, rq.state === 'asking' ? 'Waiting for your answer on the laptop… ' : 'Setting it up… '),
          rq.state === 'asking'
            ? 'A Windows permission prompt should be open now. If you don’t see it, look for a flashing shield in the taskbar.'
            : 'Windows said yes. This takes a few seconds.'),
        rq.state === 'asking' && byHand(rq.action === 'allow' ? fan.commands.allow : fan.commands.revoke)));
    } else if (fan.allowed) {
      const current = fan.current?.key ? fan.modes[fan.current.key] : p.fanMode?.name;
      fanRow = h('div', { class: 'grow fan-on' },
        // Installed and allowed, but nothing has been written for a minute: the helper has stopped. Starting it again is the
        // same one-prompt install, which now waits for the old copy to go and checks that the new one really runs.
        fan.running === false && h('div', { class: 'notice' }, icon('circle-alert'), h('div', { class: 'grow' },
          h('span', null, h('strong', null, 'The fan helper isn’t running. '), 'Profiles can’t be changed until it is.'),
          h('div', null, h('button', { class: 'btn sm', onclick: ask('enable', 'Windows will ask for administrator permission once to start the fan helper again. Continue?', 'Approve the Windows prompt on the laptop') }, 'Restart helper')))),
        seg(fanModes, current, (it) => (it.key === 'manual' && !fan.manual?.learned
          ? () => toast('Manual isn’t set up yet. Use “Learn Manual” just below.', { error: true })
          : act(() => api('/api/power/fan', { mode: it.key }), () => `Fan profile: ${it.name}`))),
        // Manual is the mode the laptop's fan key selects after Turbo, using the profile set up in Armoury Crate. Its firmware
        // value differs between models, so Tethernet asks the laptop once instead of guessing.
        !fan.manual?.learned && h('div', { class: 'muted fan-state' }, icon('circle-help', 'sm'),
          ' Manual isn’t set up yet. Press your laptop’s fan key until Manual is selected, then ',
          h('button', { class: 'link-btn', type: 'button', onclick: async (e) => {
            if (!confirm('Is your laptop set to Manual right now? (Press its fan key until Manual is selected.) Tethernet will remember the mode the laptop reports as Manual, and use it when you choose Manual here.')) return;
            await busyNow(e, async () => { const r = await api('/api/power/fan/manual/learn', {}); toast(`Manual is set up (mode ${r.value})`); });
            loadPower();
          } }, 'Learn Manual')),
        h('div', { class: 'muted fan-state' }, icon('shield-check', 'sm'), ' Fan control is on. It stays on, also after a restart, until you turn it off. ',
          h('button', { class: 'link-btn', type: 'button', onclick: ask('disable', 'Windows will ask for administrator permission once more to turn fan control off. Fan speeds will keep showing. Continue?', 'Approve the Windows prompt on the laptop.') }, 'Turn off…')),
        rq && ['cancelled', 'failed'].includes(rq.state) && rq.action === 'revoke' && h('div', { class: 'error-text' }, icon('circle-alert', 'sm'), rq.message || 'That didn’t work.'),
        fan.lastRequest?.error && h('div', { class: 'error-text' }, icon('circle-alert', 'sm'), `The laptop said: ${fan.lastRequest.error}`));
    } else {
      const failed = rq && ['cancelled', 'failed'].includes(rq.state) && rq.action === 'allow';
      fanRow = h('div', { class: 'notice' }, icon('shield-check'), h('div', { class: 'grow' },
        h('span', null, h('strong', null, 'Fan profile control is off. '), 'ASUS only lets administrators change the fan profile, so Tethernet needs a small helper that runs with administrator rights. It accepts only three words (Silent, Performance, Turbo) and nothing else. You give permission once, and it stays on until you turn it off here. This is optional: you can leave it off and use Armoury Crate instead.'),
        failed && h('div', { class: 'error-text' }, icon('circle-alert', 'sm'), (rq.message || 'That didn’t work.') + ' Nothing was changed.'),
        h('div', null, h('button', { class: 'btn sm', onclick: ask('enable', 'Windows will ask for administrator permission on the laptop, once. After that Tethernet can switch the fan profile until you turn it off here. Continue?', 'Look for the Windows permission prompt on the laptop.') }, failed ? 'Try again' : 'Allow fan control…')),
        failed && byHand(fan.commands.allow)));
    }

    clearTimeout(fanPoll);
    if (waiting) fanPoll = setTimeout(loadPower, 1500);

    clear(powerBox,
      h('div', { class: 'power-row' }, h('span', { class: 'k' }, 'Power mode'),
        seg(d.modes, p.mode, (m) => act(() => api('/api/power/mode', { mode: m.key }), () => `Power mode: ${m.name}`))),
      d.plans.length > 0 && h('div', { class: 'power-row' }, h('span', { class: 'k' }, 'Power plan'), planSel),
      fanRow && h('div', { class: 'power-row' }, h('span', { class: 'k' }, 'Fan profile'), fanRow));
  }

  // Win32_Battery status: 1 = on battery, 2 = on AC, 6–9 = charging. EstimatedRunTime is a huge sentinel on AC.
  function batteryLine(b) {
    if (!b || b.percent == null) return null;
    const charging = [6, 7, 8, 9].includes(b.status);
    const onAc = charging || b.status === 2;
    const left = !onAc && b.minutes > 0 && b.minutes < 24 * 60 ? ` · about ${duration(b.minutes * 60)} left` : '';
    const state = charging ? ' · charging' : onAc ? ' · plugged in' : left;
    return h('span', null, icon(onAc ? 'battery-charging' : b.percent < 20 ? 'battery-low' : 'battery', 'sm'), ` ${b.percent}%${state}`);
  }

  function renderPerf(s) {
    if (!s) return;
    setValue(rows.cpu.value, pct(s.cpu));
    rows.cpu.detail.textContent = `${s.cores} logical cores` + (s.temps?.cpu != null ? ` · ${Math.round(s.temps.cpu)} °C` : '');
    const memPct = (s.mem.used / s.mem.total) * 100;
    setValue(rows.mem.value, pct(memPct));
    rows.mem.detail.textContent = `${bytes(s.mem.used)} of ${bytes(s.mem.total)} in use`;
    clear(rows.net.value, pairLine('arrow-down', '--down', 'Download', rate(s.net.rx)), pairLine('arrow-up', '--up', 'Upload', rate(s.net.tx)));
    rows.net.detail.textContent = 'Excludes Tailscale tunnel';
    clear(rows.disk.value, pairLine('arrow-down', '--dread', 'Read', rate(s.disk.read)), pairLine('arrow-up', '--dwrite', 'Write', rate(s.disk.write)));
    clear(rows.disk.detail, s.volumes.map((v) => {
      const used = v.size - v.free;
      return h('div', { style: { marginTop: '6px' } }, `${v.id} ${bytes(v.free, 0)} free of ${bytes(v.size, 0)}`, meter(used, v.size, `${v.id} used`));
    }));

    ensureGpuRows(s);
    (s.gpus || []).forEach((g, i) => {
      const r = gpuRows[i]?.row;
      if (!r) return;
      setValue(r.value, pct(g.util));
      const m = gpuMemory(g);
      const sensors = sensorLine(g);
      clear(r.detail,
        h('div', null, engineLine(g)),
        sensors && h('div', null, sensors),
        h('div', { style: { marginTop: '6px' } }, `${m.label} ${memText(m)}`, meter(m.used, m.total, `${gpuShortName(g.name)} ${m.label.toLowerCase()} used`)));
    });
  }

  function meter(used, total, label) {
    const p = total ? Math.min(100, (used / total) * 100) : 0;
    return h('div', { class: 'meter', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(p), 'aria-label': label },
      h('i', { style: { width: `${p}%` } }));
  }

  function renderApps(force = false) {
    const s = live.latest;
    if (!s) return;
    // Forget confirmations for processes that have since exited, or the table would stay frozen.
    const pids = new Set(s.apps.flatMap((a) => a.procs.map((p) => p.pid)));
    for (const pid of confirming.keys()) if (!pids.has(pid)) confirming.delete(pid);
    if (!force && (hovering || confirming.size || Date.now() < quietUntil)) return;
    const focusedApp = document.activeElement?.closest?.('tr[data-app]')?.dataset.app;
    const by = {
      cpu: (a, b) => b.cpu - a.cpu || b.mem - a.mem,
      mem: (a, b) => b.mem - a.mem,
      gpu: (a, b) => (b.gpu || 0) - (a.gpu || 0) || (b.gpuMem || 0) - (a.gpuMem || 0),
    }[sortBy];
    const apps = [...s.apps].sort(by);
    const gpuName = (i) => (i == null ? '' : gpuShortName(s.gpus?.[i]?.name || `GPU ${i}`));
    const list = showAll ? apps : apps.slice(0, SHOW);
    const memTotal = s.mem.total;
    tbody.replaceChildren(...list.flatMap((a) => {
      const open = expanded.has(a.name);
      const row = h('tr', {
        class: 'click', tabindex: 0, 'aria-expanded': String(open), 'data-app': a.name,
        onclick: () => { open ? expanded.delete(a.name) : expanded.add(a.name); renderApps(true); },
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); row.click(); } },
      },
        h('td', null, h('div', { class: 'app-name' }, icon('chevron-right', 'sm chev'), appIcon(a.name),
          h('span', { class: 'label', title: a.exe }, a.name), a.procs.length > 1 && h('span', { class: 'count' }, `×${a.procs.length}`))),
        h('td', { class: 'r' }, pct(a.cpu, a.cpu < 10 ? 1 : 0)),
        h('td', { class: 'r' }, bytes(a.mem), h('span', { class: 'muted mem-pct', style: { marginLeft: '8px', fontSize: '12.5px' } }, pct((a.mem / memTotal) * 100))),
        h('td', { class: 'r', title: a.gpu >= 0.05 ? gpuName(a.gpuIdx) : a.gpuMem ? `${bytes(a.gpuMem)} GPU memory` : null },
          a.gpu >= 0.05 ? pct(a.gpu, a.gpu < 10 ? 1 : 0) : h('span', { class: 'muted' }, '–')),
      );
      if (!open) return [row];
      return [row, h('tr', { class: 'procs' }, h('td', { colspan: 4 }, h('div', { class: 'procs-list' }, a.procs.slice(0, 30).map((p) => procRow(a, p, gpuName)))))];
    }));
    if (focusedApp) [...tbody.querySelectorAll('tr[data-app]')].find((r) => r.dataset.app === focusedApp)?.focus({ preventScroll: true });
    if (apps.length > SHOW) {
      more.hidden = false;
      clear(more, h('button', { class: 'btn ghost sm', onclick: () => { showAll = !showAll; renderApps(true); } },
        showAll ? 'Show top 10' : `Show all ${apps.length} apps`));
    } else more.hidden = true;
  }

  function procRow(app, p, gpuName) {
    const acts = h('div', { class: 'acts' });
    const mode = confirming.get(p.pid);
    if (mode) {
      acts.append(h('div', { class: 'confirm-inline' },
        'End now? Unsaved work is lost.',
        h('button', { class: 'btn sm danger solid', onclick: (e) => { e.stopPropagation(); closeProc(p, true); } }, 'End process'),
        h('button', { class: 'btn sm ghost', onclick: (e) => { e.stopPropagation(); confirming.delete(p.pid); renderApps(true); } }, 'Cancel')));
    } else {
      if (p.title) acts.append(h('button', { class: 'btn sm', onclick: (e) => { e.stopPropagation(); closeProc(p, false); } }, 'Close'));
      acts.append(h('button', { class: 'btn sm ghost danger', onclick: (e) => { e.stopPropagation(); confirming.set(p.pid, 'force'); renderApps(true); } }, 'End'));
    }
    const usesGpu = p.gpu >= 0.05 || p.gpuMem > 0;
    return h('div', { class: 'proc' },
      h('span', { class: 't', title: p.title || app.exe }, p.title || `${app.exe}.exe`, h('span', { class: 'muted' }, ` · ${p.pid}`),
        usesGpu && h('span', { class: 'gpu-line' }, [
          p.gpu >= 0.05 && `GPU ${pct(p.gpu, 1)} ${p.engine || ''} on ${gpuName(p.gpuIdx)}`,
          p.gpuMem > 0 && `${bytes(p.gpuMem)} GPU memory`,
        ].filter(Boolean).join(' · '))),
      h('span', { class: 'r cpu' }, pct(p.cpu, 1)),
      h('span', { class: 'r' }, bytes(p.mem)),
      acts);
  }

  async function closeProc(p, force) {
    try {
      const r = await api('/api/processes/close', { pid: p.pid, force });
      confirming.delete(p.pid);
      if (force || r.closed) toast(force ? 'Process ended' : 'Closed');
      else if (r.state === 'pending') toast('Asked it to close — the app may be showing a save prompt on the laptop.');
      else toast('That process has no window to close. Use End instead.', { error: true });
    } catch (e) { toast(e.message, { error: true }); }
    renderApps(true);
  }

  function update(s) {
    renderHeader(s);
    renderPerf(s);
    charts[0].setData(cols([1]));
    charts[1].setData(cols([2]));
    charts[2].setData(cols([3, 4]));
    charts[3].setData(cols([5, 6]));
    gpuRows.forEach((r, i) => r.chart.setData(gpuCols(i)));
    renderApps();
  }

  offs.push(live.on('tick', update));
  offs.push(live.on('reset', () => update(live.latest)));
  offs.push(live.on('system', () => renderHeader(live.latest)));
  update(live.latest);
  if (!live.latest) setValue(rows.cpu.value, '–');

  return () => { clearInterval(fanTimer); offs.forEach((f) => f()); charts.forEach((c) => c.destroy()); gpuRows.forEach((r) => r.chart.destroy()); };
}

function perfRow(name, color) {
  const value = h('div', { class: 'perf-value' }, '–');
  const detail = h('div', { class: 'perf-detail' });
  const chartEl = h('div', { class: 'perf-chart' });
  const el = h('div', { class: 'perf-row' },
    h('div', { class: 'perf-label' },
      h('div', { class: 'name' }, color && h('span', { class: 'swatch', style: { background: `var(${color})` } }), name),
      value, detail),
    chartEl);
  return { el, value, detail, chart: chartEl };
}

// Big readings are dot-matrix numerals; the unit stays plain text beside them.
function setValue(el, text) {
  const m = /^([\d.]+)(%?)$/.exec(text);
  if (!m) { el._dm = null; el.textContent = text; return; }
  if (!el._dm) { el._dm = dotText(m[1], { label: false }); el._unit = h('small'); el.replaceChildren(el._dm, el._unit); }
  el._dm.set(m[1]);
  el._unit.textContent = m[2];
}

function pairLine(ic, color, label, value) {
  return h('span', null, h('span', { class: 'swatch', style: { background: `var(${color})` }, title: label }), h('span', { class: 'sr-only' }, label), icon(ic, 'sm'), value);
}
