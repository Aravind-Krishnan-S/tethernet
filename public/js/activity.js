// Activity: jobs, split tasks, training runs, backups, alerts and the activity log in one feed. The full Hub and History pages sit behind two tabs.
import { h, icon, clear, api, ago, clock, bytes, store } from './lib.js';
import { fleet } from './fleet.js';
import * as hubView from './views/hub.js';
import * as historyView from './views/history.js';

export const ACTIVITY_TABS = [['feed', 'Feed', 'inbox'], ['jobs', 'Jobs and training', 'workflow'], ['history', 'History', 'chart-spline']];

const FILTERS = [['all', 'Everything'], ['alerts', 'Alerts'], ['jobs', 'Jobs'], ['transfers', 'Transfers'], ['log', 'Log']];
const STATUS = { queued: 'Queued', running: 'Running', cancelling: 'Stopping…', done: 'Done', failed: 'Failed', cancelled: 'Cancelled', stopped: 'Stopped', starting: 'Starting', ready: 'Ready' };
const pillClass = (s) => (['running', 'cancelling', 'starting'].includes(s) ? 'running' : s);

export function mount(main, params) {
  let tab = ACTIVITY_TABS.some((t) => t[0] === params.tab) ? params.tab : 'feed';
  let filter = store.get('feedFilter', 'all');
  let alive = true;
  let tabCleanup = null, tabKey = '';
  let extra = { tasks: [], runs: [], backups: [], audit: [] };

  const tabs = h('nav', { class: 'dev-tabs', 'aria-label': 'Activity sections' });
  const body = h('div', { class: 'dev-body' });
  main.append(h('div', { class: 'view activity' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'Activity'), h('div', { class: 'sub' }, h('span', null, 'What your devices are doing and what needs a look.')))),
    tabs, body));

  const renderTabs = () => clear(tabs, ACTIVITY_TABS.map(([k, label, ic]) => h('a', { class: 'dev-tab', href: `#/activity/${k}`, 'aria-current': k === tab ? 'page' : null }, icon(ic, 'sm'), label)));

  // ---- feed ----
  const filterBar = h('div', { class: 'chip-row', role: 'group', 'aria-label': 'Show' });
  const list = h('div', { class: 'feed' });

  function items() {
    const out = [];
    for (const a of fleet.alerts()) out.push({ type: 'alerts', icon: a.icon, title: a.title, detail: a.detail, ts: a.ts || Date.now(), link: a.link, pill: a.level === 'ask' ? 'Waiting for you' : 'Attention', pillCls: 'warn', pinned: true });
    const names = new Map((fleet.hub?.workers || []).map((w) => [w.id, w.name]));
    for (const j of fleet.hub?.jobs || []) out.push({ type: 'jobs', icon: 'play', title: j.title, detail: [names.get(j.worker_id) || names.get(j.target) || 'Any device', j.exit_code != null && j.status !== 'done' ? `exit code ${j.exit_code}` : null].filter(Boolean).join(' · '), ts: j.created, link: '#/hub', pill: STATUS[j.status] || j.status, pillCls: pillClass(j.status), live: ['queued', 'running', 'cancelling'].includes(j.status), mono: true });
    for (const t of extra.tasks) out.push({ type: 'jobs', icon: 'layers', title: t.title || 'Split task', detail: `${t.done} of ${t.total} pieces done`, ts: t.created, link: '#/hub', pill: STATUS[t.status] || t.status, pillCls: pillClass(t.status), live: ['queued', 'running'].includes(t.status) });
    for (const r of extra.runs) out.push({ type: 'jobs', icon: 'brain-circuit', title: r.name || 'Training run', detail: `${(r.devices || []).map((d) => d.name).join(', ') || 'No devices'}${r.latest ? ` · ${r.latest}` : ''}`, ts: r.createdAt, link: '#/hub?train', pill: STATUS[r.status] || r.status, pillCls: pillClass(r.status), live: ['queued', 'running', 'starting'].includes(r.status) });
    for (const b of extra.backups) out.push({ type: 'transfers', icon: 'hard-drive-upload', title: `${b.device} backed up ${b.files} file${b.files === 1 ? '' : 's'}`, detail: `${bytes(b.bytes)} on this PC`, ts: b.last, link: '#/files', pill: 'Backup', pillCls: 'done' });
    for (const e of extra.audit) out.push({ type: 'log', icon: 'history', title: e.action, detail: [e.detail, e.ip && e.ip !== 'local' ? e.ip : null].filter(Boolean).join(' · '), ts: e.ts, link: '#/security' });
    // Alerts first, then what is happening now, then newest first.
    return out.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.live ? 1 : 0) - (a.live ? 1 : 0) || b.ts - a.ts);
  }

  function drawFeed() {
    clear(filterBar, FILTERS.map(([k, label]) => {
      const b = h('button', { class: 'scene-chip', type: 'button', 'aria-pressed': String(k === filter), onclick: () => { filter = k; store.set('feedFilter', k); drawFeed(); } }, label);
      return b;
    }));
    const all = items();
    const shown = all.filter((i) => filter === 'all' || i.type === filter).slice(0, 80);
    clear(list, shown.length ? shown.map((i) => h('a', { class: `feed-row${i.live ? ' live' : ''}`, href: i.link || '#/activity' },
      h('span', { class: `feed-icon${i.pinned ? ' warn' : ''}` }, icon(i.icon, 'sm')),
      h('span', { class: 'feed-txt' }, h('strong', { class: i.mono ? 'mono' : '' }, i.title), h('span', null, [i.detail, i.ts ? ago(i.ts) : null].filter(Boolean).join(' · '))),
      i.pill && h('span', { class: `jbadge ${i.pillCls || ''}` }, i.pill)))
      : h('div', { class: 'empty' }, icon('inbox', 'lg'), h('strong', null, filter === 'all' ? 'All quiet' : 'Nothing here'), h('p', null, 'Jobs, backups and alerts show up here as they happen.')));
  }

  async function loadExtra() {
    const get = async (p, pick, key) => { try { extra[key] = pick(await api(p)); } catch { /* keep the last */ } };
    await Promise.all([
      get('/api/tasks', (r) => r.tasks.slice(0, 15), 'tasks'),
      get('/api/training', (r) => r.runs.slice(0, 15), 'runs'),
      get('/api/backup/summary', (r) => r.devices, 'backups'),
      get('/api/security/audit?limit=25', (r) => r.events, 'audit'),
    ]);
    if (alive && tab === 'feed') drawFeed();
  }

  function feedTab(box) {
    box.append(h('section', { class: 'panel' }, h('div', { class: 'panel-body feed-body' }, filterBar, list)));
    drawFeed();
    loadExtra();
    const timer = setInterval(() => { if (!document.hidden) loadExtra(); }, 6000);
    const off = fleet.on(() => drawFeed());
    return () => { clearInterval(timer); off(); };
  }

  function showTab() {
    if (tabKey === tab) return;
    tabKey = tab;
    tabCleanup?.(); tabCleanup = null;
    body.replaceChildren();
    renderTabs();
    const box = h('div', { class: `tab-box tab-${tab}` });
    body.append(box);
    const c = tab === 'jobs' ? hubView.mount(box) : tab === 'history' ? historyView.mount(box) : feedTab(box);
    tabCleanup = typeof c === 'function' ? c : null;
  }

  showTab();
  const cleanup = () => { alive = false; tabCleanup?.(); };
  cleanup.retarget = (p) => { tab = ACTIVITY_TABS.some((t) => t[0] === p.tab) ? p.tab : 'feed'; showTab(); };
  return cleanup;
}
