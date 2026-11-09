// "Split a task across devices": choose devices, set each one's percentage (or let the engine recommend), run, watch shares.
import { h, icon, clear, api, toast, busy, ago, bytes, copyText, store } from '../lib.js';

const KIND_LABEL = { cpu: 'CPU-heavy', gpu: 'GPU-heavy', memory: 'Memory-heavy' };
const STATUS_LABEL = { queued: 'Queued', running: 'Running', cancelling: 'Stopping…', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
const gb = (b) => (b / 1024 ** 3).toFixed(b >= 10 * 1024 ** 3 ? 0 : 1);
const SHELL_LABEL = { auto: 'Default for the device', powershell: 'PowerShell', cmd: 'Command Prompt', sh: 'sh', python: 'Python' };

function counts(items, pcts) {
  const total = pcts.reduce((a, b) => a + b, 0);
  if (!(total > 0) || !(items > 0)) return pcts.map(() => 0);
  const raw = pcts.map((p) => (p / total) * items);
  const out = raw.map(Math.floor);
  let left = items - out.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left-- > 0) out[i]++; });
  return out;
}

export function createDistribute({ getState, refreshAll, shells }) {
  let st = null;
  const alloc = new Map(); // worker id -> { on, pct }
  let rec = null; // last recommendation
  let tasks = [];
  const expanded = new Set();
  const outputs = new Map();
  const scroll = new Map();

  // ---------- form (built once) ----------
  const title = h('input', { class: 'input', placeholder: 'Name (optional)', 'aria-label': 'Task name', maxlength: 100 });
  const cmd = h('textarea', { class: 'input code', rows: 3, spellcheck: false, autocapitalize: 'off', autocorrect: 'off', 'aria-label': 'Command each device runs',
    placeholder: 'e.g.  python crunch.py --from {start} --to {end}', style: { minHeight: '84px', padding: '10px 12px', fontFamily: 'var(--mono)', fontSize: '15px', resize: 'vertical' } });
  const mode = h('select', { class: 'input', 'aria-label': 'What to split' },
    h('option', { value: 'range' }, 'A range of numbers'), h('option', { value: 'lines' }, 'Lines of data'), h('option', { value: 'none' }, 'Nothing — just share the work'));
  const start = h('input', { class: 'input', type: 'number', value: 0, 'aria-label': 'Range start', inputmode: 'numeric' });
  const end = h('input', { class: 'input', type: 'number', value: 1000, 'aria-label': 'Range end (not included)', inputmode: 'numeric' });
  const lines = h('textarea', { class: 'input code', rows: 4, spellcheck: false, placeholder: 'One item per line', 'aria-label': 'Data, one item per line', style: { minHeight: '84px', padding: '10px 12px', fontFamily: 'var(--mono)', fontSize: '14px' } });
  const fileIn = h('input', { type: 'file', hidden: true, onchange: async () => { const f = fileIn.files[0]; fileIn.value = ''; if (!f) return;
    if (f.size > 5 * 1024 * 1024) return toast('That file is over 5 MB. Split it first, or use a range.', { error: true });
    lines.value = await f.text(); syncMode(); renderDevices(true); } });
  const kind = h('select', { class: 'input', 'aria-label': 'Kind of work' }, Object.entries(KIND_LABEL).map(([k, v]) => h('option', { value: k }, v)));
  const shell = h('select', { class: 'input', 'aria-label': 'Shell' }, shells.map((x) => h('option', { value: x }, SHELL_LABEL[x] || x)));
  const timeout = h('input', { class: 'input', type: 'number', min: 5, value: store.get('taskTimeout', 3600), 'aria-label': 'Time limit per share (seconds)', inputmode: 'numeric' });

  const rangeBox = h('div', { class: 'run-opts two' }, h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'From'), start), h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Up to (not included)'), end));
  const linesBox = h('div', { style: { display: 'grid', gap: '8px' } }, lines,
    h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, h('button', { class: 'btn sm', type: 'button', onclick: () => fileIn.click() }, icon('upload', 'sm'), 'Load a text file'), h('span', { class: 'muted', id: 'lines-count', style: { fontSize: '13px' } })));
  const hint = h('p', { class: 'muted', style: { fontSize: '13px' } });

  function syncMode() {
    rangeBox.style.display = mode.value === 'range' ? '' : 'none';
    linesBox.style.display = mode.value === 'lines' ? 'grid' : 'none';
    const n = itemCount();
    linesBox.querySelector('#lines-count').textContent = mode.value === 'lines' ? `${n} item${n === 1 ? '' : 's'}, ${bytes(new Blob([lines.value]).size)}` : '';
    hint.textContent = {
      range: 'Each device gets its own slice. Use {start} and {end} in the command (or $env:TETHER_START / TETHER_END). End is not included.',
      lines: 'Each device gets only its lines, saved to a file. Use {input} in the command (or $env:TETHER_INPUT) for the file path.',
      none: 'Every device runs the same command. {index} and {count} say which share it is; its percentage of the work is up to the command.',
    }[mode.value] + ' Also available: {index}, {count}, {items}.';
  }
  function itemCount() {
    if (mode.value === 'range') return Math.max(0, Math.trunc(Number(end.value)) - Math.trunc(Number(start.value)));
    if (mode.value === 'lines') { const l = lines.value.replace(/\r\n/g, '\n').split('\n'); while (l.length && l[l.length - 1] === '') l.pop(); return l.length; }
    return 100;
  }
  for (const el of [mode, start, end, lines]) el.addEventListener('input', () => { syncMode(); renderDevices(true); });
  for (const el of [kind, shell, cmd]) el.addEventListener('change', () => { rec = null; renderRec(); });

  // ---------- device table ----------
  const devicesEl = h('div');
  const totalEl = h('span', { class: 'total-pill' });
  const recEl = h('div');
  const eqBtn = h('button', { class: 'btn sm', type: 'button', onclick: equalSplit }, 'Split equally');
  const normBtn = h('button', { class: 'btn sm', type: 'button', onclick: normalize }, 'Make it 100%');
  const recBtn = h('button', { class: 'btn sm primary', type: 'button' }, icon('workflow', 'sm'), 'Recommend a split');
  recBtn.onclick = busy(recBtn, async () => {
    const r = await api('/api/tasks/recommend', { kind: kind.value, shell: shell.value, command: cmd.value, mode: mode.value, lines: mode.value === 'lines' ? lines.value : undefined });
    rec = r;
    for (const [, a] of alloc) { a.on = false; a.pct = 0; }
    for (const d of r.devices) alloc.set(d.id, { on: true, pct: d.pct });
    renderDevices(true); renderRec();
    if (!r.devices.length) toast(r.notes[0] || 'No device can take this work right now.', { error: true });
  });
  const runBtn = h('button', { class: 'btn primary', type: 'button' }, icon('play'), 'Run across devices');
  runBtn.onclick = busy(runBtn, async () => {
    if (!cmd.value.trim()) { cmd.focus(); throw new Error('Enter the command each device should run.'); }
    const split = [...alloc].filter(([, a]) => a.on && a.pct > 0).map(([worker, a]) => ({ worker, pct: a.pct }));
    if (!split.length) throw new Error('Tick at least one device and give it a share.');
    const sum = split.reduce((s, x) => s + x.pct, 0);
    if (Math.abs(sum - 100) > 0.6) throw new Error(`The shares add up to ${Math.round(sum * 10) / 10}%. Use “Make it 100%” or adjust them.`);
    store.set('taskTimeout', Number(timeout.value) || 3600);
    const r = await api('/api/tasks', { title: title.value, command: cmd.value, shell: shell.value, kind: kind.value, mode: mode.value,
      start: Number(start.value), end: Number(end.value), lines: mode.value === 'lines' ? lines.value : undefined, split, timeout_s: Number(timeout.value) || 3600 });
    expanded.add(r.id);
    toast(`Started: ${r.shards} share${r.shards === 1 ? '' : 's'}`);
    await refreshAll();
  });

  function ensureAlloc() {
    for (const w of st.workers) if (!alloc.has(w.id)) alloc.set(w.id, { on: false, pct: 0 });
    for (const id of [...alloc.keys()]) if (!st.workers.some((w) => w.id === id)) alloc.delete(id);
  }
  function equalSplit() {
    const on = st.workers.filter((w) => w.online);
    for (const [, a] of alloc) { a.on = false; a.pct = 0; }
    const base = on.length ? Math.floor(100 / on.length) : 0; let extra = on.length ? 100 - base * on.length : 0;
    for (const w of on) alloc.set(w.id, { on: true, pct: base + (extra-- > 0 ? 1 : 0) });
    rec = null; renderDevices(true); renderRec();
  }
  function normalize() {
    const picked = [...alloc].filter(([, a]) => a.on);
    const sum = picked.reduce((s, [, a]) => s + (a.pct || 0), 0);
    if (!picked.length) return toast('Tick a device first.', { error: true });
    if (sum <= 0) picked.forEach(([, a]) => { a.pct = Math.floor(100 / picked.length); });
    else picked.forEach(([, a]) => { a.pct = Math.round(((a.pct || 0) / sum) * 1000) / 10; });
    const left = Math.round((100 - picked.reduce((s, [, a]) => s + a.pct, 0)) * 10) / 10;
    picked[0][1].pct = Math.round((picked[0][1].pct + left) * 10) / 10;
    renderDevices(true);
  }

  function renderDevices(force = false) {
    if (!st) return;
    // Don't rebuild the table under someone who is typing in it.
    if (!force && devicesEl.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
    ensureAlloc();
    const n = itemCount();
    const picked = st.workers.filter((w) => alloc.get(w.id)?.on);
    const cs = counts(n, picked.map((w) => alloc.get(w.id).pct || 0));
    const top = Math.max(1, ...st.workers.map((w) => w.profile?.mt || 0));
    const total = picked.reduce((s, w) => s + (alloc.get(w.id).pct || 0), 0);
    const okTotal = Math.abs(total - 100) <= 0.6;
    totalEl.textContent = `Total ${Math.round(total * 10) / 10}%`;
    totalEl.className = `total-pill ${okTotal ? 'ok' : picked.length ? 'bad' : ''}`;

    if (!st.workers.length) { clear(devicesEl, h('div', { class: 'empty' }, h('p', null, 'No devices yet. Add one under “Devices that can run jobs”.'))); return; }
    clear(devicesEl, h('div', { class: 'dist-table' }, st.workers.map((w) => {
      const a = alloc.get(w.id), p = w.profile;
      const idx = picked.indexOf(w);
      const check = h('input', { type: 'checkbox', checked: a.on, disabled: !w.online, 'aria-label': `Include ${w.name}`, onchange: () => { a.on = check.checked; if (!a.on) a.pct = 0; renderDevices(true); } });
      const pct = h('input', { class: 'input pct', type: 'number', min: 0, max: 100, step: 0.5, value: a.on ? a.pct : '', disabled: !a.on, 'aria-label': `${w.name} share in percent`, inputmode: 'decimal',
        oninput: () => { a.pct = Number(pct.value) || 0; updateTotals(); } });
      const spec = p ? [`${p.cores} cores`, `${gb(p.memFree)}/${gb(p.memTotal)} GB free`, p.gpu && `${p.gpu.name.replace(/NVIDIA |GeForce /g, '')}${p.gpu.vramMb ? ` ${Math.round(p.gpu.vramMb / 1024)} GB` : ''}`, p.battery && `${p.battery.percent}%${p.battery.charging ? ' charging' : ' battery'}`].filter(Boolean).join(' · ')
        : (w.online ? 'Measuring itself…' : 'Offline');
      const rd = rec?.devices.find((d) => d.id === w.id);
      const ex = rec?.excluded.find((d) => d.id === w.id);
      return h('div', { class: `dist-row ${w.online ? '' : 'off'}` },
        h('label', { class: 'dist-pick' }, check, h('span', { class: `dot ${w.online ? 'on' : 'off'}` }),
          h('span', { class: 'txt' }, h('strong', null, w.name), h('span', null, spec))),
        p && h('div', { class: 'speed', title: 'Relative multi-core speed' }, h('i', { style: { width: `${Math.max(3, (p.mt / top) * 100)}%` } })),
        h('div', { class: 'dist-share' }, pct, h('span', null, '%'), a.on && n > 0 && h('small', null, `${cs[idx]?.toLocaleString?.() ?? 0} item${cs[idx] === 1 ? '' : 's'}`)),
        (rd || ex) && h('div', { class: 'dist-why' }, rd ? rd.reasons.join(' · ') : ex.reason));
    })));
  }
  function updateTotals() {
    const picked = st.workers.filter((w) => alloc.get(w.id)?.on);
    const total = picked.reduce((s, w) => s + (alloc.get(w.id).pct || 0), 0);
    totalEl.textContent = `Total ${Math.round(total * 10) / 10}%`;
    totalEl.className = `total-pill ${Math.abs(total - 100) <= 0.6 ? 'ok' : picked.length ? 'bad' : ''}`;
  }

  function renderRec() {
    if (!rec) { clear(recEl); return; }
    const basis = { benchmark: 'from each device’s measured speed', 'previous runs': 'from how fast these devices were on a similar task before', mixed: 'from measured speed, adjusted by earlier runs' }[rec.basis];
    clear(recEl, h('div', { class: 'notice' }, icon('badge-check'), h('div', { class: 'grow' },
      h('strong', null, `Recommended split ${basis || ''}`),
      ...rec.notes.map((n) => h('span', null, n)),
      rec.excluded.length > 0 && h('span', { class: 'muted' }, 'Left out: ' + rec.excluded.map((e) => `${e.name} (${e.reason})`).join('; ')))));
  }

  // ---------- tasks ----------
  const tasksEl = h('div');
  function renderTasks() {
    for (const [id, p] of outputs) scroll.set(id, { top: p.scrollTop, stick: p.scrollTop + p.clientHeight >= p.scrollHeight - 24 });
    outputs.clear();
    if (!tasks.length) { clear(tasksEl, h('div', { class: 'empty' }, icon('workflow', 'lg'), h('strong', null, 'No split tasks yet'), h('p', null, 'Pick devices above and run a task. Each device’s share and the combined output show up here.'))); return; }
    clear(tasksEl, h('div', { class: 'list' }, tasks.map((t) => {
      const open = expanded.has(t.id);
      const pctDone = t.total ? Math.round((t.done / t.total) * 100) : 0;
      const row = h('button', { class: 'main-btn job-row', 'aria-expanded': String(open), onclick: () => { open ? expanded.delete(t.id) : expanded.add(t.id); renderTasks(); if (!open) loadTask(t.id); } },
        icon(open ? 'chevron-down' : 'chevron-right', 'sm chev-s'),
        h('span', { class: 'txt' }, h('strong', null, t.title),
          h('span', null, [KIND_LABEL[t.kind], `${t.done} of ${t.total} shares done`, ago(t.created)].join(' · ')),
          h('div', { class: 'meter task-meter' }, h('i', { style: { width: `${pctDone}%` } }))),
        h('span', { class: `jbadge ${t.status}` }, STATUS_LABEL[t.status] || t.status));
      return h('div', { class: 'job' }, row, open && h('div', { class: 'job-detail', 'data-task': t.id }, h('div', { class: 'muted' }, 'Loading…')));
    })));
    for (const id of expanded) loadTask(id);
  }

  async function loadTask(id) {
    const holder = tasksEl.querySelector(`[data-task="${id}"]`);
    if (!holder) return;
    try {
      const [t, o] = await Promise.all([api(`/api/tasks/get?id=${encodeURIComponent(id)}`), api(`/api/tasks/output?id=${encodeURIComponent(id)}`)]);
      const summary = tasks.find((x) => x.id === id);
      const live = summary && ['queued', 'running', 'cancelling'].includes(summary.status);
      const pre = h('pre', { class: 'job-out', tabindex: 0 }, o.output || 'No output yet.');
      pre.dataset.text = o.output;
      outputs.set(id, pre);
      const prev = scroll.get(id);
      const acts = h('div', { class: 'job-acts' },
        live && h('button', { class: 'btn sm danger', onclick: async () => { try { await api('/api/tasks/cancel', { id }); refreshAll(); } catch (e) { toast(e.message, { error: true }); } } }, icon('square', 'sm'), 'Stop all'),
        !live && summary?.counts && ((summary.counts.failed || 0) + (summary.counts.cancelled || 0) > 0) && h('button', { class: 'btn sm', onclick: async () => { try { const r = await api('/api/tasks/retry', { id }); toast(`Re-queued ${r.retried} share${r.retried === 1 ? '' : 's'} for any device`); refreshAll(); } catch (e) { toast(e.message, { error: true }); } } }, icon('rotate-ccw', 'sm'), 'Retry failed shares'),
        !live && h('button', { class: 'btn sm ghost', onclick: async () => { try { await api('/api/tasks/delete', { id }); expanded.delete(id); refreshAll(); } catch (e) { toast(e.message, { error: true }); } } }, icon('trash-2', 'sm'), 'Remove'),
        h('button', { class: 'btn sm ghost', onclick: () => copyText(pre.dataset.text || '') }, icon('copy', 'sm'), 'Copy combined output'));
      const shardList = h('div', { class: 'shards' }, t.shards.map((s) => h('div', { class: 'shard' },
        h('span', { class: 'sn' }, `Share ${s.index + 1}`),
        h('span', { class: 'sd' }, s.device, s.moved && h('em', null, ' (moved)')),
        h('span', { class: 'si' }, `${s.pct != null ? `${s.pct}% · ` : ''}${s.items.toLocaleString()} item${s.items === 1 ? '' : 's'}${s.start != null ? ` (${s.start}–${s.end - 1})` : ''}`),
        h('span', { class: `jbadge ${s.status}` }, STATUS_LABEL[s.status] || s.status))));
      clear(holder, shardList, acts, pre);
      pre.scrollTop = !prev || prev.stick ? pre.scrollHeight : prev.top;
    } catch (e) { clear(holder, h('div', { class: 'error-text' }, e.message)); }
  }

  const form = h('section', { class: 'panel', 'aria-labelledby': 'dist-h' },
    h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'dist-h' }, 'Split a task across devices'),
      h('p', null, 'One task, shared between devices. Choose how much of the work each takes, or let Tethernet recommend it from their real speed.'))),
    h('div', { class: 'panel-body', style: { display: 'grid', gap: '12px' } },
      title, cmd,
      h('div', { class: 'run-opts' },
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'What to split'), mode),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Kind of work'), kind),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Shell'), shell)),
      rangeBox, linesBox, fileIn, hint,
      h('div', { class: 'dist-bar' }, h('strong', null, 'Who does how much'), totalEl,
        h('div', { class: 'dist-btns' }, recBtn, eqBtn, normBtn)),
      devicesEl, recEl,
      h('div', { class: 'run-opts two' }, h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Time limit per share (s)'), timeout)),
      h('div', null, runBtn)));

  syncMode();

  return {
    form,
    tasksSection: h('section', { class: 'panel', 'aria-labelledby': 'tasks-h' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'tasks-h' }, 'Split tasks'))), tasksEl),
    update(state, taskList) {
      st = state; tasks = taskList || tasks;
      renderDevices(false);
      renderTasks();
    },
  };
}
