// Model library tab (AI tab): what's on each device, get a model from Hugging Face, delete from the hub PC. Owner: the "models" worker.
import { h, icon, clear, api, toast, bytes, ago } from '../lib.js';

const CSS_HREF = '/css/models.css';
const GB = 2 ** 30;

const fmtSpeed = (n) => (n > 0 ? `${bytes(n)}/s` : '');
const fmtEta = (s) => (!Number.isFinite(s) || s == null || s <= 0 ? '' : s < 90 ? `${Math.round(s)} s left` : s < 5400 ? `${Math.round(s / 60)} min left` : `${(s / 3600).toFixed(1)} h left`);
const fmtCount = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n || 0));

/** { el, activate(), destroy() } - activate() is called each time the tab is shown. */
export function createModels() {
  if (!document.querySelector(`link[href="${CSS_HREF}"]`)) document.head.append(h('link', { rel: 'stylesheet', href: CSS_HREF }));

  let data = null, dl = [], pc = null; // pc: this PC's memory, for "will it fit" hints
  let timer = null, tick = 0, loading = false, lastKey = '', dlKey = '';
  let confirming = null; // key of the model row whose delete is waiting for a yes
  let results = null, repo = null, repoFiles = null, searchSeq = 0, searchTimer = null, searching = false;

  // ---------- skeleton (built once; only the lists inside are redrawn) ----------
  const listEl = h('div', { class: 'ml-devices' });
  const strip = h('div', { class: 'ml-strip', 'aria-live': 'polite' });
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search Hugging Face, for example “llama 3 8b”', 'aria-label': 'Search for a model to download', autocomplete: 'off', maxlength: '100', oninput: () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 400); }, onkeydown: (e) => { if (e.key === 'Enter') { clearTimeout(searchTimer); runSearch(); } } });
  const resultsEl = h('div', { class: 'ml-results' });
  const filesEl = h('div', { class: 'ml-files' });
  const folder = h('div', { class: 'muted ml-folder' });
  const el = h('div', { class: 'ml' },
    h('section', { class: 'panel ml-panel', 'aria-label': 'Your models' }, h('div', { class: 'ml-head' }, h('h2', null, 'Your models'), h('button', { class: 'btn sm ghost', type: 'button', 'aria-label': 'Refresh the model list', onclick: () => load(true) }, icon('refresh-cw'), 'Refresh')), listEl),
    h('section', { class: 'panel ml-panel', 'aria-label': 'Get a model' }, h('div', { class: 'ml-head' }, h('h2', null, 'Get a model')),
      h('p', { class: 'muted ml-lede' }, 'Search Hugging Face for a GGUF model and download it to this PC. Nothing else is sent to the site except what you type here.'),
      h('div', { class: 'ml-searchrow' }, icon('search'), search), resultsEl, filesEl, strip, folder));

  // ---------- helpers ----------
  const hubMem = () => pc && pc.memTotal;
  function hint(size) {
    if (!size) return null;
    const ram = hubMem(), vram = pc && pc.vram;
    if (vram && size <= vram * 0.9) return { tone: 'good', text: 'Fits in your graphics memory' };
    if (!ram) return null;
    if (size <= ram * 0.6) return { tone: 'good', text: 'Fits in your RAM' };
    if (size <= ram * 0.9) return { tone: 'warn', text: 'A tight fit for your RAM. It may run slowly.' };
    return { tone: 'bad', text: 'Too big for this PC' };
  }
  const badge = (text, cls = '') => h('span', { class: `ml-badge ${cls}`.trim() }, text);
  const errNotice = (msg) => h('div', { class: 'notice ml-err', role: 'alert' }, icon('circle-alert'), h('div', { class: 'grow' }, msg));

  // ---------- your models ----------
  function rowKey(dev, it) { return `${dev.id}|${it.id || it.kind + ':' + it.dir + ':' + it.name}`; }
  function renderDevices() {
    if (!data) { clear(listEl, h('p', { class: 'muted' }, 'Loading…')); return; }
    clear(listEl, data.devices.map((dev) => {
      const total = dev.items.reduce((a, i) => a + (i.sizeBytes || 0), 0);
      const items = [...dev.items].sort((a, b) => a.name.localeCompare(b.name));
      return h('div', { class: 'ml-dev' },
        h('div', { class: 'ml-devhead' }, h('span', { class: `dot ${dev.online ? 'on' : 'off'}`, title: dev.online ? 'Online' : 'Offline' }), h('strong', null, dev.name), dev.local && badge('This PC'),
          h('span', { class: 'muted ml-devmeta' }, dev.items.length ? `${dev.items.length} model${dev.items.length === 1 ? '' : 's'} · ${bytes(total)}` : '', !dev.local && dev.updatedAt ? ` · checked ${ago(dev.updatedAt)}` : '')),
        items.length ? h('ul', { class: 'ml-list' }, items.map((it) => modelRow(dev, it)))
          : h('p', { class: 'muted ml-empty' }, dev.local ? 'No models found on this PC yet. Download one below.' : dev.updatedAt ? 'This device reports no models.' : dev.online ? 'Waiting for this device to report what it has.' : 'This device is offline, so its models aren’t known yet.'));
    }));
    if (!data.devices.length) clear(listEl, h('p', { class: 'muted ml-empty' }, 'No devices yet.'));
  }
  function modelRow(dev, it) {
    const key = rowKey(dev, it);
    const sub = [it.quant, it.paramsB ? `${it.paramsB} B parameters` : null, it.sizeBytes ? bytes(it.sizeBytes) : null, it.modifiedAt ? `modified ${ago(it.modifiedAt)}` : null, it.kind === 'gguf' && it.dir ? `in ${it.dir}` : null].filter(Boolean).join(' · ');
    const canDelete = dev.local && it.deletable;
    return h('li', { class: 'ml-row' },
      h('div', { class: 'ml-rowmain' }, h('div', { class: 'ml-name' }, h('span', { class: 'ml-nametext', title: it.name }, it.name), badge(it.kind === 'ollama' ? 'Ollama' : 'GGUF', it.kind)), h('div', { class: 'muted ml-sub' }, sub)),
      canDelete && (confirming === key
        ? h('div', { class: 'ml-confirm' }, h('span', null, 'Delete for good?'),
          h('button', { class: 'btn sm danger solid', type: 'button', 'aria-label': `Yes, delete ${it.name}`, onclick: (e) => doDelete(e.currentTarget, it) }, 'Delete'),
          h('button', { class: 'btn sm', type: 'button', onclick: () => { confirming = null; renderDevices(); } }, 'Keep'))
        : h('button', { class: 'btn sm ghost danger', type: 'button', 'aria-label': `Delete ${it.name}`, onclick: () => { confirming = key; renderDevices(); } }, icon('trash-2'), 'Delete')));
  }
  async function doDelete(btn, it) {
    btn.disabled = true;
    try {
      await api('/api/models/delete', { kind: it.kind, name: it.name, dir: it.dir, id: it.id, confirm: true });
      toast(`Deleted ${it.name}`);
    } catch (e) { toast(e.message, { error: true }); }
    confirming = null; await load(true);
  }

  // ---------- search ----------
  async function runSearch() {
    const q = search.value.trim();
    const my = ++searchSeq;
    repo = null; repoFiles = null; clear(filesEl);
    if (!q) { results = null; renderResults(); return; }
    searching = true; renderResults();
    try { const r = await api(`/api/models/search?q=${encodeURIComponent(q)}`); if (my !== searchSeq) return; results = r.results; searching = false; renderResults(); }
    catch (e) { if (my !== searchSeq) return; searching = false; clear(resultsEl, errNotice(e.message)); }
  }
  function renderResults() {
    if (searching) { clear(resultsEl, h('p', { class: 'muted' }, 'Searching…')); return; }
    if (results === null) { clear(resultsEl); return; }
    if (!results.length) { clear(resultsEl, h('p', { class: 'muted ml-empty' }, 'Nothing found. Try fewer or different words.')); return; }
    clear(resultsEl, h('ul', { class: 'ml-list' }, results.map((m) => h('li', { class: 'ml-row' },
      h('button', { class: `ml-pick${repo === m.id ? ' on' : ''}`, type: 'button', 'aria-pressed': repo === m.id ? 'true' : 'false', 'aria-label': `Show files for ${m.id}`, onclick: () => pickRepo(m.id) },
        h('span', { class: 'ml-nametext' }, m.id), h('span', { class: 'muted ml-sub' }, `${fmtCount(m.downloads)} downloads · ${fmtCount(m.likes)} likes${m.updatedAt ? ' · updated ' + ago(m.updatedAt) : ''}`))))));
  }
  async function pickRepo(id) {
    repo = id; repoFiles = null; renderResults();
    clear(filesEl, h('p', { class: 'muted' }, 'Loading the file list…'));
    try {
      const r = await api(`/api/models/files?repo=${encodeURIComponent(id)}`);
      if (repo !== id) return;
      repoFiles = r.files; renderFiles();
    } catch (e) { if (repo === id) clear(filesEl, errNotice(e.message)); }
  }
  function renderFiles() {
    if (!repo) { clear(filesEl); return; }
    if (!repoFiles) return;
    if (!repoFiles.length) { clear(filesEl, h('p', { class: 'muted ml-empty' }, 'This repository has no .gguf files you can download.')); return; }
    const running = dl.some((d) => d.state === 'running');
    clear(filesEl, h('h3', null, `Files in ${repo}`), h('ul', { class: 'ml-list' }, repoFiles.map((f) => {
      const hn = hint(f.size);
      return h('li', { class: 'ml-row' },
        h('div', { class: 'ml-rowmain' }, h('div', { class: 'ml-name' }, h('span', { class: 'ml-nametext', title: f.file }, f.file)), h('div', { class: 'muted ml-sub' }, f.size ? bytes(f.size) : 'size unknown', hn && [' · ', h('span', { class: `ml-hint ${hn.tone}` }, hn.text)])),
        h('button', { class: 'btn sm primary', type: 'button', disabled: running, title: running ? 'Wait for the current download to finish' : null, 'aria-label': `Download ${f.file}`, onclick: (e) => startDownload(e.currentTarget, f) }, icon('download'), 'Download'));
    })));
  }
  async function startDownload(btn, f) {
    btn.disabled = true;
    try { await api('/api/models/download', { repo, file: f.file }); toast('Download started'); await loadDownloads(); load(true); }
    catch (e) { toast(e.message, { error: true }); btn.disabled = false; }
  }

  // ---------- downloads strip ----------
  function renderStrip() {
    const shown = dl.filter((d) => d.state !== 'cancelled').slice(0, 4);
    const key = JSON.stringify(shown.map((d) => [d.id, d.state, d.error]));
    if (key !== dlKey) {
      dlKey = key;
      clear(strip, shown.length ? [h('h3', null, 'Downloads'), ...shown.map((d) => dlRow(d))] : []);
      renderFiles();
    }
    for (const d of shown) {
      const row = strip.querySelector(`[data-id="${d.id}"]`); if (!row) continue;
      const pct = d.total ? Math.min(100, (d.bytes / d.total) * 100) : 0;
      const bar = row.querySelector('.ml-bar > span'); if (bar) bar.style.width = `${pct.toFixed(1)}%`;
      const prog = row.querySelector('[role="progressbar"]'); if (prog) prog.setAttribute('aria-valuenow', String(Math.round(pct)));
      const t = row.querySelector('.ml-stat'); if (t) t.textContent = d.state === 'running' ? [`${bytes(d.bytes)} of ${bytes(d.total)}`, `${pct.toFixed(0)}%`, fmtSpeed(d.speed), fmtEta(d.eta)].filter(Boolean).join(' · ') : '';
    }
  }
  function dlRow(d) {
    const pct = d.total ? Math.min(100, (d.bytes / d.total) * 100) : 0;
    return h('div', { class: `ml-dl ${d.state}`, 'data-id': d.id },
      h('div', { class: 'ml-dltop' }, h('span', { class: 'ml-nametext', title: `${d.repo}/${d.file}` }, d.name),
        d.state === 'running' && h('button', { class: 'btn sm', type: 'button', 'aria-label': `Cancel the download of ${d.name}`, onclick: (e) => cancel(e.currentTarget, d) }, icon('x'), 'Cancel'),
        d.state === 'done' && badge('Done', 'ok'), d.state === 'failed' && badge('Stopped', 'bad')),
      d.state === 'running' && h('div', { class: 'ml-bar', role: 'progressbar', 'aria-label': `Downloading ${d.name}`, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(pct)) }, h('span', { style: { width: `${pct}%` } })),
      d.state === 'running' && h('div', { class: 'muted ml-stat' }),
      d.state === 'failed' && h('div', { class: 'ml-dlerr' }, d.error || 'The download stopped.', h('span', { class: 'muted' }, ' You can start it again; it carries on where it stopped.')),
      d.state === 'done' && h('div', { class: 'muted ml-sub' }, `${bytes(d.total)} saved to the models folder.`));
  }
  async function cancel(btn, d) { btn.disabled = true; try { await api('/api/models/downloads/cancel', { id: d.id }); } catch (e) { toast(e.message, { error: true }); } await loadDownloads(); load(true); }

  // ---------- loading ----------
  async function load(force = false) {
    if (loading && !force) return;
    loading = true;
    try {
      const r = await api('/api/models');
      data = r; dl = r.downloads;
      const key = JSON.stringify(r.devices.map((d) => [d.id, d.online, d.updatedAt, d.items.map((i) => [i.id, i.name, i.sizeBytes])]));
      if (key !== lastKey) { lastKey = key; renderDevices(); }
      clear(folder, `Downloads go to ${r.dir}${r.free && r.free.gb != null ? ` · ${r.free.gb} GB free` : ''}`);
      renderStrip();
    } catch (e) { if (!data) clear(listEl, errNotice(e.message)); }
    loading = false;
  }
  async function loadDownloads() {
    try { const r = await api('/api/models/downloads'); const was = dl.some((d) => d.state === 'running'); dl = r.downloads; renderStrip(); if (was && !dl.some((d) => d.state === 'running')) load(true); } catch { /* the 4 s refresh will report it */ }
  }
  async function loadMemory() {
    try {
      const st = await api('/api/hub/status');
      const w = (st.workers || []).find((x) => x.local) || (st.workers || [])[0];
      const p = w && w.profile; if (p) pc = { memTotal: p.memTotal || null, vram: p.gpu && p.gpu.vramMb ? p.gpu.vramMb * 1024 * 1024 : null };
      renderFiles();
    } catch { /* hints are optional */ }
  }

  const visible = () => el.isConnected && !document.hidden && el.offsetParent !== null;
  function loop() {
    if (!visible()) return;
    tick++;
    if (tick % 4 === 0) load(); // every 4 s
    if (tick % 1 === 0 && (dl.some((d) => d.state === 'running') || tick % 4 === 0)) loadDownloads(); // every 1 s while something downloads
  }

  return {
    el,
    activate() {
      load(true); loadMemory(); renderResults();
      clearInterval(timer); tick = 0; timer = setInterval(loop, 1000);
    },
    destroy() { clearInterval(timer); clearTimeout(searchTimer); timer = null; searchSeq++; },
  };
}
