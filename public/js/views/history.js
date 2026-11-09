import { h, icon, clear, api, toast, bytes, rate, pct, clock, store } from '../lib.js';
import { chart } from '../charts.js';
import { appIcon, loadAppIcons } from '../appicons.js';
import { gpuColor, gpuShortName } from '../gpu.js';

const SORTS = [['cpu', 'CPU'], ['mem', 'Memory'], ['gpu', 'GPU']];

const RANGES = [['1h', '1 h'], ['6h', '6 h'], ['24h', '24 h'], ['7d', '7 d'], ['30d', '30 d']];

export function mount(main) {
  let range = store.get('historyRange', '24h');
  let data = null;
  let selection = null; // [from, to] ms
  let sortBy = 'cpu';
  let alive = true;
  const charts = [];

  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Time range' });
  const segBtns = RANGES.map(([k, label]) => h('button', { 'aria-pressed': String(k === range), onclick: () => setRange(k) }, label));
  seg.append(...segBtns);

  const panels = {
    cpu: histPanel('CPU', [['--cpu', 'Average']]),
    mem: histPanel('Memory', [['--mem', 'In use']]),
    net: histPanel('Network', [['--down', 'Download'], ['--up', 'Upload']]),
    disk: histPanel('Disk activity', [['--dread', 'Read'], ['--dwrite', 'Write']]),
    gpu: histPanel('GPU', []),
  };
  let gpuNames = [];

  const chartsWrap = h('section', { class: 'panel', 'aria-label': 'Resource history' },
    ...Object.values(panels).map((p, i) => { if (i) p.el.style.borderTop = '1px solid var(--line)'; return p.el; }));

  const appsTitle = h('h2', { id: 'hist-apps' }, 'Top apps');
  const appsSub = h('p');
  const clearSel = h('button', { class: 'btn sm', hidden: true, onclick: () => { selection = null; charts.forEach((c) => c.u.setSelect({ left: 0, width: 0, top: 0, height: 0 }, false)); loadApps(); } }, icon('x', 'sm'), 'Whole range');
  const sortSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Rank apps by' });
  const sortBtns = SORTS.map(([k, label]) => h('button', { 'aria-pressed': String(k === sortBy), onclick: () => { sortBy = k; sortBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(SORTS[i][0] === k))); renderApps(lastApps); } }, label));
  sortSeg.append(...sortBtns);
  const appsBody = h('div');
  let lastApps = null;

  const appsPanel = h('section', { class: 'panel', 'aria-labelledby': 'hist-apps' },
    h('div', { class: 'panel-head' }, h('div', null, appsTitle, appsSub), h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, clearSel, sortSeg)),
    appsBody);

  const view = h('div', { class: 'view' },
    h('div', { class: 'view-head' },
      h('div', null, h('h1', null, 'History'), h('div', { class: 'sub' }, h('span', null, 'Drag across a chart, or tap a moment, to see which apps were busy then.'))),
      h('div', { class: 'actions' }, seg)),
    chartsWrap, appsPanel);
  main.append(view);
  loadAppIcons();

  // ---- charts ----
  const fmtPct = (v, _k, axis) => (axis ? `${Math.round(v)}%` : pct(v, 1));
  const fmtRate = (v, _k, axis) => (axis ? bytes(v, 0) : rate(v));
  const long = () => range === '7d' || range === '30d';
  const timeFormat = (t, axis) => {
    const d = new Date(t * 1000);
    if (axis && long()) return d.toLocaleDateString(undefined, range === '30d' ? { month: 'short', day: 'numeric' } : { weekday: 'short', hour: 'numeric' });
    return clock(t * 1000, long());
  };
  const common = { axes: true, sync: 'hist', timeFormat, onSelect: (a, b) => select(a, b), onTap: (t) => tap(t), onCursor: (i) => readouts(i) };
  charts.push(chart(panels.cpu.plot, [[]], [{ label: 'CPU', color: '--cpu' }], { ...common, max: 100, format: fmtPct, axisSize: 44 }));
  charts.push(chart(panels.mem.plot, [[]], [{ label: 'Memory', color: '--mem' }], { ...common, max: 100, format: fmtPct, axisSize: 44 }));
  charts.push(chart(panels.net.plot, [[]], [{ label: 'Download', color: '--down' }, { label: 'Upload', color: '--up', fill: false }], { ...common, minMax: 10 * 1024, format: fmtRate, axisSize: 60 }));
  charts.push(chart(panels.disk.plot, [[]], [{ label: 'Read', color: '--dread' }, { label: 'Write', color: '--dwrite', fill: false }], { ...common, minMax: 100 * 1024, format: fmtRate, axisSize: 60 }));

  async function setRange(k) {
    range = k;
    store.set('historyRange', k);
    segBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(RANGES[i][0] === k)));
    selection = null;
    for (const c of charts) c?.u.setSelect({ left: 0, width: 0, top: 0, height: 0 }, false);
    await load();
  }

  async function load() {
    try {
      data = await api(`/api/history?range=${range}`);
    } catch (e) { toast(e.message, { error: true }); return; }
    if (!alive) return;
    const p = data.points;
    const t = p.map((x) => x[0] / 1000);
    const memPct = p.map((x) => (x[3] / x[4]) * 100);
    const empty = p.length < 2;
    for (const panel of Object.values(panels)) panel.empty.hidden = !empty;
    charts[0].setData([t, p.map((x) => x[1])]);
    charts[1].setData([t, memPct]);
    charts[2].setData([t, p.map((x) => x[5]), p.map((x) => x[6])]);
    charts[3].setData([t, p.map((x) => x[7]), p.map((x) => x[8])]);

    // The GPU chart has one line per GPU, so it is (re)built when the set of GPUs changes.
    const gpus = data.gpus || [];
    panels.gpu.el.hidden = !gpus.length;
    if (gpus.map((g) => g.name).join('|') !== gpuNames.join('|')) {
      gpuNames = gpus.map((g) => g.name);
      charts[4]?.destroy();
      charts[4] = chart(panels.gpu.plot, [[]], gpus.map((g, i) => ({ label: gpuShortName(g.name), color: gpuColor(i), fill: i === 0 })),
        { ...common, max: 100, format: fmtPct, axisSize: 44 });
    }
    if (gpus.length) charts[4].setData([t, ...gpus.map((g) => g.util)]);
    readouts(null);
    loadApps();
  }

  function avg(arr) { const v = arr.filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; }
  function max(arr) { const v = arr.filter(Number.isFinite); return v.length ? Math.max(...v) : NaN; }

  function readouts(i) {
    if (!data) return;
    const p = data.points;
    if (i == null || !p[i]) {
      const memPct = p.map((x) => (x[3] / x[4]) * 100);
      setReadout(panels.cpu, 'Range', [[`--cpu`, 'avg', pct(avg(p.map((x) => x[1])))], [null, 'peak', pct(max(p.map((x) => x[2])))]]);
      setReadout(panels.mem, 'Range', [['--mem', 'avg', pct(avg(memPct))], [null, 'peak', pct(max(memPct))]]);
      setReadout(panels.net, 'Range avg', [['--down', 'down', rate(avg(p.map((x) => x[5])))], ['--up', 'up', rate(avg(p.map((x) => x[6])))]]);
      setReadout(panels.disk, 'Range avg', [['--dread', 'read', rate(avg(p.map((x) => x[7])))], ['--dwrite', 'write', rate(avg(p.map((x) => x[8])))]]);
      setReadout(panels.gpu, 'Range', (data.gpus || []).map((g, gi) => [gpuColor(gi), gpuShortName(g.name), `${pct(avg(g.util))} avg · ${pct(max(g.utilMax))} peak`]));
      return;
    }
    const x = p[i];
    const when = clock(x[0], range === '7d' || range === '30d');
    setReadout(panels.cpu, when, [['--cpu', 'avg', pct(x[1])], [null, 'peak', pct(x[2])]]);
    setReadout(panels.mem, when, [['--mem', '', `${pct((x[3] / x[4]) * 100)} · ${bytes(x[3])}`]]);
    setReadout(panels.net, when, [['--down', 'down', rate(x[5])], ['--up', 'up', rate(x[6])]]);
    setReadout(panels.disk, when, [['--dread', 'read', rate(x[7])], ['--dwrite', 'write', rate(x[8])]]);
    setReadout(panels.gpu, when, (data.gpus || []).map((g, gi) => [gpuColor(gi), gpuShortName(g.name), g.util[i] == null ? '–' : `${pct(g.util[i])} · ${bytes(g.mem[i])}`]));
  }

  function select(a, b) {
    selection = [a, b];
    loadApps();
  }

  function tap(t) {
    // A single moment: look at the 5 minutes around it, or one bucket if that's wider.
    const half = Math.max(data?.bucket || 0, 5 * 60_000) / 2;
    selection = [t - half, t + half];
    loadApps();
  }

  async function loadApps() {
    const from = selection ? selection[0] : data?.from;
    const to = selection ? selection[1] : data?.to;
    if (!from) return;
    clearSel.hidden = !selection;
    const withDate = to - from > 20 * 3_600_000 || new Date(from).toDateString() !== new Date().toDateString();
    appsTitle.textContent = selection ? 'Top apps in selection' : 'Top apps';
    appsSub.textContent = `${clock(from, withDate)} – ${clock(to, withDate)}`;
    try {
      const apps = await api(`/api/history/apps?from=${Math.round(from)}&to=${Math.round(to)}`);
      if (alive) renderApps(apps);
    } catch (e) { toast(e.message, { error: true }); }
  }

  function renderApps(apps) {
    lastApps = apps;
    if (!apps) return;
    const list = { cpu: apps.byCpu, mem: apps.byMem, gpu: apps.byGpu || [] }[sortBy];
    if (!list.length) {
      clear(appsBody, h('div', { class: 'empty' },
        icon('chart-spline', 'lg'),
        h('strong', null, sortBy === 'gpu' ? 'No GPU use recorded for this time' : 'Nothing recorded for this time yet'),
        h('p', null, sortBy === 'gpu'
          ? 'Either nothing used the GPU, or this is from before Tethernet started tracking GPUs.'
          : 'Tethernet saves app usage once a minute while it’s running. Leave it on and this fills in.')));
      return;
    }
    clear(appsBody, h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'table' },
      h('thead', null, h('tr', null,
        h('th', null, 'App'),
        h('th', { class: 'r' }, 'Avg CPU'), h('th', { class: 'r opt' }, 'Peak CPU'),
        h('th', { class: 'r' }, 'Avg memory'), h('th', { class: 'r' }, 'Avg GPU'), h('th', { class: 'r opt' }, 'Peak GPU'), h('th', { class: 'r opt' }, 'GPU memory'), h('th', { class: 'r opt' }, 'Active'))),
      h('tbody', null, list.map((a) => h('tr', null,
        h('td', null, h('div', { class: 'app-name' }, appIcon(a.name), h('span', { class: 'label' }, a.name))),
        h('td', { class: 'r' }, pct(a.cpu, a.cpu < 10 ? 1 : 0)),
        h('td', { class: 'r opt' }, pct(a.cpuMax, 0)),
        h('td', { class: 'r' }, bytes(a.mem)),
        h('td', { class: 'r' }, a.gpuMax ? pct(a.gpu, a.gpu < 10 ? 1 : 0) : h('span', { class: 'muted' }, '–')),
        h('td', { class: 'r opt' }, a.gpuMax ? pct(a.gpuMax, 0) : h('span', { class: 'muted' }, '–')),
        h('td', { class: 'r opt' }, a.gpuMem ? bytes(a.gpuMem) : h('span', { class: 'muted' }, '–')),
        h('td', { class: 'r opt' }, a.activeMinutes >= 60 ? `${(a.activeMinutes / 60).toFixed(1)} h` : `${a.activeMinutes} min`),
      ))))));
  }

  load();
  const timer = setInterval(() => { if (!selection) load(); }, 60_000);
  return () => { alive = false; clearInterval(timer); charts.forEach((c) => c.destroy()); };
}

function histPanel(title, legend) {
  const readout = h('div', { class: 'readout' });
  const plot = h('div', { class: 'plot' });
  const empty = h('div', { class: 'empty', hidden: true, style: { position: 'absolute', inset: '0', alignContent: 'center', background: 'var(--panel)' } },
    h('strong', null, 'History starts now'), h('p', null, 'Tethernet records a sample every 10 seconds while it runs. Check back in a few minutes.'));
  const el = h('div', null,
    h('div', { class: 'panel-head', style: { paddingBottom: '4px' } },
      h('h2', null, title),
      readout),
    h('div', { class: 'hist-chart', style: { position: 'relative' } }, plot, empty));
  return { el, readout, plot, empty, legend };
}

function setReadout(panel, when, items) {
  clear(panel.readout,
    h('span', { class: 'when' }, when),
    items.map(([color, label, value]) => h('span', null,
      color && h('span', { class: 'swatch', style: { background: `var(${color})` } }),
      label && `${label} `, h('b', null, value))));
}
