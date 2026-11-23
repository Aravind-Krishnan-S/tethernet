// The device sheet (#/device/<id>/<tab>): everything about one device. For this PC the tabs mount the existing views (Live, Files,
// Apps, Remote, Terminal, power controls, health) inside the sheet; for other devices they show what the hub knows and can do for them.
import { h, icon, clear, api, toast, ago, bytes, duration, copyText, busy, busyNow } from './lib.js';
import { live } from './state.js';
import { fleet } from './fleet.js';
import { createPowerControls } from './views/power.js';
import { createHealth } from './views/health.js';
import * as liveView from './views/live.js';
import * as filesView from './views/files.js';
import * as appsView from './views/apps.js';
import * as remoteView from './views/remote.js';
import * as terminalView from './views/terminal.js';

export const TABS = [
  ['overview', 'Overview', 'activity'], ['files', 'Files', 'folder'], ['apps', 'Apps', 'layout-grid'], ['remote', 'Remote', 'monitor'],
  ['terminal', 'Terminal', 'square-terminal'], ['power', 'Power', 'power'], ['health', 'Health', 'heart-pulse'],
];

const empty = (ic, title, text, ...actions) => h('div', { class: 'panel' }, h('div', { class: 'empty' }, icon(ic, 'lg'), h('strong', null, title), h('p', null, text), actions.length > 0 && h('div', { class: 'empty-acts' }, actions)));
const linkBtn = (href, label, ic = 'arrow-up-right') => h('a', { class: 'btn', href }, icon(ic, 'sm'), label);

export function mount(main, params) {
  let alive = true;
  let dev = fleet.find(params.id);
  let tab = TABS.some((t) => t[0] === params.tab) ? params.tab : 'overview';
  let tabCleanup = null;
  let tabKey = '';

  const back = h('a', { class: 'btn ghost icon-only back-btn', href: '#/home', 'aria-label': 'Back to Home', title: 'Home' }, icon('arrow-left'));
  const iconChip = h('span', { class: 'sheet-icon' });
  const title = h('h1', null, '…');
  const stateEl = h('p', { class: 'dev-state' });
  const chips = h('div', { class: 'dev-chips' });
  const actions = h('div', { class: 'dev-actions' });
  const tabs = h('nav', { class: 'dev-tabs', 'aria-label': 'Device sections' });
  const body = h('div', { class: 'dev-body' });
  const root = h('div', { class: 'view dev-sheet' },
    h('header', { class: 'dev-head' }, back, iconChip, h('div', { class: 'dev-titles' }, title, stateEl), actions),
    chips, tabs, body);
  main.append(root);

  function hrefFor(t) { return `#/device/${encodeURIComponent(params.id)}/${t}`; }

  function renderHead() {
    if (!dev) return;
    root.className = `view dev-sheet k-${dev.kind}`;
    clear(iconChip, icon(dev.icon, 'lg'));
    title.textContent = dev.name;
    document.title = `${dev.name} · Tethernet`;
    clear(stateEl, h('span', { class: `dot ${dev.online ? 'on' : 'off'}` }),
      [dev.online ? 'Online' : `Offline${dev.lastSeen ? `, seen ${ago(dev.lastSeen)}` : ''}`, dev.osName, dev.self && 'Runs Tethernet', dev.you && 'This device'].filter(Boolean).join(' · '));
    clear(chips,
      dev.battery && h('span', { class: `hchip${dev.battery.percent < 20 && !dev.battery.onAc ? ' warn' : ''}` }, icon(dev.battery.charging ? 'battery-charging' : 'battery', 'sm'), `${Math.round(dev.battery.percent)}%${dev.battery.charging ? ' charging' : dev.battery.onAc ? ' plugged in' : ''}`),
      dev.tempC != null && h('span', { class: `hchip${dev.tempC >= 85 ? ' warn' : ''}` }, icon('thermometer', 'sm'), `${Math.round(dev.tempC)} °C`),
      dev.cpu != null && h('span', { class: 'hchip' }, icon('cpu', 'sm'), `CPU ${Math.round(dev.cpu)}%`),
      dev.running > 0 && h('span', { class: 'hchip' }, icon('play', 'sm'), `${dev.running} job${dev.running === 1 ? '' : 's'} running`),
      dev.gate && dev.gate.ok === false && h('span', { class: 'hchip warn', title: dev.gate.why }, icon('hourglass', 'sm'), 'Paused'));
    chips.hidden = !chips.childNodes.length;
    if (!actions.dataset.built || actions.dataset.built !== String(dev.self)) {
      actions.dataset.built = String(dev.self);
      if (dev.self) {
        const lock = h('button', { class: 'btn' }, icon('lock'), 'Lock');
        lock.onclick = busy(lock, async () => { await api('/api/lock', {}); toast(`${dev.name} is locked`); });
        const off = h('button', { class: 'btn' }, icon('monitor-off'), 'Screen off');
        off.onclick = busy(off, async () => { await api('/api/screen-off', {}); toast(`${dev.name}’s screen is off. Move its mouse to wake it.`); });
        clear(actions, lock, off);
      } else clear(actions);
    }
  }

  function renderTabs() {
    clear(tabs, TABS.map(([k, label, ic]) => h('a', { href: hrefFor(k), class: 'dev-tab', 'aria-current': k === tab ? 'page' : null }, icon(ic, 'sm'), label)));
  }

  // ---- tab bodies ----

  function showTab() {
    const key = `${dev?.key}|${tab}|${dev?.self}|${!!dev?.workerId}`;
    if (key === tabKey) return;
    tabKey = key;
    tabCleanup?.(); tabCleanup = null;
    body.replaceChildren();
    renderTabs();
    if (!dev) return;
    const box = h('div', { class: `tab-box tab-${tab}` });
    body.append(box);
    const build = { overview, files, apps, remote, terminal, power, health }[tab];
    const c = build(box);
    tabCleanup = typeof c === 'function' ? c : null;
  }

  // The existing views write their own page into whatever node they are given.
  const embed = (mod) => (box) => mod.mount(box);

  function overview(box) {
    if (dev.self) return liveView.mount(box);
    const stats = h('div', { class: 'stat-row' });
    const facts = h('div');
    box.append(h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'Right now')), h('div', { class: 'panel-body' }, stats)),
      h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'About this device')), h('div', { class: 'panel-body' }, facts)));
    const stat = (label, value, sub) => h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, label), h('b', null, value), sub && h('span', { class: 'stat-sub' }, sub));
    const copyBtn = (v) => h('button', { class: 'copy', 'aria-label': `Copy ${v}`, onclick: () => copyText(v) }, icon('copy', 'sm'));
    const draw = () => {
      if (!dev) return;
      const hasLive = dev.cpu != null || dev.battery || dev.tempC != null;
      clear(stats, hasLive
        ? [dev.cpu != null && stat('CPU', `${Math.round(dev.cpu)}%`), dev.memPct != null && stat('Memory', `${Math.round(dev.memPct)}%`),
          dev.battery && stat('Battery', `${Math.round(dev.battery.percent)}%`, dev.battery.charging ? 'Charging' : dev.battery.onAc ? 'Plugged in' : 'On battery'),
          dev.tempC != null && stat('Temperature', `${Math.round(dev.tempC)} °C`), dev.uptimeS != null && stat('Up for', duration(dev.uptimeS))]
        : h('p', { class: 'muted' }, dev.workerId ? 'Waiting for the first health report…'
          : dev.kind === 'friend' ? 'You can see that this device exists and whether it is online. Nothing more is shared.'
            : `No live numbers from ${dev.name}. Run the Tethernet worker on it to see CPU, battery and temperature here.`));
      const kv = [];
      const row = (k, v, copy) => v && kv.push(h('dt', null, k), h('dd', null, h('span', copy ? { class: 'mono' } : null, v), copy && copyBtn(v)));
      row('Name', dev.dns || dev.name, !!dev.dns);
      row('Tailscale address', dev.ip4, true);
      row('System', dev.osName);
      row('Status', dev.online ? 'Online' : `Offline${dev.lastSeen ? `, last seen ${ago(dev.lastSeen)}` : ''}`);
      row('Connection', dev.online && dev.connection);
      row('Belongs to', dev.friend && dev.friend.name);
      row('Key expires', dev.ts?.keyExpiry && new Date(dev.ts.keyExpiry).toLocaleDateString());
      const loc = dev.location;
      row('Last known place', loc && (loc.label || `${loc.lat.toFixed(3)}, ${loc.lon.toFixed(3)}`));
      clear(facts, h('dl', { class: 'kv' }, kv),
        h('div', { class: 'dev-links' }, dev.location && linkBtn('#/devices', 'Show on the map', 'map'), dev.friend && linkBtn('#/friends', 'Open Friends', 'users'),
          dev.workerId && linkBtn(hrefFor('health'), 'Availability rules', 'heart-pulse')));
    };
    draw();
    return fleet.on(draw);
  }

  function files(box) {
    if (dev.self) return filesView.mount(box);
    const wrap = h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('div', null, h('h2', null, `Files from ${dev.name}`), h('p', null, 'Backups this device has sent to the hub.'))), h('div', { class: 'list' }));
    box.append(wrap, h('div', { class: 'dev-links' }, linkBtn('#/files', 'Open the Files browser', 'folder')));
    api('/api/backup/summary').then((r) => {
      if (!alive) return;
      const mine = (r.devices || []).filter((x) => String(x.device).toLowerCase() === dev.name.toLowerCase());
      clear(wrap.querySelector('.list'), mine.length ? mine.map((x) => h('div', { class: 'list-row' }, h('div', { class: 'main-btn' }, icon('hard-drive-upload', 'lg'),
        h('span', { class: 'txt' }, h('strong', null, `${x.files} file${x.files === 1 ? '' : 's'} backed up`), h('span', null, `${bytes(x.bytes)} · last ${ago(x.last)}`)))))
        : h('div', { class: 'empty' }, icon('folder', 'lg'), h('strong', null, 'No backups from this device'), h('p', null, 'Open Tethernet on it and use Files › Back up this device. Files you browse on the hub live on this PC.')));
    }).catch(() => {});
  }

  function apps(box) {
    if (dev.self) return appsView.mount(box);
    box.append(empty('layout-grid', 'Apps run on the PC that runs Tethernet', `Starting apps works on ${fleet.self()?.name || 'the hub PC'}. ${dev.name} doesn’t take app commands.`, linkBtn(`#/device/${encodeURIComponent(fleet.self()?.key || 'self')}/apps`, `Open apps on ${fleet.self()?.name || 'this PC'}`)));
  }

  function remote(box) {
    if (dev.self) return remoteView.mount(box);
    box.append(empty('monitor', 'Remote desktop shows the hub PC’s screen', `${dev.name} can’t be streamed from here yet. You can see and control ${fleet.self()?.name || 'the hub PC'} from any of your devices.`, linkBtn(`#/device/${encodeURIComponent(fleet.self()?.key || 'self')}/remote`, `Open ${fleet.self()?.name || 'this PC'}’s screen`)));
  }

  function terminal(box) {
    if (dev.self) return terminalView.mount(box);
    if (!dev.workerId) { box.append(empty('square-terminal', 'No shell on this device', `To run commands on ${dev.name}, start the Tethernet worker there (Hub › Add a device). Then you can run commands from this tab.`, linkBtn('#/hub', 'Add a device in Hub'))); return; }
    return jobRunner(box);
  }

  // Commands on another device go through the hub's job queue (the device's worker runs them), so there is a form and a list of results rather than a live shell.
  function jobRunner(box) {
    const cmd = h('textarea', { class: 'input mono', rows: 3, placeholder: `Command to run on ${dev.name}`, 'aria-label': 'Command', spellcheck: 'false', autocapitalize: 'off' });
    const run = h('button', { class: 'btn primary' }, icon('play'), 'Run');
    const list = h('div', { class: 'list' });
    const open = new Set();
    const outs = new Map();
    run.onclick = busy(run, async () => {
      if (!cmd.value.trim()) { cmd.focus(); throw new Error('Enter a command to run.'); }
      const r = await api('/api/hub/jobs', { command: cmd.value, target: dev.workerId, shell: 'auto', timeout_s: 600 });
      open.add(r.id); cmd.value = ''; toast('Job queued'); await fleet.refresh(); draw();
    });
    cmd.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') run.click(); });
    box.append(h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('div', null, h('h2', null, `Run a command on ${dev.name}`), h('p', null, 'Runs through the hub, so the output shows up here and in Activity.'))),
      h('div', { class: 'panel-body', style: { display: 'grid', gap: '10px' } }, cmd, h('div', null, run))),
      h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'Recent commands')), list));
    const STATUS = { queued: 'Queued', running: 'Running', cancelling: 'Stopping…', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
    async function loadOut(id) {
      const pre = outs.get(id); if (!pre) return;
      try { const j = await api(`/api/hub/job?id=${encodeURIComponent(id)}`); pre.textContent = j.output || (j.status === 'queued' ? 'Waiting for the device to pick this up…' : 'No output yet.'); } catch (e) { pre.textContent = e.message; }
    }
    function draw() {
      const jobs = (fleet.hub?.jobs || []).filter((j) => j.worker_id === dev.workerId || j.target === dev.workerId);
      outs.clear();
      clear(list, jobs.length ? jobs.map((j) => {
        const isOpen = open.has(j.id);
        const pre = h('pre', { class: 'job-out', tabindex: 0 }, 'Loading…');
        if (isOpen) outs.set(j.id, pre);
        return h('div', { class: 'job' }, h('button', { class: 'main-btn job-row', 'aria-expanded': String(isOpen), onclick: () => { isOpen ? open.delete(j.id) : open.add(j.id); draw(); } },
          icon(isOpen ? 'chevron-down' : 'chevron-right', 'sm chev-s'), h('span', { class: 'txt' }, h('strong', { class: 'mono' }, j.title), h('span', null, ago(j.created))), h('span', { class: `jbadge ${j.status}` }, STATUS[j.status] || j.status)),
          isOpen && h('div', { class: 'job-detail' }, pre));
      }) : h('div', { class: 'empty' }, icon('square-terminal', 'lg'), h('strong', null, 'Nothing run here yet')));
      for (const id of outs.keys()) loadOut(id);
    }
    draw();
    const off = fleet.on(draw);
    return off;
  }

  function power(box) {
    if (!dev.self) {
      box.append(empty('power', 'Power controls work on the PC that runs Tethernet', `Lock, screen off, power mode and fan profile are available for ${fleet.self()?.name || 'the hub PC'}. For ${dev.name}, use its own settings. ${dev.workerId ? 'You can still set when it is allowed to take jobs on the Health tab.' : ''}`,
        linkBtn(`#/device/${encodeURIComponent(fleet.self()?.key || 'self')}/power`, `Open ${fleet.self()?.name || 'this PC'}’s power`), dev.workerId && linkBtn(hrefFor('health'), 'Health and availability', 'heart-pulse')));
      return;
    }
    const lock = h('button', { class: 'btn primary block' }, icon('lock'), 'Lock the PC');
    lock.onclick = busy(lock, async () => { await api('/api/lock', {}); toast(`${dev.name} is locked`); });
    const off = h('button', { class: 'btn block' }, icon('monitor-off'), 'Turn the screen off');
    off.onclick = busy(off, async () => { await api('/api/screen-off', {}); toast(`${dev.name}’s screen is off. Move its mouse to wake it.`); });
    const pc = createPowerControls();
    pc.el.hidden = false; pc.el.classList.add('flat');
    clear(pc.el, h('p', { class: 'muted' }, 'Loading…'));
    pc.load();
    const hours = h('select', { class: 'input', 'aria-label': 'Keep awake for' }, [1, 2, 4, 8, 12].map((n) => h('option', { value: n, selected: n === 4 }, `${n} hour${n === 1 ? '' : 's'}`)));
    const awake = h('button', { class: 'btn' }, icon('coffee'), 'Keep awake');
    awake.onclick = busy(awake, async () => {
      const { ACTIONS } = await import('./scenes.js');
      await ACTIONS.keepawake.run({ hours: Number(hours.value) });
      toast(`Keeping ${dev.name} awake for ${hours.value} h. Stop it any time in Activity.`);
      fleet.refresh();
    });
    box.append(
      h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'Right now')), h('div', { class: 'panel-body power-quick' }, lock, off)),
      h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('div', null, h('h2', null, 'Power mode and fans'), h('p', null, 'Changes apply to this PC straight away.'))), h('div', { class: 'panel-body' }, pc.el)),
      h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('div', null, h('h2', null, 'Keep awake'), h('p', null, 'Holds the PC awake with a job you can stop in Activity. Nothing in Windows settings changes.'))),
        h('div', { class: 'panel-body power-row' }, hours, awake)));
    return () => pc.destroy();
  }

  function health(box) {
    if (!dev.workerId) {
      box.append(empty('heart-pulse', dev.self ? 'This PC isn’t set up to take jobs yet' : `${dev.name} doesn’t report health yet`,
        dev.self ? 'Start this PC’s worker to see its health report and set when it may take jobs.' : 'Run the Tethernet worker on it, and its battery, temperature and load show here, along with the rules for when it may take jobs.',
        linkBtn('#/hub', 'Add a device in Hub')));
      return;
    }
    const hl = createHealth({ getState: () => fleet.hub, refreshAll: () => fleet.refresh(), only: dev.workerId });
    box.append(hl.el);
    return () => hl.destroy();
  }

  function paint() {
    if (!dev) {
      if (fleet.ready) {
        clear(body, empty('circle-help', 'That device isn’t on your list', 'It may have been removed, or its link is from another hub.', linkBtn('#/home', 'Back to Home', 'house')));
        title.textContent = 'Device not found';
      } else clear(body, h('div', { class: 'empty' }, icon('loader-circle', 'lg spin'), h('p', null, 'Loading…')));
      return;
    }
    renderHead();
    showTab();
  }

  const off = fleet.on(() => {
    const next = fleet.find(params.id);
    if (next !== dev) { dev = next; tabKey = ''; }
    paint();
  });
  dev = fleet.find(params.id);
  paint();
  fleet.refresh();

  const cleanup = () => { alive = false; off(); tabCleanup?.(); };
  cleanup.retarget = (p) => { tab = TABS.some((t) => t[0] === p.tab) ? p.tab : 'overview'; paint(); showTab(); };
  return cleanup;
}
