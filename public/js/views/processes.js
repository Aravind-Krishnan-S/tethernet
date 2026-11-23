// Processes: every process on this computer in one dense, sortable, searchable list. Pick one to open it in the inspector.
import { h, icon, clear, bytes, pct, store } from '../lib.js';
import { live } from '../state.js';
import { inspectProcess } from '../inspectors.js';
import { inspecting } from '../inspector.js';
import { appIcon, loadAppIcons } from '../appicons.js';

const SORTS = [['cpu', 'CPU'], ['mem', 'Memory'], ['gpu', 'GPU']];
const SHOW = 60;

export function mount(main) {
  let sortBy = store.get('procSort', 'cpu');
  let q = '';
  let showAll = false;
  let holding = false, quietUntil = 0;
  const rows = new Map(); // pid -> { el, cells }

  const search = h('input', { class: 'input', type: 'search', placeholder: 'Filter by name, program or PID', 'aria-label': 'Filter processes', autocomplete: 'off', spellcheck: 'false' });
  search.addEventListener('input', () => { q = search.value.trim().toLowerCase(); paint(true); });
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Sort by' });
  const segBtns = SORTS.map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(k === sortBy), onclick: () => { sortBy = k; store.set('procSort', k); segBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(SORTS[i][0] === k))); paint(true); } }, label));
  seg.append(...segBtns);
  const count = h('p');
  const body = h('div', { class: 'pt-body', role: 'rowgroup' });
  const more = h('div', { class: 'more', hidden: true });
  const head = h('div', { class: 'pt-head pt-grid', role: 'row' },
    h('span', { role: 'columnheader' }, 'Process'), h('span', { role: 'columnheader', class: 'r' }, 'PID'), h('span', { role: 'columnheader', class: 'r' }, 'CPU'), h('span', { role: 'columnheader', class: 'r' }, 'Memory'), h('span', { role: 'columnheader', class: 'r' }, 'GPU'));
  const table = h('div', { class: 'pt', role: 'table', 'aria-label': 'Processes' }, head, body);
  table.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') holding = true; });
  table.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { holding = false; paint(true); } });
  const hold = () => { quietUntil = Date.now() + 3000; };
  table.addEventListener('pointerdown', hold); table.addEventListener('focusin', hold); table.addEventListener('keydown', hold);

  main.append(h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'Processes'), h('div', { class: 'sub' }, count)), h('div', { class: 'actions' }, seg)),
    h('section', { class: 'panel', 'aria-label': 'Process list' },
      h('div', { class: 'panel-head pt-tools' }, h('div', { class: 'search pt-search' }, icon('search', 'sm'), search), h('span', { class: 'muted', hidden: true }, '')),
      table, more)));
  loadAppIcons().then(() => { for (const r of rows.values()) r.refreshIcon?.(); paint(true); });

  function flat(s) {
    const out = [];
    for (const a of s.apps) for (const p of a.procs) out.push({ pid: p.pid, name: p.title || `${a.exe}.exe`, app: a.name, exe: a.exe, cpu: p.cpu || 0, mem: p.mem || 0, gpu: p.gpu || 0, gpuMem: p.gpuMem || 0 });
    return out;
  }
  const by = { cpu: (a, b) => b.cpu - a.cpu || b.mem - a.mem, mem: (a, b) => b.mem - a.mem, gpu: (a, b) => b.gpu - a.gpu || b.gpuMem - a.gpuMem || b.cpu - a.cpu };

  function make(p) {
    const name = h('span', { class: 'pt-name' });
    const sub = h('span', { class: 'pt-sub' });
    const pid = h('span', { class: 'r pt-pid', role: 'cell' });
    const cpu = h('span', { class: 'r', role: 'cell' }), mem = h('span', { class: 'r', role: 'cell' }), gpu = h('span', { class: 'r', role: 'cell' });
    const ic = h('span', { class: 'pt-ic' });
    const el = h('div', { class: 'pt-row pt-grid', role: 'row', tabindex: '0', 'data-pid': String(p.pid) },
      h('span', { class: 'pt-p', role: 'cell' }, ic, h('span', { class: 'pt-n' }, name, sub)), pid, cpu, mem, gpu);
    const open = () => inspectProcess(p.pid, { title: p.name });
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    const r = {
      el, p,
      set(p) {
        r.p = p;
        name.textContent = p.name;
        sub.textContent = p.name.toLowerCase().startsWith(p.exe.toLowerCase()) ? p.app : `${p.app} · ${p.exe}.exe`;
        pid.textContent = String(p.pid);
        cpu.textContent = pct(p.cpu, p.cpu < 10 ? 1 : 0); cpu.dataset.tone = p.cpu >= 50 ? 'warn' : '';
        mem.textContent = bytes(p.mem);
        gpu.textContent = p.gpu >= 0.05 ? pct(p.gpu, p.gpu < 10 ? 1 : 0) : '–'; gpu.classList.toggle('muted', p.gpu < 0.05);
        el.setAttribute('aria-label', `${p.name}, process ${p.pid}. Press Enter for details.`);
      },
      refreshIcon() { clear(ic, appIcon(r.p.app)); },
    };
    r.refreshIcon();
    return r;
  }

  function paint(force = false) {
    const s = live.latest;
    if (!s) return;
    const all = flat(s);
    const list = all.filter((p) => !q || `${p.name} ${p.app} ${p.exe} ${p.pid}`.toLowerCase().includes(q)).sort(by[sortBy]);
    clear(count, `${all.length} processes${q ? `, ${list.length} match` : ''} · refreshed every second`);
    const settled = force || !(holding || Date.now() < quietUntil);
    const shown = settled ? (showAll ? list.slice(0, 400) : list.slice(0, SHOW)) : [...rows.values()].map((r) => list.find((p) => p.pid === r.p.pid)).filter(Boolean);
    const ids = new Set(shown.map((p) => p.pid));
    for (const [pid, r] of rows) if (!ids.has(pid)) { r.el.remove(); rows.delete(pid); }
    let prev = null;
    for (const p of shown) {
      let r = rows.get(p.pid);
      if (!r) { r = make(p); rows.set(p.pid, r); }
      r.set(p);
      if (settled && (prev ? prev.nextSibling !== r.el : body.firstChild !== r.el)) body.insertBefore(r.el, prev ? prev.nextSibling : body.firstChild);
      else if (!r.el.parentNode) body.append(r.el);
      prev = r.el;
    }
    if (!shown.length) { if (!body.querySelector('.empty')) clear(body, h('div', { class: 'empty slim' }, h('p', null, q ? 'No process matches that.' : 'Waiting for the first reading…'))); }
    else body.querySelector('.empty')?.remove();
    const sel = inspecting();
    for (const [pid, r] of rows) r.el.setAttribute('aria-selected', String(sel === `proc:${pid}`));
    more.hidden = list.length <= SHOW;
    if (list.length > SHOW) clear(more, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { showAll = !showAll; paint(true); } }, showAll ? `Show top ${SHOW}` : `Show all ${Math.min(list.length, 400)}`));
  }

  const offs = [live.on('tick', () => paint()), live.on('reset', () => paint(true))];
  paint(true);
  return () => offs.forEach((f) => f());
}
