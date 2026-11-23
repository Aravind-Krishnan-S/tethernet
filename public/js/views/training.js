// Distributed training section (Hub tab). Owner: the "training" worker.
// A form to start a run (distributed training, a sweep, or shards), a device check, and a live list of runs with
// charts drawn from the lines scripts print: `[tether] step=120 loss=0.43`.
import { h, icon, clear, api, toast, busy, ago, duration } from '../lib.js';
import { inspectRun } from '../inspectors.js';

const CSS_HREF = '/css/training.css';
const MODES = {
  ddp: { label: 'Train together', blurb: 'One training job split across the devices you pick (PyTorch DistributedDataParallel, started with torchrun).', cmd: 'python train.py --epochs 3', hint: 'Give the script like “python train.py --epochs 3”. Tethernet adds torchrun and tells every device who the master is.' },
  sweep: { label: 'Try settings', blurb: 'Run the same command once for every combination of settings, spread over the devices you pick.', cmd: 'python train.py --lr {lr} --batch {batch}', hint: 'Write {name} where a setting goes, then list the values below.' },
  shards: { label: 'Split the work', blurb: 'Run the same command on every device; each one gets its own slice number.', cmd: 'python eval.py --shard $TETHER_SHARD --of $TETHER_SHARDS', hint: 'Each device gets TETHER_SHARD (0, 1, 2 …) and TETHER_SHARDS (how many). {shard} and {shards} work too.' },
};
const STATUS = { waiting: 'Waiting for devices', running: 'Running', stopping: 'Stopping', done: 'Finished', failed: 'Failed', cancelled: 'Stopped' };
const JOB_STATUS = { pending: 'Not started', queued: 'Waiting', running: 'Running', done: 'Finished', failed: 'Failed', cancelling: 'Stopping', cancelled: 'Stopped' };
const COLORS = ['#4c8bf5', '#e8833a', '#3aa17e', '#c05ac8', '#d1a332', '#37b6c9', '#e05a6d', '#8a8f98'];
const FINAL = new Set(['done', 'failed', 'cancelled']);
const THIN = (n) => (Number.isInteger(n) ? String(n) : Number(n).toPrecision(4).replace(/\.?0+$/, '').replace(/\.?0+e/, 'e'));

function loadCss() {
  if (document.querySelector(`link[href="${CSS_HREF}"]`)) return;
  document.head.append(h('link', { rel: 'stylesheet', href: CSS_HREF }));
}

/** { el, update(st), destroy() } - st is the /api/hub/status payload. */
export function createTraining({ getState, refreshAll }) {
  loadCss();
  const f = { mode: 'ddp', devices: new Set(), master: '', grid: [{ name: 'lr', values: '0.1, 0.01' }, { name: '', values: '' }] };
  let devices = [];
  let runs = [];
  let openId = null;
  let alive = true;
  let timerList = null, timerRun = null;
  let preflightId = null;
  const cards = new Map(); // run id -> card controller

  // ---------- form ----------

  const modeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'What to run' });
  const blurb = h('p', { class: 'muted tr-blurb' });
  const name = h('input', { class: 'input', id: 'tr-name', placeholder: 'My experiment', maxlength: '80', autocomplete: 'off' });
  const command = h('input', { class: 'input mono', id: 'tr-cmd', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-describedby': 'tr-cmd-hint' });
  const cmdHint = h('div', { class: 'field-hint', id: 'tr-cmd-hint' });
  const chips = h('div', { class: 'tr-chips', role: 'group', 'aria-label': 'Devices to use' });
  const allBtn = h('button', { class: 'btn sm', type: 'button', onclick: () => { for (const d of devices) if (d.online && !d.paused) f.devices.add(d.id); drawDevices(); } }, 'All online');
  const noneBtn = h('button', { class: 'btn sm ghost', type: 'button', onclick: () => { f.devices.clear(); drawDevices(); } }, 'Clear');
  const master = h('select', { class: 'input', id: 'tr-master', 'aria-label': 'Master device', onchange: () => { f.master = master.value; } });
  const procs = h('input', { class: 'input', id: 'tr-procs', value: '1', inputmode: 'numeric', 'aria-label': 'Processes per device', placeholder: '1, or gpu' });
  const port = h('input', { class: 'input', id: 'tr-port', value: '29500', inputmode: 'numeric', 'aria-label': 'Port' });
  const masterHost = h('input', { class: 'input', id: 'tr-mhost', placeholder: 'Leave empty to use Tailscale', spellcheck: 'false', 'aria-label': 'Master address (optional)' });
  const ddpBox = h('div', { class: 'tr-opts' },
    field('Master device', master, 'tr-master', 'The device that coordinates. It is rank 0.'),
    field('Processes per device', procs, 'tr-procs', 'Usually 1 per GPU. Type “gpu” to use every GPU.'),
    field('Port', port, 'tr-port', 'Must be free on the master.'),
    field('Master address (optional)', masterHost, 'tr-mhost', 'Only if the master isn’t found through Tailscale.'));
  const gridRows = h('div', { class: 'tr-grid-rows' });
  const gridCount = h('div', { class: 'field-hint', 'aria-live': 'polite' });
  const perDevice = h('input', { class: 'input', id: 'tr-per', value: '1', inputmode: 'numeric', 'aria-label': 'Runs at once per device' });
  const metric = h('input', { class: 'input', id: 'tr-metric', placeholder: 'loss', spellcheck: 'false', 'aria-label': 'Metric to compare' });
  const goal = h('select', { class: 'input', id: 'tr-goal', 'aria-label': 'Best is' }, h('option', { value: 'min' }, 'Lowest is best'), h('option', { value: 'max' }, 'Highest is best'));
  const sweepBox = h('div', { class: 'tr-opts' },
    h('div', { class: 'field tr-wide' }, h('span', { class: 'lbl' }, 'Settings to try'), gridRows, h('div', { class: 'tr-row' }, h('button', { class: 'btn sm', type: 'button', onclick: () => { saveGrid(); f.grid.push({ name: '', values: '' }); drawGrid(); } }, icon('plus', 'sm'), 'Add a setting'), gridCount)),
    field('Runs at once per device', perDevice, 'tr-per', 'Most workers run one job at a time, so leave this at 1.'),
    field('Compare by', metric, 'tr-metric', 'A name you print, like loss. Optional.'),
    field('Best is', goal, 'tr-goal'));
  const env = h('textarea', { class: 'input mono', id: 'tr-env', rows: '3', spellcheck: 'false', placeholder: 'CUDA_VISIBLE_DEVICES=0\nWANDB_MODE=offline', 'aria-label': 'Extra environment variables, one KEY=value per line' });
  const workdir = h('input', { class: 'input', id: 'tr-dir', placeholder: 'Folder to start in (same path on every device)', spellcheck: 'false', 'aria-label': 'Folder to start in' });
  const limit = h('input', { class: 'input', id: 'tr-limit', value: '', placeholder: 'No limit', inputmode: 'numeric', 'aria-label': 'Stop each job after this many minutes' });
  const advanced = h('details', { class: 'tr-adv' }, h('summary', null, 'More options'),
    h('div', { class: 'tr-opts' },
      field('Extra environment variables', env, 'tr-env', 'One KEY=value per line.'),
      field('Start in folder', workdir, 'tr-dir', 'The program starts here on every device.'),
      field('Time limit (minutes)', limit, 'tr-limit', 'Each job is stopped after this long.')));
  const pfBtn = h('button', { class: 'btn', type: 'button' }, icon('activity'), 'Check devices');
  const startBtn = h('button', { class: 'btn primary', type: 'button' }, icon('play'), 'Start');
  const pfOut = h('div', { class: 'tr-pf', 'aria-live': 'polite' });
  const formMsg = h('div', { class: 'error-text', role: 'alert', hidden: true });

  function field(label, input, id, hint) {
    return h('div', { class: 'field' }, h('label', { for: id }, label), input, hint ? h('div', { class: 'field-hint' }, hint) : null);
  }

  function drawModes() {
    clear(modeSeg, ...Object.entries(MODES).map(([k, m]) => h('button', {
      type: 'button', 'aria-pressed': f.mode === k ? 'true' : 'false', onclick: () => { f.mode = k; drawModes(); drawMode(); },
    }, m.label)));
  }
  function drawMode() {
    const m = MODES[f.mode];
    blurb.textContent = m.blurb;
    command.placeholder = m.cmd;
    clear(cmdHint, icon('circle-alert', 'sm'), m.hint);
    ddpBox.hidden = f.mode !== 'ddp';
    sweepBox.hidden = f.mode !== 'sweep';
    drawDevices();
    countGrid();
  }
  function drawDevices() {
    if (!devices.length) {
      clear(chips, h('p', { class: 'muted' }, 'No devices yet. Add a worker in “Devices that can run jobs” below.'));
    } else {
      clear(chips, ...devices.map((d) => {
        const on = f.devices.has(d.id);
        return h('button', {
          type: 'button', class: `tr-chip${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false', disabled: !d.online || !!d.paused,
          title: d.paused ? `Paused: ${d.paused}` : d.online ? '' : 'Offline',
          onclick: () => { if (on) f.devices.delete(d.id); else f.devices.add(d.id); if (f.master === d.id && on) f.master = ''; drawDevices(); },
        }, h('span', { class: `dot ${d.online ? 'on' : 'off'}` }), d.name, d.online ? (d.paused ? h('small', null, 'paused') : null) : h('small', null, 'offline'));
      }));
    }
    const chosen = devices.filter((d) => f.devices.has(d.id));
    if (!chosen.some((d) => d.id === f.master)) f.master = chosen[0]?.id || '';
    clear(master, ...chosen.map((d) => h('option', { value: d.id, selected: d.id === f.master }, d.name)));
    master.value = f.master;
  }
  function saveGrid() {
    f.grid = [...gridRows.querySelectorAll('.tr-grid-row')].map((r) => ({ name: r.querySelector('.g-name').value, values: r.querySelector('.g-values').value }));
  }
  function drawGrid() {
    clear(gridRows, ...f.grid.map((g, i) => h('div', { class: 'tr-grid-row' },
      h('input', { class: 'input mono g-name', value: g.name, placeholder: 'name', 'aria-label': `Setting ${i + 1} name`, spellcheck: 'false', oninput: countGrid }),
      h('input', { class: 'input g-values', value: g.values, placeholder: 'values, separated by commas', 'aria-label': `Setting ${i + 1} values`, spellcheck: 'false', oninput: countGrid }),
      h('button', { class: 'btn sm ghost icon-only', type: 'button', 'aria-label': `Remove setting ${i + 1}`, onclick: () => { saveGrid(); f.grid.splice(i, 1); if (!f.grid.length) f.grid.push({ name: '', values: '' }); drawGrid(); } }, icon('x', 'sm')))));
    countGrid();
  }
  const readGrid = () => {
    const grid = {};
    for (const r of gridRows.querySelectorAll('.tr-grid-row')) {
      const n = r.querySelector('.g-name').value.trim();
      const v = r.querySelector('.g-values').value.split(',').map((x) => x.trim()).filter(Boolean);
      if (n || v.length) grid[n] = v;
    }
    return grid;
  };
  function countGrid() {
    if (f.mode !== 'sweep') return;
    const g = Object.entries(readGrid()).filter(([n]) => n);
    const total = g.reduce((a, [, v]) => a * Math.max(v.length, 1), 1);
    gridCount.textContent = g.length ? `${total} run${total === 1 ? '' : 's'}${total > 200 ? ' (the limit is 200)' : ''}` : 'Add at least one setting.';
    gridCount.classList.toggle('warn', total > 200);
  }

  function readForm() {
    const body = {
      mode: f.mode, name: name.value.trim(), command: command.value.trim(), devices: [...f.devices],
      env: env.value, workdir: workdir.value.trim(),
    };
    const mins = Number(limit.value);
    if (limit.value.trim()) body.timeoutS = Math.round(mins * 60);
    if (f.mode === 'ddp') {
      body.master = master.value;
      body.procsPerNode = /^\d+$/.test(procs.value.trim()) ? Number(procs.value) : procs.value.trim() || 1;
      body.port = Number(port.value) || undefined;
      if (masterHost.value.trim()) body.masterHost = masterHost.value.trim();
    }
    if (f.mode === 'sweep') {
      body.grid = readGrid();
      body.perDevice = Number(perDevice.value) || 1;
      if (metric.value.trim()) { body.metric = metric.value.trim(); body.goal = goal.value; }
    }
    return body;
  }

  function fillForm(spec) {
    f.mode = spec.mode; f.devices = new Set(spec.devices || []); f.master = spec.master || '';
    name.value = spec.name || ''; command.value = spec.command || ''; env.value = spec.env || ''; workdir.value = spec.workdir || '';
    limit.value = spec.timeoutS && spec.timeoutS < 86_400 ? String(Math.round(spec.timeoutS / 60)) : '';
    procs.value = String(spec.procsPerNode ?? 1); port.value = String(spec.port || 29500); masterHost.value = spec.masterHost || '';
    perDevice.value = String(spec.perDevice || 1); metric.value = spec.metric || ''; goal.value = spec.goal || 'min';
    if (spec.grid) f.grid = Object.entries(spec.grid).map(([n, v]) => ({ name: n, values: v.join(', ') }));
    drawModes(); drawGrid(); drawMode();
    form.scrollIntoView({ block: 'start', behavior: 'smooth' });
    name.focus({ preventScroll: true });
  }

  startBtn.onclick = busy(startBtn, async () => {
    formMsg.hidden = true;
    if (!f.devices.size) { formMsg.hidden = false; clear(formMsg, icon('circle-alert', 'sm'), 'Choose at least one device.'); return; }
    try {
      const run = await api('/api/training', readForm());
      toast('Started');
      openId = run.id;
      await loadList();
      refreshAll?.();
    } catch (e) { formMsg.hidden = false; clear(formMsg, icon('circle-alert', 'sm'), e.message); }
  });

  pfBtn.onclick = busy(pfBtn, async () => {
    formMsg.hidden = true;
    if (!f.devices.size) { formMsg.hidden = false; clear(formMsg, icon('circle-alert', 'sm'), 'Choose at least one device to check.'); return; }
    try {
      const r = await api('/api/training/preflight', { devices: [...f.devices] });
      preflightId = r.id;
      drawPreflight(r);
      pollPreflight();
    } catch (e) { formMsg.hidden = false; clear(formMsg, icon('circle-alert', 'sm'), e.message); }
  });
  let pfTimer = null;
  function pollPreflight() {
    clearTimeout(pfTimer);
    pfTimer = setTimeout(async () => {
      if (!alive || !preflightId) return;
      try {
        const r = await api(`/api/training/preflight?id=${encodeURIComponent(preflightId)}`);
        drawPreflight(r);
        if (!r.done) pollPreflight();
      } catch { /* try again on the next click */ }
    }, 1500);
  }
  function drawPreflight(r) {
    const yes = (v, label) => (v === null ? h('span', { class: 'tr-fact wait' }, `${label}: checking…`) : h('span', { class: `tr-fact ${v ? 'ok' : 'no'}` }, icon(v ? 'check' : 'x', 'sm'), label));
    clear(pfOut, ...r.results.map((x) => h('div', { class: 'tr-pf-row' },
      h('strong', null, x.name),
      x.state === 'failed' ? h('span', { class: 'tr-fact no' }, 'The check didn’t finish on this device.')
        : x.state !== 'done' ? h('span', { class: 'muted' }, x.state === 'waiting' ? 'Waiting for the device…' : 'Checking…')
          : [yes(x.python, 'Python'), yes(x.torchrun, 'torchrun'), yes(!!x.torch, x.torch ? `PyTorch ${x.torch}` : 'PyTorch'), yes(x.cuda, 'GPU in PyTorch'), yes(x.nvidiaSmi, 'nvidia-smi')],
      h('span', { class: 'muted' }, x.address ? `Tailscale address ${x.address}` : 'Tailscale address unknown'))));
  }

  const form = h('div', { class: 'tr-form' },
    h('div', { class: 'field' }, h('span', { class: 'lbl', id: 'tr-mode-l' }, 'What do you want to do?'), modeSeg, blurb),
    h('div', { class: 'tr-two' }, field('Name', name, 'tr-name'), h('div', { class: 'field tr-grow' }, h('label', { for: 'tr-cmd' }, 'Command'), command, cmdHint)),
    h('div', { class: 'field' }, h('div', { class: 'tr-row' }, h('span', { class: 'lbl' }, 'Devices'), allBtn, noneBtn), chips),
    ddpBox, sweepBox, advanced,
    formMsg,
    h('div', { class: 'tr-row' }, pfBtn, startBtn),
    pfOut);

  // ---------- runs list ----------

  const list = h('div', { class: 'tr-runs' });
  const empty = h('p', { class: 'muted tr-empty' }, 'No runs yet. Your runs will appear here with live charts.');

  function makeCard(run) {
    const head = h('div', { class: 'tr-card-head' });
    const body = h('div', { class: 'tr-card-body', hidden: true });
    const el = h('article', { class: 'tr-card', 'aria-label': `Run ${run.name}` }, head, body);
    const c = { el, head, body, run, full: null, charts: [], open: false, outputOpen: new Set() };
    const toggle = h('button', { class: 'btn sm ghost', type: 'button', 'aria-expanded': 'false', onclick: () => setOpen(c, !c.open) });
    c.toggle = toggle;
    return c;
  }

  function setOpen(c, on) {
    c.open = on;
    openId = on ? c.run.id : (openId === c.run.id ? null : openId);
    c.body.hidden = !on;
    c.toggle.setAttribute('aria-expanded', String(on));
    c.toggle.textContent = on ? 'Hide details' : 'Show details';
    if (on) loadOpen();
  }

  function drawHead(c) {
    const r = c.run;
    const p = r.progress;
    const live = !FINAL.has(r.status);
    const bits = [];
    bits.push(r.devices.map((d) => d.name).join(', '));
    if (r.mode === 'sweep') bits.push(`${p.done + p.failed + p.cancelled} of ${p.total} runs finished${p.failed ? `, ${p.failed} failed` : ''}`);
    const started = r.startedAt || r.createdAt;
    bits.push(live ? `running for ${duration(Math.max(0, (Date.now() - started) / 1000))}` : r.finishedAt ? `took ${duration(Math.max(0, (r.finishedAt - started) / 1000))}, ${ago(r.finishedAt)}` : ago(started));
    const latest = r.latest ? Object.entries(r.latest).filter(([, v]) => typeof v === 'number').slice(0, 4).map(([k, v]) => `${k} ${THIN(v)}`).join(' · ') : '';
    clear(c.head,
      h('div', { class: 'tr-card-main' },
        h('div', { class: 'tr-card-title' }, h('span', { class: `tr-badge ${r.status}` }, STATUS[r.status] || r.status), h('strong', null, r.name), h('span', { class: 'muted' }, MODES[r.mode]?.label || r.mode)),
        h('div', { class: 'muted tr-card-sub' }, bits.join(' · ')),
        r.note ? h('div', { class: 'tr-note' }, icon('circle-alert', 'sm'), r.note) : null,
        latest ? h('div', { class: 'tr-latest' }, latest) : null,
        r.best ? h('div', { class: 'tr-latest' }, `Best so far: run ${r.best.index + 1} (${r.metric} ${THIN(r.best.value)})`) : null),
      h('div', { class: 'tr-card-actions' },
        h('button', { class: 'btn sm ghost', type: 'button', onclick: () => inspectRun(r.id, { onChange: () => loadList() }) }, icon('panel-right-open', 'sm'), 'Inspect'),
        c.toggle,
        live ? h('button', { class: 'btn sm danger', type: 'button', onclick: (e) => busy(e.currentTarget, async () => { await api('/api/training/stop', { id: r.id }); await loadList(); })(e) }, icon('square', 'sm'), 'Stop') : null,
        live ? null : h('button', { class: 'btn sm', type: 'button', onclick: (e) => busy(e.currentTarget, async () => { const full = c.full?.spec ? c.full : await api(`/api/training/run?id=${r.id}`); fillForm(full.spec); })(e) }, icon('rotate-ccw', 'sm'), 'Re-run'),
        live ? null : h('button', { class: 'btn sm ghost danger', type: 'button', onclick: (e) => busy(e.currentTarget, async () => { await api('/api/training/delete', { id: r.id }); toast('Deleted'); await loadList(); })(e) }, icon('trash-2', 'sm'), 'Delete')));
    c.toggle.textContent = c.open ? 'Hide details' : 'Show details';
  }

  function drawBody(c) {
    const r = c.full;
    if (!r) { clear(c.body, h('p', { class: 'muted' }, 'Loading…')); return; }
    // Keep open output panels open and scrolled where they were.
    const parts = [];
    parts.push(h('div', { class: 'tr-charts' }));
    const rows = r.jobs.map((j, i) => {
      const key = `${j.worker || 'x'}-${i}`;
      const vals = j.latest ? Object.entries(j.latest).slice(0, 8).map(([k, v]) => `${k} ${typeof v === 'number' ? THIN(v) : v}`).join(' · ') : '';
      const det = h('details', { class: 'tr-out', open: c.outputOpen.has(key), ontoggle: (e) => { if (e.currentTarget.open) c.outputOpen.add(key); else c.outputOpen.delete(key); } },
        h('summary', null, 'Output'), h('pre', { class: 'tr-pre', tabindex: '0', 'aria-label': `Output from ${j.name || 'device'}` }, j.tail || (j.status === 'pending' ? 'Not started yet.' : 'No output yet.')));
      const pre = det.querySelector('pre');
      pre.scrollTop = pre.scrollHeight;
      return h('div', { class: 'tr-job' },
        h('div', { class: 'tr-job-head' }, h('span', { class: `tr-badge ${j.status}` }, JOB_STATUS[j.status] || j.status), h('strong', null, j.name || 'Waiting for a free device'),
          h('span', { class: 'muted' }, r.mode === 'ddp' ? `${j.rank === 0 ? 'master, ' : ''}rank ${j.rank}` : j.label),
          j.params ? h('span', { class: 'tr-params' }, Object.entries(j.params).map(([k, v]) => `${k}=${v}`).join('  ')) : null,
          j.exit != null && j.status === 'failed' ? h('span', { class: 'tr-fail' }, `exit code ${j.exit}`) : null),
        vals ? h('div', { class: 'tr-latest' }, vals) : null, det);
    });
    if (r.mode === 'sweep') parts.push(sweepTable(r));
    parts.push(...rows);
    clear(c.body, ...parts);
    drawCharts(c, r, c.body.querySelector('.tr-charts'));
  }

  function sweepTable(r) {
    const keys = Object.keys(r.grid || {});
    const metrics = [...new Set(r.jobs.flatMap((j) => Object.keys(j.latest || {}).filter((k) => typeof j.latest[k] === 'number')))].slice(0, 5);
    return h('div', { class: 'tr-table-wrap' }, h('table', { class: 'table tr-table' },
      h('thead', null, h('tr', null, h('th', null, 'Run'), ...keys.map((k) => h('th', null, k)), ...metrics.map((k) => h('th', { class: 'r' }, k)), h('th', null, 'Device'), h('th', null, 'Status'))),
      h('tbody', null, r.jobs.map((j, i) => h('tr', { class: r.best && r.best.index === i ? 'best' : '' },
        h('td', null, i + 1), ...keys.map((k) => h('td', { class: 'mono' }, j.params?.[k] ?? '')), ...metrics.map((k) => h('td', { class: 'r' }, j.latest && typeof j.latest[k] === 'number' ? THIN(j.latest[k]) : '–')),
        h('td', null, j.name || '–'), h('td', null, JOB_STATUS[j.status] || j.status))))));
  }

  // ---------- charts (canvas, no library) ----------

  function drawCharts(c, r, box) {
    // One chart per metric; one line per device (or per run in a sweep).
    const series = r.jobs.map((j, i) => ({ label: r.mode === 'sweep' ? `run ${i + 1}` : j.name || `device ${i + 1}`, points: j.series || [] }));
    const keys = new Set();
    for (const s of series) for (const p of s.points) for (const k of Object.keys(p)) if (k !== 't' && k !== 'step' && k !== 'epoch') keys.add(k);
    const names = [...keys].slice(0, 6);
    if (!names.length) {
      box.append(h('div', { class: 'tr-nochart muted' }, icon('activity'), 'No charts yet. Print “[tether] step=1 loss=0.9” from your script and they appear here.'));
      return;
    }
    for (const k of names) {
      const canvas = h('canvas', { class: 'tr-canvas', role: 'img', 'aria-label': `${k} over time` });
      const lines = series.map((s, i) => ({ label: s.label, color: COLORS[i % COLORS.length], pts: s.points.filter((p) => typeof p[k] === 'number').map((p, idx) => [p.step ?? idx, p[k]]) })).filter((l) => l.pts.length);
      const legend = h('div', { class: 'tr-legend' }, lines.length > 1 ? lines.map((l) => h('span', null, h('i', { style: { background: l.color } }), l.label)) : null);
      const last = lines.map((l) => THIN(l.pts[l.pts.length - 1][1])).join(' / ');
      box.append(h('figure', { class: 'tr-chart' }, h('figcaption', null, h('strong', null, k), h('span', { class: 'muted' }, last)), canvas, legend));
      const draw = () => plot(canvas, lines);
      requestAnimationFrame(draw);
      if (window.ResizeObserver) { const ro = new ResizeObserver(draw); ro.observe(canvas); c.charts.push(ro); }
    }
  }
  const cssVar = (n, d) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d;
  function plot(canvas, lines) {
    const w = canvas.clientWidth, hgt = canvas.clientHeight;
    if (!w || !hgt) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
    const g = canvas.getContext('2d');
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, hgt);
    const all = lines.flatMap((l) => l.pts);
    if (!all.length) return;
    let x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0]));
    let y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
    if (x1 === x0) { x0 -= 1; x1 += 1; }
    if (y1 === y0) { const d = Math.abs(y0) * 0.1 || 1; y0 -= d; y1 += d; }
    const padL = 44, padR = 8, padT = 6, padB = 18;
    const X = (v) => padL + ((v - x0) / (x1 - x0)) * (w - padL - padR);
    const Y = (v) => padT + (1 - (v - y0) / (y1 - y0)) * (hgt - padT - padB);
    const line = cssVar('--line', '#ddd'), ink = cssVar('--ink-3', '#888');
    g.strokeStyle = line; g.fillStyle = ink; g.font = '11px system-ui, sans-serif'; g.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const v = y0 + ((y1 - y0) * i) / 3, y = Y(v);
      g.beginPath(); g.moveTo(padL, y); g.lineTo(w - padR, y); g.stroke();
      g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillText(THIN(v), padL - 6, y);
    }
    g.textAlign = 'left'; g.textBaseline = 'top'; g.fillText(THIN(x0), padL, hgt - padB + 4);
    g.textAlign = 'right'; g.fillText(THIN(x1), w - padR, hgt - padB + 4);
    g.lineJoin = 'round'; g.lineWidth = 1.8;
    for (const l of lines) {
      g.strokeStyle = l.color; g.beginPath();
      l.pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))));
      g.stroke();
      if (l.pts.length === 1) { g.fillStyle = l.color; g.beginPath(); g.arc(X(l.pts[0][0]), Y(l.pts[0][1]), 3, 0, 6.3); g.fill(); }
    }
  }

  // ---------- loading ----------

  const visible = () => alive && document.visibilityState === 'visible' && el.isConnected;

  async function loadList() {
    try {
      const d = await api('/api/training');
      devices = d.devices;
      runs = d.runs;
      drawDevicesIfChanged();
      reconcile();
    } catch { /* offline: keep what is shown */ }
    if (openId) loadOpen();
  }
  let devKey = '';
  function drawDevicesIfChanged() {
    const k = JSON.stringify(devices.map((d) => [d.id, d.name, d.online, d.paused]));
    if (k !== devKey) { devKey = k; drawDevices(); }
  }
  function reconcile() {
    const ids = new Set(runs.map((r) => r.id));
    for (const [id, c] of cards) if (!ids.has(id)) { c.charts.forEach((o) => o.disconnect()); c.el.remove(); cards.delete(id); if (openId === id) openId = null; }
    let prev = null;
    for (const r of runs) {
      let c = cards.get(r.id);
      if (!c) { c = makeCard(r); cards.set(r.id, c); if (r.id === openId) setOpen(c, true); }
      c.run = r;
      drawHead(c);
      if (prev ? prev.nextSibling !== c.el : list.firstChild !== c.el) list.insertBefore(c.el, prev ? prev.nextSibling : list.firstChild);
      prev = c.el;
    }
    empty.hidden = runs.length > 0;
  }
  let loadingOpen = false;
  async function loadOpen() {
    const c = cards.get(openId);
    if (!c || loadingOpen) return;
    loadingOpen = true;
    try {
      const full = await api(`/api/training/run?id=${encodeURIComponent(c.run.id)}`);
      if (!cards.has(c.run.id) || openId !== c.run.id) return;
      c.full = full;
      c.charts.forEach((o) => o.disconnect()); c.charts = [];
      // Don't rebuild while someone is selecting text or reading an output panel they scrolled up.
      if (!c.body.contains(document.activeElement) || document.activeElement.tagName === 'SUMMARY') {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !c.body.contains(sel.anchorNode)) drawBody(c);
      }
    } catch { /* ignore, next poll */ } finally { loadingOpen = false; }
  }

  function startTimers() {
    clearInterval(timerList); clearInterval(timerRun);
    timerList = setInterval(() => { if (visible()) loadList(); }, 3000);
    timerRun = setInterval(() => { if (visible() && openId) loadOpen(); }, 2000);
  }

  // ---------- assemble ----------

  const el = h('section', { class: 'panel tr', 'aria-labelledby': 'tr-h' },
    h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'tr-h' }, 'Training'), h('p', null, 'Train a model across your devices, try settings side by side, or split a job into slices.'))),
    h('div', { class: 'panel-body' },
      h('div', { class: 'notice tr-notice' }, icon('circle-alert'), h('div', { class: 'grow' },
        h('span', null, 'To see live charts, print one line per step from your script: ', h('code', null, '[tether] step=120 epoch=2 loss=0.4312 acc=0.91'), '. JSON works too: ', h('code', null, '{"tether": {"step": 120, "loss": 0.43}}'), '.'),
        h('span', { class: 'muted' }, 'Devices need Python and PyTorch installed and must reach each other over Tailscale. Tethernet only starts your command and reads its output; it does not install anything.'))),
      form,
      h('h3', { class: 'tr-runs-h' }, 'Runs'), empty, list));

  drawModes(); drawGrid(); drawMode();
  loadList(); startTimers();

  return {
    el,
    update() { if (!devices.length && visible()) loadList(); }, // our own timers keep everything else fresh
    destroy() { alive = false; clearInterval(timerList); clearInterval(timerRun); clearTimeout(pfTimer); for (const c of cards.values()) c.charts.forEach((o) => o.disconnect()); },
  };
}
