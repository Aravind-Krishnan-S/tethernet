import { h, icon, clear, api, toast, bytes, ago, store } from '../lib.js';
import { putFile, pool } from '../transfer.js';

const enc = encodeURIComponent;

function fileIcon(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'avif'].includes(ext)) return 'file-image';
  if (['mp4', 'mov', 'mkv', 'avi', 'webm'].includes(ext)) return 'file-video';
  if (['mp3', 'wav', 'm4a', 'flac'].includes(ext)) return 'file-audio';
  if (['zip', 'rar', '7z', 'gz', 'tar'].includes(ext)) return 'file-archive';
  if (['txt', 'md', 'pdf', 'doc', 'docx', 'csv'].includes(ext)) return 'file-text';
  return 'file';
}

export function mount(main) {
  let tab = store.get('filesTab', 'browse');
  let roots = [];
  let root = store.get('filesRoot', 'files');
  let dir = '';
  let listing = null;
  let alive = true;
  const confirming = new Set(); // entry names awaiting delete confirmation
  const uploads = []; // { name, sent, total, state, error }
  let wake = null;

  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Files section' });
  const segBtns = [['browse', 'Browse'], ['backup', 'Back up this device']].map(([k, label]) => h('button', {
    'aria-pressed': String(k === tab), onclick: () => { tab = k; store.set('filesTab', k); applyTab(); },
  }, label));
  seg.append(...segBtns);

  const browseEl = h('div', { class: 'files-browse' });
  const backupEl = h('div', { class: 'files-backup' });
  main.append(h('div', { class: 'view' },
    h('div', { class: 'view-head' },
      h('div', null, h('h1', null, 'Files'), h('div', { class: 'sub' }, h('span', null, 'Send files to the laptop, fetch them back, and back up this device.'))),
      h('div', { class: 'actions' }, seg)),
    browseEl, backupEl));

  function applyTab() {
    segBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['browse', 'backup'][i] === tab)));
    browseEl.hidden = tab !== 'browse';
    backupEl.hidden = tab !== 'backup';
    if (tab === 'backup') loadSummary();
  }

  // ---------------- browse ----------------

  const picker = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { const f = [...picker.files]; picker.value = ''; uploadFiles(f); } });
  const rootsEl = h('div', { class: 'seg root-seg', role: 'group', 'aria-label': 'Folder' });
  const crumbs = h('nav', { class: 'crumbs', 'aria-label': 'Path' });
  const listEl = h('div', { class: 'list' });
  const queueEl = h('div', { class: 'queue', hidden: true });
  const dropHint = h('div', { class: 'drop-hint', hidden: true }, icon('upload', 'lg'), 'Drop files to upload here');
  const uploadBtn = h('button', { class: 'btn primary', onclick: () => picker.click() }, icon('upload'), 'Upload');
  const folderBtn = h('button', { class: 'btn', onclick: newFolder }, icon('folder-plus'), 'New folder');

  const panel = h('section', { class: 'panel files-panel' },
    h('div', { class: 'panel-head' }, h('div', { style: { minWidth: 0 } }, rootsEl, crumbs), h('div', { style: { display: 'flex', gap: '8px' } }, folderBtn, uploadBtn)),
    queueEl, listEl, dropHint);
  browseEl.append(picker, panel);

  let dragDepth = 0;
  panel.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files') && !isReadonly()) { dragDepth++; dropHint.hidden = false; } });
  panel.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; dropHint.hidden = true; } });
  panel.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  panel.addEventListener('drop', (e) => {
    e.preventDefault(); dragDepth = 0; dropHint.hidden = true;
    if (!isReadonly()) uploadFiles([...e.dataTransfer.files]);
  });

  const isReadonly = () => !!roots.find((r) => r.id === root)?.readonly;

  async function load() {
    try {
      listing = await api(`/api/files/list?root=${enc(root)}&path=${enc(dir)}`);
    } catch (e) {
      if (e.status === 404 && dir) { dir = ''; return load(); } // folder vanished: go back to the top
      clear(listEl, h('div', { class: 'empty' }, icon('circle-alert', 'lg'), h('strong', null, 'Couldn’t open that folder'), h('p', null, e.message)));
      return;
    }
    if (alive) render();
  }

  function renderRoots() {
    clear(rootsEl, roots.map((r) => h('button', { 'aria-pressed': String(r.id === root), onclick: () => { root = r.id; dir = ''; store.set('filesRoot', root); confirming.clear(); renderRoots(); load(); } }, r.name)));
  }

  function renderCrumbs() {
    const parts = dir ? dir.split('/') : [];
    const name = roots.find((r) => r.id === root)?.name || root;
    clear(crumbs, h('button', { class: 'crumb', onclick: () => go('') }, name),
      parts.map((p, i) => [icon('chevron-right', 'sm muted'), h('button', { class: 'crumb', onclick: () => go(parts.slice(0, i + 1).join('/')) }, p)]));
  }

  function go(p) { dir = p; confirming.clear(); load(); }

  function render() {
    renderCrumbs();
    const ro = listing.readonly;
    uploadBtn.disabled = folderBtn.disabled = ro;
    uploadBtn.title = ro ? 'This folder is read-only here' : '';
    const rows = [];
    if (dir) rows.push(h('div', { class: 'list-row' }, h('button', { class: 'main-btn', onclick: () => go(dir.split('/').slice(0, -1).join('/')) },
      icon('arrow-left'), h('span', { class: 'txt' }, h('strong', null, 'Back')))));
    if (!listing.entries.length) {
      rows.push(h('div', { class: 'empty' }, icon('folder', 'lg'), h('strong', null, 'This folder is empty'),
        h('p', null, ro ? 'Phone backups show up here after you back up a device.' : 'Upload files here, or drop them on this panel.')));
    }
    for (const e of listing.entries) rows.push(entryRow(e, ro));
    clear(listEl, rows);
  }

  function entryRow(e, ro) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    const meta = e.dir ? 'Folder' : `${bytes(e.size)} · ${new Date(e.mtime).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    const main = e.dir
      ? h('button', { class: 'main-btn', onclick: () => go(rel) }, icon('folder'), h('span', { class: 'txt' }, h('strong', null, e.name), h('span', null, meta)))
      : h('a', { class: 'main-btn', href: `/api/files/download?root=${enc(root)}&path=${enc(rel)}`, download: e.name, style: { textDecoration: 'none', color: 'inherit' } },
        icon(fileIcon(e.name)), h('span', { class: 'txt' }, h('strong', null, e.name), h('span', null, meta)));
    if (confirming.has(e.name)) {
      return h('div', { class: 'list-row' }, main, h('div', { class: 'confirm-inline', style: { padding: '0 8px' } },
        'Move to trash?',
        h('button', { class: 'btn sm danger solid', onclick: () => remove(rel, e.name) }, 'Move'),
        h('button', { class: 'btn sm ghost', onclick: () => { confirming.delete(e.name); render(); } }, 'Cancel')));
    }
    const acts = [];
    if (!e.dir) acts.push(h('a', { class: 'btn ghost sm icon-only', href: `/api/files/download?root=${enc(root)}&path=${enc(rel)}`, download: e.name, 'aria-label': `Download ${e.name}`, title: 'Download' }, icon('download', 'sm')));
    if (!ro) {
      acts.push(h('button', { class: 'btn ghost sm icon-only', 'aria-label': `Rename ${e.name}`, title: 'Rename', onclick: () => rename(rel, e.name) }, icon('pencil', 'sm')));
      acts.push(h('button', { class: 'btn ghost sm icon-only', 'aria-label': `Delete ${e.name}`, title: 'Move to trash', onclick: () => { confirming.add(e.name); render(); } }, icon('trash-2', 'sm')));
    }
    return h('div', { class: 'list-row' }, main, ...acts);
  }

  async function newFolder() {
    const name = prompt('New folder name');
    if (!name) return;
    try { await api('/api/files/mkdir', { root, path: dir, name }); load(); } catch (e) { toast(e.message, { error: true }); }
  }
  async function rename(rel, old) {
    const name = prompt('Rename to', old);
    if (!name || name === old) return;
    try { await api('/api/files/rename', { root, path: rel, name }); load(); } catch (e) { toast(e.message, { error: true }); }
  }
  async function remove(rel, name) {
    try { await api('/api/files/delete', { root, path: rel }); toast(`${name} moved to trash (kept 14 days)`); } catch (e) { toast(e.message, { error: true }); }
    confirming.delete(name); load();
  }

  // ---- uploads ----

  function renderQueue() {
    queueEl.hidden = !uploads.length;
    clear(queueEl,
      h('div', { class: 'queue-head' }, h('strong', null, uploads.some((u) => u.state === 'sending' || u.state === 'waiting') ? 'Uploading…' : 'Uploads'),
        h('button', { class: 'btn ghost sm', onclick: () => { uploads.splice(0, uploads.length, ...uploads.filter((u) => u.state === 'sending' || u.state === 'waiting')); renderQueue(); } }, 'Clear')),
      uploads.slice(-8).map((u) => h('div', { class: 'queue-row' },
        h('span', { class: 'qn' }, u.name),
        h('span', { class: `qs ${u.state}` }, u.state === 'done' ? 'Done' : u.state === 'error' ? u.error : u.state === 'waiting' ? 'Waiting' : `${Math.round((u.sent / (u.total || 1)) * 100)}%`),
        h('div', { class: 'meter' }, h('i', { style: { width: `${u.state === 'done' ? 100 : (u.sent / (u.total || 1)) * 100}%` } })))));
  }

  async function uploadFiles(list) {
    if (!list.length) return;
    const target = { root, dir };
    const items = list.map((file) => ({ file, name: file.name, sent: 0, total: file.size, state: 'waiting' }));
    uploads.push(...items); renderQueue();
    await pool(items, 2, async (u) => {
      u.state = 'sending'; renderQueue();
      try {
        await putFile(`/api/files/upload?root=${enc(target.root)}&path=${enc(target.dir)}&name=${enc(u.name)}`, u.file, { onProgress: (s, t) => { u.sent = s; u.total = t; renderQueue(); } });
        u.state = 'done'; u.sent = u.total;
      } catch (e) { u.state = 'error'; u.error = e.message; }
      renderQueue();
    });
    const ok = items.filter((u) => u.state === 'done').length;
    toast(ok === items.length ? `Uploaded ${ok} file${ok === 1 ? '' : 's'}` : `${ok} of ${items.length} uploaded. See the list for errors.`, { error: ok !== items.length });
    if (alive && target.root === root && target.dir === dir) load();
  }

  // ---------------- backup ----------------

  const bPick = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { const f = [...bPick.files]; bPick.value = ''; startBackup(f); } });
  const bStatus = h('div', { class: 'backup-status' });
  const bSummary = h('div');
  const chooseBtn = h('button', { class: 'btn primary', onclick: () => bPick.click() }, icon('hard-drive-upload'), 'Choose photos & files to back up');
  let cancel = null;

  backupEl.append(bPick,
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', null, 'Back up this device'),
        h('p', null, 'Pick photos, videos or files. Only ones the laptop doesn’t already have are sent, so running this again is quick.'))),
      h('div', { class: 'panel-body', style: { display: 'grid', gap: '12px' } }, chooseBtn, bStatus,
        h('p', { class: 'muted', style: { fontSize: '13px' } }, 'Browsers can’t back up in the background, so run this when you want to. Keep the screen on while it runs; Tethernet asks the phone not to sleep.'))),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', null, 'Backed up on the hub'), h('p', null, 'Stored under Phone backups, by device and month.'))), bSummary));

  async function loadSummary() {
    try {
      const { devices } = await api('/api/backup/summary');
      clear(bSummary, devices.length
        ? h('div', { class: 'list' }, devices.map((d) => h('div', { class: 'list-row' }, h('div', { class: 'main-btn', style: { cursor: 'default' } }, icon('hard-drive-upload'),
          h('span', { class: 'txt' }, h('strong', null, d.device), h('span', null, `${d.files} file${d.files === 1 ? '' : 's'} · ${bytes(d.bytes || 0)} · last ${ago(d.last)}`))),
        h('button', { class: 'btn sm ghost', onclick: () => { root = 'backups'; dir = d.device; store.set('filesRoot', root); tab = 'browse'; store.set('filesTab', tab); applyTab(); renderRoots(); load(); } }, 'Open'))))
        : h('div', { class: 'empty' }, icon('hard-drive-upload', 'lg'), h('strong', null, 'Nothing backed up yet'), h('p', null, 'Choose photos or files above to make the first backup.')));
    } catch (e) { clear(bSummary, h('div', { class: 'empty' }, h('p', null, e.message))); }
  }

  async function startBackup(list) {
    if (!list.length) return;
    chooseBtn.disabled = true;
    const ctl = new AbortController();
    cancel = () => ctl.abort();
    try { wake = await navigator.wakeLock?.request('screen'); } catch {}
    const key = (f) => `${f.name}|${f.size}|${f.lastModified}`;
    const items = list.map((f) => ({ f, key: key(f) }));
    let done = 0, sentBytes = 0, failed = [], total = 0;
    const bar = (text, pct) => clear(bStatus, h('div', null, text), h('div', { class: 'meter', style: { marginTop: '6px' } }, h('i', { style: { width: `${pct}%` } })),
      cancel && h('button', { class: 'btn sm', style: { marginTop: '8px' }, onclick: () => cancel() }, 'Stop'));
    try {
      bar(`Checking ${items.length} file${items.length === 1 ? '' : 's'} against the laptop…`, 0);
      const missing = new Set();
      for (let i = 0; i < items.length; i += 2000) {
        const slice = items.slice(i, i + 2000);
        const r = await api('/api/backup/check', { files: slice.map((x) => ({ key: x.key, size: x.f.size })) });
        r.missing.forEach((k) => missing.add(k));
      }
      const todo = items.filter((x) => missing.has(x.key));
      total = todo.reduce((s, x) => s + x.f.size, 0);
      const skipped = items.length - todo.length;
      if (!todo.length) { clear(bStatus, h('div', { class: 'notice' }, icon('badge-check'), h('span', null, `All ${items.length} are already backed up.`))); return; }

      await pool(todo, 2, async (x) => {
        if (ctl.signal.aborted) return;
        let last = 0;
        try {
          await putFile(`/api/backup/upload?key=${enc(x.key)}&name=${enc(x.f.name)}&modified=${x.f.lastModified}`, x.f, {
            signal: ctl.signal, onProgress: (s) => { sentBytes += s - last; last = s; bar(`Backing up… ${done} of ${todo.length} files (${bytes(sentBytes)} of ${bytes(total)})`, total ? (sentBytes / total) * 100 : 0); },
          });
          done++; sentBytes += x.f.size - last;
        } catch (e) { if (!ctl.signal.aborted) failed.push({ x, message: e.message }); }
        bar(`Backing up… ${done} of ${todo.length} files (${bytes(sentBytes)} of ${bytes(total)})`, total ? (sentBytes / total) * 100 : 0);
      });

      const stopped = ctl.signal.aborted;
      clear(bStatus, h('div', { class: 'notice' }, icon(failed.length || stopped ? 'circle-alert' : 'badge-check'), h('div', { class: 'grow' },
        h('strong', null, stopped ? 'Stopped' : failed.length ? 'Finished with problems' : 'Backup complete'),
        h('span', null, `${done} backed up${skipped ? `, ${skipped} already there` : ''}${failed.length ? `, ${failed.length} failed` : ''}${stopped ? `, ${todo.length - done - failed.length} not started` : ''}.`),
        failed.length > 0 && h('span', { class: 'muted' }, failed[0].message),
        (failed.length || stopped) && h('span', null, 'Choose the same files again to retry — finished ones are skipped.'))));
    } catch (e) {
      clear(bStatus, h('div', { class: 'error-text' }, icon('circle-alert', 'sm'), e.message));
    } finally {
      cancel = null; chooseBtn.disabled = false;
      try { await wake?.release(); } catch {}
      wake = null;
      loadSummary();
    }
  }

  // ---------------- start ----------------

  api('/api/files/roots').then((d) => {
    roots = d.roots;
    if (!roots.some((r) => r.id === root)) root = roots[0]?.id || 'files';
    renderRoots(); applyTab(); load();
  }).catch((e) => clear(listEl, h('div', { class: 'empty' }, h('p', null, e.message))));
  applyTab();

  return () => { alive = false; cancel?.(); wake?.release?.().catch(() => {}); };
}
