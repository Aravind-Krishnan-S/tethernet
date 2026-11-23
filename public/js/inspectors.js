// What each kind of thing looks like in the inspector. Every builder returns the same layout (see inspector.js):
// title, status pill, key numbers, actions, and an optional body. Data comes from shared sources (live readings, the fleet poll,
// the API), never from a particular page, so an inspector keeps working when you move to another place.
import { h, icon, api, toast, bytes, pct, ago, clock, duration, copyText, osName, busyNow } from './lib.js';
import { live } from './state.js';
import { fleet } from './fleet.js';
import { inspect, closeInspector, inspecting } from './inspector.js';
import { spark } from './spark.js';
import { gpuShortName } from './gpu.js';

const mono = (t) => h('span', { class: 'mono' }, t);
const tone = (v, warn = 75, bad = 90) => (v == null ? 'idle' : v >= bad ? 'bad' : v >= warn ? 'warn' : 'good');
const go = (hash) => { location.hash = hash; };

// ---------- processes ----------

function findProc(pid) {
  for (const a of live.latest?.apps || []) for (const p of a.procs) if (p.pid === pid) return { app: a, p };
  return null;
}

export function inspectProcess(pid, seed = {}) {
  let confirming = false;
  let last = seed; // so the panel can still say what it was once the process has gone
  inspect({
    key: `proc:${pid}`, interval: 1000,
    load() {
      const f = findProc(pid);
      if (!f) return { kind: 'Process', icon: 'app-window', title: last.title || `Process ${pid}`, subtitle: 'This process has ended.', status: { tone: 'idle', label: 'Ended' }, stats: [['PID', mono(pid)]], actions: [] };
      const { app, p } = f;
      last = { title: p.title || `${app.exe}.exe` };
      const s = live.latest, gpuName = (i) => (i == null ? '' : gpuShortName(s.gpus?.[i]?.name || `GPU ${i}`));
      const usesGpu = p.gpu >= 0.05 || p.gpuMem > 0;
      const actions = confirming
        ? [{ label: 'End process', icon: 'square-x', tone: 'danger', run: () => closeProc(p, true).then(() => { confirming = false; }) }, { label: 'Cancel', run: () => { confirming = false; } }]
        : [p.title && { label: 'Close window', icon: 'x', run: () => closeProc(p, false) }, { label: 'End process…', icon: 'square-x', tone: 'danger', run: () => { confirming = true; } }].filter(Boolean);
      return {
        kind: 'Process', icon: 'app-window',
        title: p.title || `${app.exe}.exe`,
        subtitle: confirming ? 'End it now? Unsaved work in it is lost.' : `${app.name}${app.procs.length > 1 ? ` · 1 of ${app.procs.length}` : ''}`,
        status: { tone: p.cpu >= 50 ? 'warn' : 'good', label: p.cpu >= 50 ? 'Busy' : 'Running' },
        stats: [
          ['CPU', mono(pct(p.cpu, 1))], ['Memory', mono(bytes(p.mem))], ['GPU', usesGpu && p.gpu >= 0.05 ? mono(`${pct(p.gpu, 1)}${p.engine ? ` ${p.engine}` : ''}`) : null],
          ['GPU memory', p.gpuMem > 0 ? mono(bytes(p.gpuMem)) : null], ['On GPU', usesGpu && p.gpuIdx != null ? gpuName(p.gpuIdx) : null],
          ['PID', mono(p.pid)], ['Program', mono(`${app.exe}.exe`)],
        ],
        actions,
      };
    },
  });
}

async function closeProc(p, force) {
  const r = await api('/api/processes/close', { pid: p.pid, force });
  if (force || r.closed) toast(force ? 'Process ended' : 'Closed');
  else if (r.state === 'pending') toast('Asked it to close. The app may be showing a save prompt on the computer.');
  else toast('That process has no window to close. Use End instead.', { error: true });
}

// ---------- jobs ----------

const JOB_LABEL = { queued: 'Queued', running: 'Running', cancelling: 'Stopping…', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
const JOB_TONE = { queued: 'idle', running: 'busy', cancelling: 'warn', done: 'good', failed: 'bad', cancelled: 'idle' };

export function inspectJob(id, seed = {}) {
  const out = h('pre', { class: 'job-out', tabindex: '0', 'aria-label': 'Job output' }, 'Loading output…');
  let stick = true;
  out.addEventListener('scroll', () => { stick = out.scrollTop + out.clientHeight >= out.scrollHeight - 24; });
  const body = h('div', { class: 'insp-out' }, h('div', { class: 'insp-h' }, 'Output'), out);
  inspect({
    key: `job:${id}`, interval: 2000,
    async load() {
      let j;
      try { j = await api(`/api/hub/job?id=${encodeURIComponent(id)}`); } catch (e) { if (/no longer exists/i.test(e.message)) return null; throw e; }
      const live_ = ['queued', 'running', 'cancelling'].includes(j.status);
      const workers = fleet.hub?.workers || [];
      const where = workers.find((w) => w.id === (j.worker_id || j.target))?.name;
      const text = j.output || (j.status === 'queued' ? 'Waiting for a device to pick this up…' : 'No output yet.');
      if (out.textContent !== text) { out.textContent = text; if (stick) out.scrollTop = out.scrollHeight; }
      out.dataset.text = j.output || '';
      const took = j.started ? ((j.finished || Date.now()) - j.started) / 1000 : null;
      return {
        kind: 'Job', icon: 'play', title: j.title || seed.title || 'Job', subtitle: where ? `on ${where}` : j.target ? 'on a device that is gone' : 'on any available device',
        status: { tone: JOB_TONE[j.status] || 'idle', label: JOB_LABEL[j.status] || j.status },
        stats: [
          ['Started', j.started ? mono(clock(j.started, true)) : 'Not yet'], ['Took', took != null ? mono(duration(took) === '0 min' ? `${Math.round(took)} s` : duration(took)) : null],
          ['Exit code', j.exit_code != null ? mono(j.exit_code) : null], ['Shell', j.shell], ['Queued', ago(j.created)],
        ],
        actions: [
          live_ && { label: 'Stop', icon: 'square', tone: 'danger', run: async () => { await api('/api/hub/jobs/cancel', { id }); fleet.loadHub(); } },
          !live_ && { label: 'Run again', icon: 'rotate-ccw', run: async () => { const r = await api('/api/hub/jobs/rerun', { id }); toast('Queued again'); fleet.loadHub(); inspectJob(r.id); } },
          { label: 'Copy output', icon: 'copy', run: () => copyText(out.dataset.text || '') },
        ].filter(Boolean),
        body,
      };
    },
  });
}

// ---------- devices ----------

export function inspectDevice(rowId) {
  const sp = spark({ color: '--cpu', max: 100, label: 'Recent CPU use', height: 32 });
  const spWrap = h('div', { class: 'insp-spark' }, h('div', { class: 'insp-h' }, 'CPU, last few minutes'), sp.el);
  inspect({
    key: `dev:${rowId}`, interval: 1500,
    load() {
      const r = fleet.row(rowId);
      if (!r) return null;
      const batt = r.battery ? `${r.battery.percent}%${r.battery.charging ? ' · charging' : ''}` : null;
      if (r.self) sp.set(live.points.map((p) => p[1]));
      const d = r.device;
      const acts = [];
      if (r.self) {
        acts.push({ label: 'Lock', icon: 'lock', run: async () => { await api('/api/lock', {}); toast(`${r.name} is locked`); } });
        acts.push({ label: 'Screen off', icon: 'monitor-off', run: async () => { await api('/api/screen-off', {}); toast('Screen off. Move the mouse to wake it.'); } });
        acts.push({ label: 'Remote desktop', icon: 'monitor', run: () => { closeInspector({ restoreFocus: false }); go('#/remote'); } });
        acts.push({ label: 'Live', icon: 'activity', run: () => { closeInspector({ restoreFocus: false }); go('#/live'); } });
      }
      if (r.worker && r.online) acts.push({ label: 'Run a job here', icon: 'play', run: () => { sessionStorage.setItem('tether.jobTarget', r.worker.id); closeInspector({ restoreFocus: false }); go('#/hub'); } });
      if (r.ip) acts.push({ label: 'Copy IP', icon: 'copy', run: () => copyText(r.ip) });
      if (r.location) acts.push({ label: 'On map', icon: 'map-pin', run: () => { closeInspector({ restoreFocus: false }); go('#/devices'); } });
      const loc = r.location ? [r.location.label, r.location.ts && ago(r.location.ts)].filter(Boolean).join(' · ') : null;
      return {
        kind: r.self ? 'This computer' : r.worker && !d ? 'Worker' : 'Device', icon: r.kind, title: r.name,
        subtitle: [osName(r.os), r.self ? 'runs the hub' : '', r.you ? 'this browser' : ''].filter(Boolean).join(' · '),
        status: r.gate ? { tone: 'warn', label: 'Paused' } : r.online ? { tone: 'good', label: 'Online' } : { tone: 'idle', label: r.lastSeen ? `Offline · ${ago(r.lastSeen)}` : 'Offline' },
        stats: [
          ['CPU', r.cpu != null ? mono(pct(r.cpu)) : null], ['Memory', r.mem != null ? mono(pct(r.mem)) : null], ['GPU', r.gpu != null ? mono(pct(r.gpu)) : null],
          ['Battery', batt && mono(batt)], ['Hottest', r.temp != null ? mono(`${Math.round(r.temp)} °C`) : null],
          ['Jobs running', r.worker ? mono(r.running) : null], ['Link', r.conn], ['Tailscale IP', r.ip && mono(r.ip)], ['Name', d?.dnsName && mono(d.dnsName)],
          ['Traffic', d && (d.rxBytes || d.txBytes) && !d.self ? mono(`${bytes(d.rxBytes)} in · ${bytes(d.txBytes)} out`) : null],
          ['Location', loc], ['Key expires', d?.keyExpiry ? new Date(d.keyExpiry).toLocaleDateString() : null],
          ['Why paused', r.gate],
        ],
        actions: acts,
        body: r.self ? spWrap : null,
      };
    },
  });
}

// ---------- training runs ----------

const RUN_LABEL = { waiting: 'Waiting for devices', running: 'Running', stopping: 'Stopping…', done: 'Finished', failed: 'Failed', cancelled: 'Stopped' };
const RUN_TONE = { waiting: 'idle', running: 'busy', stopping: 'warn', done: 'good', failed: 'bad', cancelled: 'idle' };

export function inspectRun(id, { onChange } = {}) {
  inspect({
    key: `run:${id}`, interval: 2500,
    async load() {
      let r;
      try { r = await api(`/api/training/run?id=${encodeURIComponent(id)}`); } catch (e) { if (/no longer|not found|unknown/i.test(e.message)) return null; throw e; }
      const liveRun = !['done', 'failed', 'cancelled'].includes(r.status);
      const p = r.progress || {};
      const started = r.startedAt || r.createdAt;
      const latest = r.latest ? Object.entries(r.latest).filter(([, v]) => typeof v === 'number').slice(0, 4).map(([k, v]) => `${k} ${Number.isInteger(v) ? v : Number(v).toPrecision(4)}`).join(' · ') : '';
      return {
        kind: 'Training run', icon: 'workflow', title: r.name, subtitle: `${r.mode === 'ddp' ? 'Train across devices' : r.mode === 'sweep' ? 'Try settings side by side' : r.mode} · ${r.devices.map((d) => d.name).join(', ')}`,
        status: { tone: RUN_TONE[r.status] || 'idle', label: RUN_LABEL[r.status] || r.status },
        stats: [
          ['Running for', mono(duration(Math.max(0, ((r.finishedAt || Date.now()) - started) / 1000)))],
          ['Progress', r.mode === 'sweep' && p.total ? mono(`${(p.done || 0) + (p.failed || 0) + (p.cancelled || 0)} of ${p.total} runs`) : null],
          ['Latest', latest && mono(latest)], ['Best so far', r.best ? mono(`run ${r.best.index + 1}, ${r.metric} ${Number(r.best.value).toPrecision(4)}`) : null],
          ['Command', r.command && mono(r.command.length > 90 ? `${r.command.slice(0, 89)}…` : r.command)], ['Note', r.note],
        ],
        actions: [
          liveRun && { label: 'Stop', icon: 'square', tone: 'danger', run: async () => { await api('/api/training/stop', { id }); onChange?.(); } },
          { label: 'Open in Work', icon: 'workflow', run: () => { closeInspector({ restoreFocus: false }); go('#/hub/training'); } },
          !liveRun && { label: 'Delete', icon: 'trash-2', tone: 'danger', run: async () => { await api('/api/training/delete', { id }); toast('Deleted'); closeInspector(); onChange?.(); } },
        ].filter(Boolean),
      };
    },
  });
}

export { inspecting, closeInspector, busyNow };
