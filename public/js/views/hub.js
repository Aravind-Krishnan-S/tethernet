import { h, icon, clear, api, toast, busy, ago, copyText, osName, store } from '../lib.js';
import { createDistribute } from './distribute.js';
import { createHealth } from './health.js';
import { createTraining } from './training.js';

const STATUS_LABEL = { queued: 'Queued', running: 'Running', cancelling: 'Stopping…', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
const SHELL_LABEL = { auto: 'Default for the device', powershell: 'PowerShell', cmd: 'Command Prompt', sh: 'sh', python: 'Python' };

const gb = (b) => (b / 1024 ** 3).toFixed(b >= 10 * 1024 ** 3 ? 0 : 1);
const specLine = (p) => [`${p.cores} cores`, `${gb(p.memTotal)} GB memory`, p.gpu && `${p.gpu.name.replace(/NVIDIA |GeForce /g, '')}${p.gpu.vramMb ? ' ' + Math.round(p.gpu.vramMb / 1024) + ' GB' : ''}`, `speed ${(p.mt / 1000).toFixed(0)}k`].filter(Boolean).join(' · ');
const short = (s, n = 70) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function mount(main) {
  let st = null;
  let alive = true;
  const expanded = new Set(); // job ids with output open
  const outputs = new Map(); // job id -> <pre>
  const scroll = new Map(); // job id -> { top, stick }
  let openJob = null;

  const dist = createDistribute({ getState: () => st, refreshAll: () => refresh(), shells: ['auto', 'powershell', 'cmd', 'sh', 'python'] });
  const health = createHealth({ getState: () => st, refreshAll: () => refresh() });
  const trainingUi = createTraining({ getState: () => st, refreshAll: () => refresh() });
  let tasks = [];
  const statusEl = h('div');
  const workersEl = h('div');
  const jobsEl = h('div');

  // ---- run box (built once so it is never re-rendered under someone typing) ----
  const cmd = h('textarea', { class: 'input code', rows: 3, placeholder: 'Command to run, e.g.  python train.py', 'aria-label': 'Command', spellcheck: false, autocapitalize: 'off', autocorrect: 'off',
    style: { minHeight: '84px', padding: '10px 12px', fontFamily: 'var(--mono)', fontSize: '15px', resize: 'vertical' } });
  const target = h('select', { class: 'input', 'aria-label': 'Run on' }, h('option', { value: '' }, 'Any available device'));
  const shell = h('select', { class: 'input', 'aria-label': 'Shell' });
  const timeout = h('input', { class: 'input', type: 'number', min: 5, max: 86400, value: store.get('jobTimeout', 600), 'aria-label': 'Time limit in seconds', inputmode: 'numeric' });
  const runBtn = h('button', { class: 'btn primary' }, icon('play'), 'Run');
  runBtn.onclick = busy(runBtn, async () => {
    if (!cmd.value.trim()) { cmd.focus(); throw new Error('Enter a command to run.'); }
    store.set('jobTimeout', Number(timeout.value) || 600);
    const { id } = await api('/api/hub/jobs', { command: cmd.value, target: target.value || null, shell: shell.value, timeout_s: Number(timeout.value) || 600 });
    expanded.add(id); openJob = id;
    toast('Job queued');
    await refresh();
  });
  cmd.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') runBtn.click(); });

  const runPanel = h('section', { class: 'panel', 'aria-labelledby': 'run-h' },
    h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'run-h' }, 'Run a job'), h('p', null, 'Send a command to one device, or to whichever is free first.'))),
    h('div', { class: 'panel-body', style: { display: 'grid', gap: '10px' } }, cmd,
      h('div', { class: 'run-opts' },
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Run on'), target),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Shell'), shell),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Time limit (s)'), timeout)),
      h('div', null, runBtn)));

  // ---- add worker ----
  const newName = h('input', { class: 'input', placeholder: 'Name, e.g. Pixel 8', 'aria-label': 'Worker name', maxlength: 60 });
  const addBox = h('div', { hidden: true, style: { display: 'none' } });
  const addBtn = h('button', { class: 'btn sm', onclick: () => { addBox.style.display = addBox.style.display === 'none' ? 'grid' : 'none'; addBox.hidden = false; if (addBox.style.display === 'grid') newName.focus(); } }, icon('plus', 'sm'), 'Add a device');
  const createBtn = h('button', { class: 'btn primary sm' }, 'Create');
  const result = h('div');
  createBtn.onclick = busy(createBtn, async () => {
    const name = newName.value.trim();
    if (!name) { newName.focus(); throw new Error('Give the device a name.'); }
    const w = await api('/api/hub/workers', { name });
    newName.value = '';
    showToken(w.token, name);
    await refresh();
  });
  Object.assign(addBox.style, { display: 'none', gap: '10px', padding: '0 16px 16px' });
  addBox.append(h('div', { style: { display: 'flex', gap: '8px' } }, newName, createBtn), result);

  function codeBlock(label, text) {
    return h('div', { class: 'codeblock' }, h('div', { class: 'cb-head' }, h('span', null, label),
      h('button', { class: 'copy', 'aria-label': `Copy ${label}`, onclick: () => copyText(text) }, icon('copy', 'sm'))), h('pre', null, text));
  }

  function showToken(token, name) {
    const origin = location.origin;
    const hubs = [origin, ...(st?.standbys || [])].join(',');
    clear(result,
      h('div', { class: 'notice' }, icon('key-round'), h('div', { class: 'grow' },
        h('strong', null, `Token for ${name}`), h('span', null, 'Shown once. Copy the command for that device and run it there.'))),
      codeBlock('Windows / Mac / Linux', `node tether-worker.js --hub ${hubs} --token ${token} --name "${name}"`),
      codeBlock('Android (Termux)', `pkg install nodejs\ncurl -O ${origin}/worker/tether-worker.js\nnode tether-worker.js --hub ${hubs} --token ${token} --name "${name}"`),
      codeBlock('Get the worker file (any computer)', `curl -O ${origin}/worker/tether-worker.js`),
      h('p', { class: 'muted', style: { fontSize: '13px' } }, 'Needs Node 18 or newer. Add more hub addresses (comma-separated) so the worker finds a standby if this hub goes offline. iPhones can send and watch jobs but can’t run them.'));
  }

  main.append(h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'Hub'), h('div', { class: 'sub' }, h('span', null, 'Share work across your devices. Jobs run on any device that has a worker.')))),
    statusEl, health.el, runPanel, dist.form, dist.tasksSection, trainingUi.el,
    h('section', { class: 'panel', 'aria-labelledby': 'w-h' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'w-h' }, 'Devices that can run jobs')), addBtn), addBox, workersEl),
    h('section', { class: 'panel', 'aria-labelledby': 'j-h' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'j-h' }, 'Jobs')),
        h('button', { class: 'btn sm ghost', onclick: async () => { await api('/api/hub/jobs/clear', {}); refresh(); } }, 'Clear finished')), jobsEl)));

  // ---- rendering ----

  function renderStatus() {
    const s = st;
    const lines = [];
    let ic = 'workflow', title, body;
    if (s.mode === 'primary') {
      title = `${s.host} is the hub`;
      body = 'Workers and jobs connect here. If you set up a standby device, it takes over automatically when this one goes offline.';
    } else if (s.active) {
      ic = 'triangle-alert';
      title = 'Running the hub (standby took over)';
      body = `The primary hub at ${s.primaryUrl} isn’t reachable${s.error ? ` (${s.error})` : ''}. This device is accepting jobs and will hand everything back when the primary returns.`;
    } else {
      title = 'Standby hub';
      body = `Mirroring ${s.primaryUrl}${s.lastSync ? `, last synced ${ago(s.lastSync)}` : ''}. This device starts accepting jobs if the primary stays unreachable for about 30 seconds.`;
    }
    const counts = s.counts || {};
    lines.push(h('div', { class: 'hub-stats' },
      [['Queued', counts.queued || 0], ['Running', (counts.running || 0) + (counts.cancelling || 0)], ['Done', counts.done || 0], ['Failed', counts.failed || 0]]
        .map(([k, v]) => h('div', null, h('b', null, v), h('span', null, k)))));

    const standby = s.mode === 'primary' && h('details', { class: 'standby-setup' },
      h('summary', null, 'Add a standby device'),
      h('p', { class: 'muted', style: { fontSize: '13.5px', margin: '8px 0' } },
        'Run Tethernet on a second computer with these settings. It mirrors this hub, and if this one goes offline it keeps the hub running with only that device on. Workers listed with both addresses switch over on their own.'),
      codeBlock('On the standby (PowerShell)', `$env:TETHER_HUB_PRIMARY="${location.origin}"; $env:TETHER_HUB_KEY="${s.syncKey}"; npm start`),
      codeBlock('On the standby (Mac / Linux / Termux)', `TETHER_HUB_PRIMARY=${location.origin} TETHER_HUB_KEY=${s.syncKey} npm start`),
      h('p', { class: 'muted', style: { fontSize: '13px' } }, 'The key lets a device copy this hub’s workers, jobs and passcode. Keep it private. Files stay on the device that received them; only jobs and workers are mirrored.'));

    clear(statusEl, h('div', { class: `notice hub-status ${s.mode === 'standby' && s.active ? 'warn' : ''}` }, icon(ic), h('div', { class: 'grow' },
      h('strong', null, title), h('span', null, body), ...lines, standby)));
  }

  function renderOptions() {
    const keep = target.value, keepShell = shell.value;
    clear(target, h('option', { value: '' }, 'Any available device'),
      st.workers.map((w) => h('option', { value: w.id }, `${w.name}${w.online ? '' : ' (offline)'}`)));
    target.value = st.workers.some((w) => w.id === keep) ? keep : '';
    clear(shell, st.shells.map((x) => h('option', { value: x }, SHELL_LABEL[x] || x)));
    shell.value = st.shells.includes(keepShell) ? keepShell : 'auto';
  }

  function renderWorkers() {
    if (!st.workers.length) {
      clear(workersEl, h('div', { class: 'empty' }, icon('workflow', 'lg'), h('strong', null, 'No devices yet'),
        h('p', null, 'The hub computer appears here as soon as its worker starts. Add phones, tablets or other computers with Add a device.')));
      return;
    }
    clear(workersEl, h('div', { class: 'list' }, st.workers.map((w) => {
      const bench = h('button', { class: 'btn ghost sm', title: 'Measure this device’s speed again', hidden: !w.online }, w.benchRequested ? 'Measuring…' : 'Re-measure');
      bench.onclick = async () => { try { await api('/api/hub/workers/benchmark', { id: w.id }); toast('It will re-measure the next time it is idle'); refresh(); } catch (e) { toast(e.message, { error: true }); } };
      const rm = h('button', { class: 'btn ghost sm icon-only', 'aria-label': `Remove ${w.name}`, title: 'Remove', hidden: w.local }, icon('trash-2', 'sm'));
      rm.onclick = async () => {
        if (!confirm(`Remove ${w.name}? It will stop receiving jobs.`)) return;
        try { await api('/api/hub/workers/revoke', { id: w.id }); refresh(); } catch (e) { toast(e.message, { error: true }); }
      };
      return h('div', { class: 'list-row' }, h('div', { class: 'main-btn', style: { cursor: 'default' } },
        h('span', { class: `dot ${w.online ? 'on' : 'off'}` }),
        h('span', { class: 'txt' }, h('strong', null, w.name),
          h('span', null, [w.online ? (w.running ? `${w.running} running` : 'Ready') : `Offline${w.lastSeen ? `, seen ${ago(w.lastSeen)}` : ', never connected'}`,
            w.platform && osName(w.platform === 'android' ? 'Android' : w.platform === 'win32' ? 'windows' : w.platform), w.shells.length && w.shells.map((x) => SHELL_LABEL[x] || x).join(', ')].filter(Boolean).join(' · ')),
          w.profile && h('span', null, specLine(w.profile)),
          w.online && w.fans && h('span', null, icon('fan', 'sm'), ' ', w.fans.list.length
            ? w.fans.list.map((f) => `${f.name} ${f.rpm.toLocaleString()} RPM`).join(' · ')
            : 'Fan speed not available')) ), bench, rm);
    })));
  }

  const workerName = (id) => st.workers.find((w) => w.id === id)?.name;

  function renderJobs() {
    if (!st.jobs.length) {
      clear(jobsEl, h('div', { class: 'empty' }, icon('play', 'lg'), h('strong', null, 'No jobs yet'), h('p', null, 'Run a command above and it shows up here with its output.')));
      return;
    }
    // Remember where each open output was scrolled to, so the 3 s refresh doesn't jump it.
    for (const [id, p] of outputs) scroll.set(id, { top: p.scrollTop, stick: p.scrollTop + p.clientHeight >= p.scrollHeight - 24 });
    outputs.clear();
    clear(jobsEl, h('div', { class: 'list' }, st.jobs.map((j) => {
      const open = expanded.has(j.id);
      const where = j.worker_id ? workerName(j.worker_id) : j.target ? workerName(j.target) : null;
      const row = h('button', { class: 'main-btn job-row', 'aria-expanded': String(open), onclick: () => { open ? expanded.delete(j.id) : expanded.add(j.id); if (!open) openJob = j.id; renderJobs(); if (!open) loadJob(j.id); } },
        icon(open ? 'chevron-down' : 'chevron-right', 'sm chev-s'),
        h('span', { class: 'txt' }, h('strong', { class: 'mono' }, short(j.title)),
          h('span', null, [where || 'Any device', ago(j.created)].join(' · '))),
        h('span', { class: `jbadge ${j.status}` }, STATUS_LABEL[j.status] || j.status));
      return h('div', { class: 'job' }, row, open && jobDetail(j));
    })));
  }

  function jobDetail(j) {
    const pre = h('pre', { class: 'job-out', tabindex: 0 }, 'Loading output…');
    outputs.set(j.id, pre);
    const live = j.status === 'queued' || j.status === 'running' || j.status === 'cancelling';
    const acts = h('div', { class: 'job-acts' },
      live && h('button', { class: 'btn sm danger', onclick: async () => { try { await api('/api/hub/jobs/cancel', { id: j.id }); refresh(); } catch (e) { toast(e.message, { error: true }); } } }, icon('square', 'sm'), 'Stop'),
      !live && h('button', { class: 'btn sm', onclick: async () => { try { const r = await api('/api/hub/jobs/rerun', { id: j.id }); expanded.add(r.id); toast('Queued again'); refresh(); } catch (e) { toast(e.message, { error: true }); } } }, icon('rotate-ccw', 'sm'), 'Run again'),
      h('button', { class: 'btn sm ghost', onclick: () => copyText(pre.dataset.text || '') }, icon('copy', 'sm'), 'Copy output'),
      j.exit_code != null && h('span', { class: 'muted' }, `Exit code ${j.exit_code}`));
    return h('div', { class: 'job-detail' }, acts, pre);
  }

  async function loadJob(id) {
    const pre = outputs.get(id);
    if (!pre) return;
    try {
      const j = await api(`/api/hub/job?id=${encodeURIComponent(id)}`);
      const prev = scroll.get(id);
      pre.dataset.text = j.output;
      pre.textContent = j.output || (j.status === 'queued' ? 'Waiting for a device to pick this up…' : 'No output yet.');
      if (!prev || prev.stick) pre.scrollTop = pre.scrollHeight;
      else pre.scrollTop = prev.top;
    } catch (e) { pre.textContent = e.message; }
  }

  async function refresh() {
    try { st = await api('/api/hub/status'); } catch (e) { if (alive) toast(e.message, { error: true }); return; }
    if (!alive) return;
    try { tasks = (await api('/api/tasks')).tasks; } catch {}
    if (!alive) return;
    renderStatus(); renderOptions(); renderWorkers(); renderJobs(); dist.update(st, tasks);
    health.update(st); trainingUi.update(st);
    for (const id of expanded) loadJob(id);
  }

  refresh();
  const timer = setInterval(() => {
    if (document.hidden) return;
    // Avoid rebuilding the lists while a confirm dialog or text selection is in play.
    if (!window.getSelection()?.toString()) refresh();
  }, 3000);
  return () => { alive = false; clearInterval(timer); health.destroy(); trainingUi.destroy(); };
}
