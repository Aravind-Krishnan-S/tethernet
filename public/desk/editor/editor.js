/* Adapted from PhoneBox (MIT, © Ersin Koç), github.com/ersinkoc/phonebox @ bd2f626.
   PhoneBox's settings page (agent/PhoneBox.Agent/settings.html) as Tethernet's desk panel editor. Changes: API base is
   /api/desk (apiFetch); inline handlers became listeners; phone pairing, adb, Wi-Fi/Tailscale, updates and restart
   are Tethernet's business and were removed; webhook keys are Tethernet API keys. See docs/DESK.md. */
'use strict';
const $ = (id) => document.getElementById(id);
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};

// ---------------------------------------------------------------- Tethernet API access
// The hub answers PhoneBox's /api/* at /api/desk/* with the same shapes. A 401 means there is no signed-in Tethernet
// session (expired, or this browser never signed in): show the sign-in banner and stop talking to the API.
const API = '/api/desk';
let signedOut = false;
function showSignIn() {
  signedOut = true;
  $('signin').hidden = false;
}
async function apiFetch(path, init = {}) {
  if (signedOut) throw new Error('Signed out of Tethernet');
  const r = await fetch(API + path, { credentials: 'same-origin', ...init });
  if (r.status === 401) { showSignIn(); throw new Error('Sign in to Tethernet'); }
  return r;
}

const COLORS = ['#ef4444', '#f97316', '#f59e0b', '#e5b84b', '#84cc16', '#22c55e', '#14b8a6', '#0ea5e9', '#2f80ed', '#6366f1', '#a855f7', '#ec4899', '#d97757', '#64748b', '#9ca3af'];
const EMOJIS = ['⌨️', '💻', '📁', '📝', '🌐', '🎧', '🎵', '💬', '📧', '📅', '🧮', '⚙️', '✂️', '📊', '🔇', '🔊', '🌙', '🔒', '🚀', '🐙', '🐳', '🧪', '🛠️', '📦', '🎮', '📷', '🎙️', '⭐', '✳️', '🦊'];
let osName = 'windows';
const PRESETS_LINUX = [
  ['', 'Pick a preset…'],
  ['x-terminal-emulator', 'Terminal'],
  ['xdg-open', 'Open a folder or file (args: path, ~ = home)'],
  ['https://', 'Web address (URL in the command field)'],
  ['gtk-launch', 'Desktop app (args: name of its .desktop file)'],
  ['gnome-control-center', 'GNOME Settings'],
  ['gnome-system-monitor', 'System Monitor'],
  ['builtin:mute', 'Built-in: toggle mute'],
  ['builtin:monitor-off', 'Built-in: turn monitors off (X11)'],
  ['builtin:lock', 'Built-in: lock the session'],
];
const PRESETS_MACOS = [
  ['', 'Pick a preset…'],
  ['open', 'Open an app (args: -a "App Name") or a folder (args: path)'],
  ['https://', 'Web address (URL in the command field)'],
  ['shortcuts', 'Run a Shortcut (args: run "Name")'],
  ['osascript', 'AppleScript (args: -e "…")'],
  ['builtin:mute', 'Built-in: toggle mute'],
  ['builtin:monitor-off', 'Built-in: sleep the display'],
  ['builtin:lock', 'Built-in: lock (sleeps the display)'],
];
const presets = () => (osName === 'linux' ? PRESETS_LINUX : osName === 'macos' ? PRESETS_MACOS : PRESETS);
const PRESETS = [
  ['', 'Pick a preset…'],
  ['wt.exe', 'Windows Terminal'],
  ['explorer.exe', 'File Explorer (args: folder)'],
  ['https://', 'Web address (URL in the command field)'],
  ['shell:AppsFolder\\', 'Store app (shell:AppsFolder\\AppID)'],
  ['ms-settings:', 'Windows Settings'],
  ['ms-screenclip:', 'Screen snip'],
  ['taskmgr.exe', 'Task Manager'],
  ['builtin:mute', 'Built-in: toggle mute'],
  ['builtin:monitor-off', 'Built-in: turn monitors off'],
  ['builtin:lock', 'Built-in: lock the PC'],
];

let cfg = null;        // settings being edited
let saved = '';        // last saved JSON (dirty check)
let cfgVersion = null; // version of the settings file this page loaded; a save over a newer one is refused
let selKey = 0;

// ---------------------------------------------------------------- helpers
function toast(msg, err = false) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast on' + (err ? ' err' : '');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.className = 'toast' + (err ? ' err' : '')), 2800);
}
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, p, v) {
  const ks = p.split('.');
  let a = o;
  for (const k of ks.slice(0, -1)) a = a[k] ??= {};
  a[ks.at(-1)] = v;
}
function changed() {
  const dirty = JSON.stringify(cfg) !== saved;
  $('save').disabled = !dirty;
  $('revert').disabled = !dirty;
  $('hdr').classList.toggle('is-dirty', dirty);
  $('json').value = JSON.stringify(cfg, null, 2);
  queuePreview();
}

// ---------------------------------------------------------------- pages: visual layout editor
let catalog = { cols: 12, rows: 6, widgets: [], templates: [] };
let selPage = 0;
let selWidget = -1;
let activeStackSubIdx = -1;
const widgetDef = (type) => catalog.widgets.find((w) => w.type === type) || { type, name: type, icon: '▫️', options: [], minW: 1, minH: 1, w: 2, h: 2 };
const curPage = () => cfg.pages[selPage];

function deckCols() {
  for (const p of cfg.pages) for (const w of p.widgets || []) if (w.type === 'shortcuts') return w.options?.columns || 4;
  return 4;
}

function optVal(w, o) { return w.options && o.key in w.options ? w.options[o.key] : o.default; }
/** The catalog's defaults for a widget type, written out so the panel and the agent see what the inspector shows. */
function defaultOptions(type) {
  const options = {};
  for (const o of widgetDef(type)?.options || []) options[o.key] = Array.isArray(o.default) ? [...o.default] : o.default;
  return options;
}
function setWOpt(w, key, val) { w.options = { ...(w.options || {}), [key]: val }; changed(); renderCanvas(); }

function getStackItems(w, o) {
  const raw = optVal(w, o);
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    const s = raw.trim();
    if (s.startsWith('[') && s.endsWith(']')) {
      try { list = JSON.parse(s); } catch (_) { list = s.split('\n'); }
    } else {
      list = s.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
    }
  }
  return list.slice(0, 12).map((item, index) => {
    if (!item) return null;
    if (typeof item === 'object') {
      return {
        id: String(item.id || `card-${index}`),
        type: String(item.type || '').trim(),
        enabled: item.enabled !== false && item.active !== false,
        options: item.options || {}
      };
    }
    const str = String(item).trim();
    if (str.startsWith('{') && str.endsWith('}')) {
      try {
        const obj = JSON.parse(str);
        if (obj.type) return { id: String(obj.id || `card-${index}`), type: String(obj.type).trim(), enabled: obj.enabled !== false && obj.active !== false, options: obj.options || {} };
      } catch (_) {}
    }
    return { id: `card-${index}`, type: str, enabled: true, options: {} };
  }).filter((x) => x && x.type && !['stack', 'command'].includes(x.type));
}

/** One-line description of a widget for the canvas. */
function widgetSummary(w) {
  const o = w.options || {}, d = widgetDef(w.type);
  const choice = (key) => { const def = d.options.find((x) => x.key === key); const v = optVal(w, def || { key }); return def?.choices?.find((c) => c[0] === v)?.[1] ?? v; };
  switch (w.type) {
    case 'stat': case 'gauge': return choice('metric');
    case 'chart': return (o.metrics || ['cpu']).join(' + ');
    case 'forecast': return choice('mode');
    case 'push': return 'key: ' + (o.key || '?');
    case 'command': return o.title || 'Command';
    case 'note': return (o.text || '').split('\n')[0];
    case 'label': return o.text || '';
    case 'countdown': return o.label || '';
    case 'button': return cfg.shortcuts.find((s) => s.id === o.id)?.label || 'pick a shortcut';
    case 'shortcuts': return (o.ids?.length ? `${o.ids.length} keys` : 'all keys') + ` · ${o.columns || 4} columns`;
    case 'worldclock': return (o.zones || d.options[0]?.default || []).map((z) => z.split('=')[0]).join(' · ');
    case 'quotas': case 'codexbar': return (o.providers || ['claude', 'codex', 'antigravity']).join(' + ');
    case 'quotaring': return `${choice('provider')} · ${choice('limit').split(' (')[0]}`;
    case 'analog': return o.label || o.zone || '';
    case 'topprocs': case 'breathe': return choice(w.type === 'topprocs' ? 'sort' : 'pattern');
    case 'gpu': return choice('adapter');
    case 'timer': case 'counter': return o.label || '';
    case 'checklist': return `${o.title || t('time.today')} · ${(o.items || d.options[1].default).length} items`;
    case 'exchange': return `${o.base || 'EUR'} → ${(o.symbols || d.options[1].default).join(', ')}`;
    case 'crypto': return (o.coins || d.options[0].default).join(', ');
    case 'radio': return choice('view');
    case 'image': return o.caption || (o.url || 'no address').replace(/^https?:\/\//, '').slice(0, 40);
    case 'stack': {
      const list = getStackItems(w, { key: 'widgets', default: d.options?.find((x) => x.key === 'widgets')?.default });
      const activeCount = list.filter((item) => item.enabled !== false).length;
      const names = list.map((item) => widgetDef(item.type)?.name || item.type).filter(Boolean);
      return `${activeCount}/${list.length} active (${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}) · ${o.interval ?? 10}s`;
    }
    default: return '';
  }
}

function overlaps(page, w, x, y, ww, hh) {
  return (page.widgets || []).some((o) => o !== w && x < o.x + o.w && o.x < x + ww && y < o.y + o.h && o.y < y + hh);
}

/** First free spot for a ww × hh widget, shrinking it if the page is too full. */
function freeSpot(page, ww, hh, minW, minH) {
  for (let h2 = hh; h2 >= Math.min(minH, hh); h2--)
    for (let w2 = ww; w2 >= Math.min(minW, ww); w2--)
      for (let y = 0; y + h2 <= catalog.rows; y++)
        for (let x = 0; x + w2 <= catalog.cols; x++)
          if (!overlaps(page, null, x, y, w2, h2)) return { x, y, w: w2, h: h2 };
  return null;
}

function renderPages() {
  if (selPage >= cfg.pages.length) selPage = Math.max(0, cfg.pages.length - 1);
  const list = $('pageTabs');
  list.replaceChildren(...cfg.pages.map((p, i) => {
    const row = h('div', { class: 'ptab' + (i === selPage ? ' on' : '') + (p.enabled === false ? ' off' : ''), draggable: 'true', 'data-i': i,
      onclick: () => { selPage = i; selWidget = -1; renderPages(); } },
      h('span', { class: 'pt-num' }, String(i + 1)), h('span', { class: 'pt-ico' }, p.icon || '▫️'), h('span', { class: 'pt-name' }, p.title || '(untitled)'),
      h('span', { class: 'pt-n' }, String((p.widgets || []).length)));
    dragSort(row, cfg.pages, (from, to) => { selPage = to; renderPages(); changed(); });
    return row;
  }), h('button', { class: 'btn', style: { width: '100%', marginTop: '8px' }, onclick: () => openTemplates(null) }, '＋ New page'),
    h('div', { class: 'row', style: { gap: '6px', marginTop: '8px' } },
      h('button', { class: 'btn sm', style: { flex: '1' }, title: 'Save all pages to a file', onclick: () => exportPages(cfg.pages, 'phonebox-pages') }, '⭳ Export'),
      h('button', { class: 'btn sm', style: { flex: '1' }, title: 'Load pages from a file', onclick: importPages }, '⭱ Import')));
  renderPageEditor();
}

const fmtIdle = (s) => (!s ? 'never' : s < 60 ? `${s} s` : s % 60 ? `${Math.round(s / 6) / 10} min` : `${s / 60} min`);
const isHome = (p) => (cfg.display.homePage ? cfg.display.homePage === p.id : cfg.pages.find((x) => x.enabled !== false) === p);
function fillHomeSelect() {
  const sel = $('homePageSel');
  if (!sel) return;
  sel.replaceChildren(h('option', { value: '' }, 'The first page'), ...cfg.pages.filter((p) => p.id).map((p) => h('option', { value: p.id, selected: p.id === cfg.display.homePage }, `${p.icon || ''} ${p.title}`.trim())));
  sel.value = cfg.display.homePage || '';
}

function renderPageEditor() {
  fillHomeSelect();
  const p = curPage();
  $('stage').hidden = !p;
  if (!p) { $('peHead').replaceChildren(h('p', { class: 'lead' }, 'No pages. Add one with "New page".')); $('peRest').replaceChildren(); return; }
  p.widgets ??= [];
  const move = (d) => { const j = selPage + d; [cfg.pages[selPage], cfg.pages[j]] = [cfg.pages[j], cfg.pages[selPage]]; selPage = j; renderPages(); changed(); };
  $('peHead').replaceChildren(
    h('div', { class: 'card' },
      h('div', { class: 'row', style: { gap: '10px' } },
        h('input', { type: 'text', class: 'icon-input', value: p.icon || '', maxlength: 8, title: 'Icon', oninput: (e) => { p.icon = e.target.value; changed(); renderTabsOnly(); } }),
        h('input', { type: 'text', value: p.title || '', placeholder: 'Page name', style: { flex: '1', fontSize: '16px', fontWeight: '600' }, oninput: (e) => { p.title = e.target.value; changed(); renderTabsOnly(); } }),
        h('label', { class: 'check', title: 'Show this page on the phone' }, h('label', { class: 'switch' },
          h('input', { type: 'checkbox', checked: p.enabled !== false, onchange: (e) => {
            if (!e.target.checked && cfg.pages.filter((x) => x.enabled !== false).length === 1) { e.target.checked = true; toast('At least one page must stay enabled', true); return; }
            p.enabled = e.target.checked; changed(); renderTabsOnly();
          } }), h('span')), 'Shown'),
        h('button', { class: 'icon-btn', title: 'Move earlier', disabled: selPage === 0, onclick: () => move(-1) }, '↑'),
        h('button', { class: 'icon-btn', title: 'Move later', disabled: selPage === cfg.pages.length - 1, onclick: () => move(1) }, '↓')),
      h('div', { class: 'row', style: { gap: '6px', marginTop: '10px' } },
        h('button', { class: 'btn sm', onclick: () => openTemplates(selPage) }, 'Replace with template…'),
        h('button', { class: 'btn sm', onclick: () => { const c = JSON.parse(JSON.stringify(p)); c.id = ''; c.title += ' copy'; cfg.pages.splice(selPage + 1, 0, c); selPage++; renderPages(); changed(); } }, 'Duplicate page'),
        h('button', { class: 'btn sm', title: 'Save this page to a file to share it or use it on another computer', onclick: () => exportPages([p], 'phonebox-page-' + (p.id || 'page')) }, 'Export page'),
        h('button', { class: 'btn sm', onclick: () => { p.widgets = []; selWidget = -1; renderPageEditor(); changed(); } }, 'Clear'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn sm' + (isHome(p) ? ' on' : ''), title: 'The page the panel comes back to (idle return, Back key)',
          onclick: () => { if (!p.id) { toast('Save first so the page gets an id', true); return; } cfg.display.homePage = p.id; renderPageEditor(); changed(); } },
          isHome(p) ? '🏠 Home page' : '🏠 Make home page'),
        h('label', { class: 'hint', title: 'Return to the home page when nobody touched the panel for this long' }, 'Back home after ',
          h('select', { onchange: (e) => { p.idleSec = e.target.value === '' ? null : +e.target.value; changed(); } },
            ...[['', `default (${fmtIdle(cfg.display.idleReturnSec ?? 90)})`], ['0', 'never'], ['30', '30 s'], ['60', '1 min'], ['120', '2 min'], ['300', '5 min'], ['900', '15 min'], ['3600', '1 hour']]
              .map(([v, l]) => h('option', { value: v, selected: String(p.idleSec ?? '') === v }, l)))),
        h('button', { class: 'btn sm danger', disabled: cfg.pages.length === 1, onclick: () => {
          if (!confirm(`Delete the page "${p.title}"?`)) return;
          cfg.pages.splice(selPage, 1); selWidget = -1; renderPages(); changed();
        } }, 'Delete page'))));
  $('peHead').append(appearanceEditor(p, () => [cfg.display?.appearance], 'Page appearance'));
  $('peRest').replaceChildren(
    h('p', { class: 'hint layout-hint', style: { margin: '6px 0 14px' } }, 'Drag a widget to move it, drag its corner to resize. Widgets cannot overlap. Click one to edit its options.'),
    h('div', { class: 'ed-cols' },
      h('div', { class: 'card', id: 'inspector' }),
      h('div', { class: 'card' }, h('div', { class: 'row', style: { justifyContent: 'space-between', marginBottom: '8px' } }, h('h3', { style: { margin: 0 } }, 'Add a widget'),
        h('input', { type: 'search', id: 'palSearch', placeholder: `Search ${catalog.widgets.length} widgets…`, value: palQuery, style: { width: '210px' },
          oninput: (e) => { palQuery = e.target.value; renderPalette(); } })), h('div', { class: 'palette', id: 'palette' }))));
  renderCanvas();
  renderPalette();
  renderInspector();
  queuePreview();
}

// ---------------------------------------------------------------- live preview
// The real panel (served by the agent at /panel/) in an iframe, fed the unsaved settings, so you see live data in the
// layout you are editing. The iframe is created once and only hidden, so it does not reload while you edit.
let stageMode = 'layout', previewFrame = null, previewReady = false, previewTimer = 0;
try { stageMode = localStorage.getItem('pb-stage') === 'live' ? 'live' : 'layout'; } catch (_) {}

function setStage(mode) {
  stageMode = mode;
  try { localStorage.setItem('pb-stage', mode); } catch (_) {}
  for (const b of $('stageSeg').children) b.classList.toggle('on', b.dataset.v === mode);
  const live = mode === 'live';
  $('canvas').hidden = live;
  $('previewBox').hidden = !live;
  $('pageEditor').classList.toggle('live', live);
  $('stageHint').textContent = live
    ? 'The real panel with your unsaved changes and live data: tap and swipe it like the phone. Switch back to Layout to move widgets.'
    : '';
  if (live && !previewFrame) {
    previewFrame = h('iframe', { src: '/desk/?preview=1', title: 'Live preview of the panel' });
    $('previewBox').appendChild(previewFrame);
    const fit = () => { previewFrame.style.transform = `scale(${$('previewBox').clientWidth / 780})`; };
    new ResizeObserver(fit).observe($('previewBox'));
    fit();
  }
  if (live) queuePreview();
}

function sendPreview() {
  if (!cfg) return;
  const config = JSON.parse(JSON.stringify(cfg));
  if (previewFrame && previewReady && stageMode === 'live')
    previewFrame.contentWindow.postMessage({ type: 'phonebox-preview', config, page: selPage }, location.origin);
  if (appearancePreviewFrame && appearancePreviewReady)
    appearancePreviewFrame.contentWindow.postMessage({ type: 'phonebox-preview', config, page: Number($('appearancePreviewPage')?.value || 0) }, location.origin);
}
function queuePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(sendPreview, 120); }

window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || e.data?.type !== 'phonebox-preview-ready') return;
  if (e.source === previewFrame?.contentWindow) previewReady = true;
  if (e.source === appearancePreviewFrame?.contentWindow) appearancePreviewReady = true;
  sendPreview();
});
for (const b of $('stageSeg').children) b.onclick = () => setStage(b.dataset.v);
setStage(stageMode);

function renderTabsOnly() {
  const tabs = $('pageTabs').querySelectorAll('.ptab');
  cfg.pages.forEach((p, i) => {
    const t = tabs[i];
    if (!t) return;
    t.querySelector('.pt-ico').textContent = p.icon || '▫️';
    t.querySelector('.pt-name').textContent = p.title || '(untitled)';
    t.classList.toggle('off', p.enabled === false);
  });
}

function renderCanvas() {
  const canvas = $('canvas'), p = curPage();
  if (!canvas || !p) return;
  canvas.replaceChildren();
  for (let i = 0; i < catalog.cols * catalog.rows; i++) canvas.appendChild(h('div', { class: 'cell' }));
  p.widgets.forEach((w, i) => {
    const d = widgetDef(w.type);
    const el = h('div', { class: 'wb' + (i === selWidget ? ' sel' : ''), title: d.name },
      h('div', { class: 'wb-in' }, h('span', { class: 'wb-ico' }, d.icon), h('b', {}, d.name), h('small', {}, widgetSummary(w))),
      h('span', { class: 'rz', title: 'Resize' }));
    el.style.gridArea = `${w.y + 1} / ${w.x + 1} / span ${w.h} / span ${w.w}`;
    el.addEventListener('pointerdown', (e) => startDrag(e, w, i, e.target.classList.contains('rz') ? 'resize' : 'move'));

    if (w.type === 'stack') {
      el.addEventListener('dragover', (e) => {
        if (e.dataTransfer.types.includes('application/phonebox-widget-type') || e.dataTransfer.types.includes('text/plain')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          el.classList.add('stack-canvas-over');
        }
      });
      el.addEventListener('dragleave', () => el.classList.remove('stack-canvas-over'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('stack-canvas-over');
        const type = e.dataTransfer.getData('application/phonebox-widget-type') || e.dataTransfer.getData('text/plain');
        if (type && !['stack', 'command'].includes(type) && !type.startsWith('stack:') && catalog.widgets.some((cw) => cw.type === type)) {
          const list = getStackItems(w, { key: 'widgets', default: d.options?.find((x) => x.key === 'widgets')?.default });
          list.push({ type, enabled: true, options: {} });
          setWOpt(w, 'widgets', list);
          selWidget = i;
          renderCanvas();
          renderInspector();
          toast(`${widgetDef(type).name} added to the Smart Stack`);
        }
      });
    }

    canvas.appendChild(el);
  });
}

function startDrag(e, w, i, mode) {
  e.preventDefault();
  const canvas = $('canvas'), p = curPage(), d = widgetDef(w.type);
  const r = canvas.getBoundingClientRect();
  const cw = r.width / catalog.cols, ch = r.height / catalog.rows;
  const sx = e.clientX, sy = e.clientY, s = { ...w };
  let moved = false;
  if (selWidget !== i) { selWidget = i; renderInspector(); }
  canvas.querySelectorAll('.wb').forEach((b, j) => b.classList.toggle('sel', j === i));
  const el = canvas.querySelectorAll('.wb')[i];
  const onMove = (ev) => {
    const dx = Math.round((ev.clientX - sx) / cw), dy = Math.round((ev.clientY - sy) / ch);
    let { x, y, w: ww, h: hh } = s;
    if (mode === 'move') { x = Math.max(0, Math.min(catalog.cols - ww, s.x + dx)); y = Math.max(0, Math.min(catalog.rows - hh, s.y + dy)); }
    else { ww = Math.max(Math.min(d.minW, catalog.cols), Math.min(catalog.cols - s.x, s.w + dx)); hh = Math.max(Math.min(d.minH, catalog.rows), Math.min(catalog.rows - s.y, s.h + dy)); }
    if ((x !== w.x || y !== w.y || ww !== w.w || hh !== w.h) && !overlaps(p, w, x, y, ww, hh)) {
      Object.assign(w, { x, y, w: ww, h: hh });
      el.style.gridArea = `${y + 1} / ${x + 1} / span ${hh} / span ${ww}`;
      moved = true;
    }
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    if (moved) { changed(); renderInspector(); }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

let palQuery = '';
function renderPalette() {
  const q = palQuery.trim().toLowerCase();
  const list = catalog.widgets.filter((d) => !q || `${d.name} ${d.desc} ${d.type} ${d.category}`.toLowerCase().includes(q));
  const groups = [...new Set(list.map((d) => d.category || 'Other'))];
  $('palette').replaceChildren(...(list.length ? groups.flatMap((g) => [h('div', { class: 'pal-cat' }, g),
    ...list.filter((d) => (d.category || 'Other') === g).map((d) => h('button', {
      class: 'pal',
      title: d.desc,
      draggable: 'true',
      ondragstart: (e) => {
        e.dataTransfer.setData('application/phonebox-widget-type', d.type);
        e.dataTransfer.setData('text/plain', d.type);
        e.dataTransfer.effectAllowed = 'copy';
      },
      onclick: () => addWidget(d)
    },
      h('span', { class: 'pal-ico' }, d.icon), h('span', {}, h('b', {}, d.name), h('small', {}, d.desc))))]) : [h('p', { class: 'hint' }, 'No widget matches.')]));
}

function addWidget(d) {
  const p = curPage();
  const spot = freeSpot(p, d.w, d.h, d.minW, d.minH);
  if (!spot) { toast('No free space on this page — make room first', true); return; }
  p.widgets.push({ id: '', type: d.type, ...spot, options: defaultOptions(d.type) });
  selWidget = p.widgets.length - 1;
  renderCanvas(); renderInspector(); renderTabsOnly(); changed();
  $('pageTabs').querySelectorAll('.pt-n')[selPage].textContent = p.widgets.length;
}

function renderInspector() {
  const box = $('inspector'), p = curPage();
  if (!box) return;
  const w = p?.widgets[selWidget];
  if (!w) { box.replaceChildren(h('h3', {}, 'Widget'), h('p', { class: 'hint', style: { margin: 0 } }, 'Click a widget on the page to edit it, or add one from the list.')); return; }
  const d = widgetDef(w.type);
  const num = (key, label, min, max) => h('div', { class: 'field', style: { flex: '1' } }, h('label', {}, label),
    h('input', { type: 'number', min, max, value: w[key], onchange: (e) => {
      const v = Math.max(min, Math.min(max, parseInt(e.target.value || '0', 10)));
      const n = { x: w.x, y: w.y, w: w.w, h: w.h, [key]: v };
      if (n.x + n.w > catalog.cols || n.y + n.h > catalog.rows || overlaps(p, w, n.x, n.y, n.w, n.h)) { toast('That does not fit there', true); e.target.value = w[key]; return; }
      w[key] = v; changed(); renderCanvas();
    } }));
  box.replaceChildren(
    h('div', { class: 'row', style: { justifyContent: 'space-between', marginBottom: '8px' } },
      h('h3', { style: { margin: 0 } }, `${d.icon} ${d.name}`),
      h('div', { class: 'row', style: { gap: '6px' } },
        h('button', { class: 'btn sm', onclick: () => {
          const spot = freeSpot(p, w.w, w.h, d.minW, d.minH);
          if (!spot) { toast('No free space for a copy', true); return; }
          p.widgets.push({ ...JSON.parse(JSON.stringify(w)), id: '', ...spot }); selWidget = p.widgets.length - 1; renderCanvas(); renderInspector(); changed();
        } }, 'Duplicate'),
        h('button', { class: 'btn sm danger', onclick: () => { p.widgets.splice(selWidget, 1); selWidget = -1; renderCanvas(); renderInspector(); changed(); } }, 'Remove'))),
    h('p', { class: 'hint', style: { margin: '0 0 12px' } }, d.desc),
    ...d.options.map((o) => optionField(w, o)),
    appearanceEditor(w, () => [cfg.display?.appearance, p.appearance], 'Widget appearance', true),
    h('div', { class: 'row', style: { gap: '8px' } }, num('x', 'Column', 0, catalog.cols - 1), num('y', 'Row', 0, catalog.rows - 1),
      num('w', 'Width', d.minW, catalog.cols), num('h', 'Height', d.minH, catalog.rows)));
}

function renderStackWidgetsOption(w, o) {
  const items = getStackItems(w, o);
  // typing in a child's option must not rebuild the inspector: the field would lose its focus after one character
  const save = (rerender = true) => {
    setWOpt(w, o.key, items.map((it) => ({ id: it.id, type: it.type, enabled: it.enabled !== false, options: it.options || {} })));
    if (rerender) renderInspector();
  };

  const move = (from, to) => {
    if (from < 0 || from >= items.length || to < 0 || to >= items.length || from === to) return;
    const [moved] = items.splice(from, 1);
    items.splice(to, 0, moved);
    if (activeStackSubIdx === from) activeStackSubIdx = to;
    else if (activeStackSubIdx > from && activeStackSubIdx <= to) activeStackSubIdx--;
    else if (activeStackSubIdx < from && activeStackSubIdx >= to) activeStackSubIdx++;
    save();
  };

  const remove = (idx) => {
    items.splice(idx, 1);
    if (activeStackSubIdx === idx) activeStackSubIdx = -1;
    else if (activeStackSubIdx > idx) activeStackSubIdx--;
    save();
  };

  const add = (type, atIdx = -1) => {
    if (items.length >= 12) { toast('A stack can contain up to 12 widgets', true); return; }
    if (!type || ['stack', 'command'].includes(type) || !catalog.widgets.some((cw) => cw.type === type)) return;
    const newItem = { id: `card-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, type, enabled: true, options: defaultOptions(type) };
    let newIdx;
    if (atIdx >= 0 && atIdx <= items.length) {
      items.splice(atIdx, 0, newItem);
      newIdx = atIdx;
    } else {
      items.push(newItem);
      newIdx = items.length - 1;
    }
    activeStackSubIdx = newIdx;
    save();
    toast(`${widgetDef(type).name} added to Smart Stack`);
  };

  const rowsAndConfigs = [];
  items.forEach((item, i) => {
    const d = widgetDef(item.type);
    const isOpen = activeStackSubIdx === i;
    const row = h('div', {
      class: 'stack-row' + (item.enabled ? '' : ' off') + (isOpen ? ' selected has-config-open' : ''),
      draggable: 'true',
      'data-idx': i,
      onclick: (e) => {
        if (e.target.closest('input, button, .stack-row-handle')) return;
        activeStackSubIdx = isOpen ? -1 : i;
        renderInspector();
      },
      ondragstart: (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON') {
          e.preventDefault();
          return;
        }
        row.classList.add('dragging');
        e.dataTransfer.setData('application/phonebox-stack-idx', String(i));
        e.dataTransfer.setData('text/plain', 'stack:' + i);
        e.dataTransfer.effectAllowed = 'move';
      },
      ondragend: () => {
        row.classList.remove('dragging');
        document.querySelectorAll('.stack-row.over, .stack-dropzone.over').forEach((el) => el.classList.remove('over'));
      },
      ondragover: (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = e.dataTransfer.types.includes('application/phonebox-stack-idx') ? 'move' : 'copy';
        row.classList.add('over');
      },
      ondragleave: () => row.classList.remove('over'),
      ondrop: (e) => {
        e.preventDefault();
        e.stopPropagation();
        row.classList.remove('over');
        const fromIdxStr = e.dataTransfer.getData('application/phonebox-stack-idx');
        if (fromIdxStr !== '' && fromIdxStr != null) {
          const fromIdx = parseInt(fromIdxStr, 10);
          if (!isNaN(fromIdx) && fromIdx !== i) move(fromIdx, i);
          return;
        }
        const type = e.dataTransfer.getData('application/phonebox-widget-type') || e.dataTransfer.getData('text/plain');
        if (type && !['stack', 'command'].includes(type) && !type.startsWith('stack:')) {
          add(type, i);
        }
      }
    },
      h('span', { class: 'stack-row-handle', title: 'Drag to reorder' }, '⋮⋮'),
      h('input', {
        type: 'checkbox',
        class: 'stack-row-check',
        title: item.enabled ? 'Enabled (shown in rotation)' : 'Disabled (hidden)',
        checked: item.enabled,
        onchange: (e) => { e.stopPropagation(); item.enabled = e.target.checked; save(); }
      }),
      h('span', { class: 'stack-row-ico' }, d.icon),
      h('span', { class: 'stack-row-name', title: 'Click to edit settings' }, d.name),
      h('span', { class: 'stack-row-chevron', title: isOpen ? 'Close settings' : 'Open settings' }, isOpen ? '▾' : '▸'),
      h('div', { class: 'stack-row-actions' },
        h('button', { type: 'button', class: 'stack-btn-sm', title: 'Move up', disabled: i === 0, onclick: (e) => { e.stopPropagation(); move(i, i - 1); } }, '▲'),
        h('button', { type: 'button', class: 'stack-btn-sm', title: 'Move down', disabled: i === items.length - 1, onclick: (e) => { e.stopPropagation(); move(i, i + 1); } }, '▼'),
        h('button', { type: 'button', class: 'stack-btn-sm stack-btn-del', title: 'Remove', onclick: (e) => { e.stopPropagation(); remove(i); } }, '✕')
      )
    );
    rowsAndConfigs.push(row);

    if (isOpen) {
      const subW = { type: item.type, options: item.options || {} };
      const subOptions = (d.options || []).filter((opt) => opt.key !== 'widgets');
      const configBox = h('div', { class: 'stack-sub-config' },
        h('div', { class: 'stack-sub-header' },
          h('span', { style: { fontWeight: '600', fontSize: '12px', color: 'var(--accent)' } }, `⚙️ ${d.icon} ${d.name} settings`),
          h('button', { type: 'button', class: 'stack-btn-sm', title: t('panel.close'), onclick: (e) => { e.stopPropagation(); activeStackSubIdx = -1; renderInspector(); } }, '✕')
        ),
        ...(subOptions.length > 0
          ? subOptions.map((subO) => optionField(subW, subO, (key, val) => {
              item.options = item.options || {};
              item.options[key] = val;
              save(false);
            }))
          : [h('p', { class: 'hint', style: { margin: '2px 0 0', fontSize: '12px' } }, 'This widget has no additional settings.')])
      );
      rowsAndConfigs.push(configBox);
    }
  });

  const dropzone = h('div', {
    class: 'stack-dropzone',
    ondragover: (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      dropzone.classList.add('over');
    },
    ondragleave: () => dropzone.classList.remove('over'),
    ondrop: (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('over');
      const fromIdxStr = e.dataTransfer.getData('application/phonebox-stack-idx');
      if (fromIdxStr !== '' && fromIdxStr != null) {
        const fromIdx = parseInt(fromIdxStr, 10);
        if (!isNaN(fromIdx)) move(fromIdx, items.length - 1);
        return;
      }
      const type = e.dataTransfer.getData('application/phonebox-widget-type') || e.dataTransfer.getData('text/plain');
      if (type && !['stack', 'command'].includes(type) && !type.startsWith('stack:')) {
        add(type);
      }
    }
  },
    h('span', { style: { fontSize: '18px' } }, '＋'),
    h('span', {}, items.length ? 'Drag a widget here from the palette' : 'Stack is empty. Drag a widget here from the palette')
  );

  const quickSelect = h('div', { class: 'row', style: { gap: '6px', marginTop: '8px' } },
    h('select', { id: 'stackQuickAdd', style: { flex: '1' } },
      ...catalog.widgets.filter((cw) => !['stack', 'command'].includes(cw.type)).map((cw) => h('option', { value: cw.type }, `${cw.icon} ${cw.name}`))
    ),
    h('button', { type: 'button', class: 'btn sm', onclick: () => {
      const sel = $('stackQuickAdd');
      if (sel?.value) add(sel.value);
    } }, '＋ Add')
  );

  return h('div', { class: 'field' },
    h('label', {}, o.label || 'Widgets in stack'),
    h('span', { class: 'hint', style: { margin: '2px 0 8px', display: 'block' } },
      'Click a widget row to edit its settings. Drag rows or use the arrows to reorder.'),
    h('div', {
      class: 'stack-list',
      ondragover: (e) => e.preventDefault(),
      ondrop: (e) => {
        if (e.target.closest('.stack-row, .stack-sub-config')) return;
        e.preventDefault();
        const type = e.dataTransfer.getData('application/phonebox-widget-type') || e.dataTransfer.getData('text/plain');
        if (type && !['stack', 'command'].includes(type) && !type.startsWith('stack:')) add(type);
      }
    }, ...rowsAndConfigs),
    dropzone,
    quickSelect
  );
}

function optionField(w, o, onValChange) {
  if (o.type === 'stack-widgets' || (w.type === 'stack' && o.key === 'widgets')) {
    return renderStackWidgetsOption(w, o);
  }
  const v = optVal(w, o);
  const set = (key, val) => {
    if (onValChange) { w.options = w.options || {}; w.options[key] = val; onValChange(key, val); }
    else setWOpt(w, key, val);
  };
  const field = (...kids) => h('div', { class: 'field' }, h('label', {}, o.label), ...kids);
  switch (o.type) {
    case 'bool':
      return h('label', { class: 'check', style: { marginBottom: '10px' } }, h('input', { type: 'checkbox', checked: v !== false, onchange: (e) => set(o.key, e.target.checked) }), o.label);
    case 'select':
      return field(h('select', { onchange: (e) => set(o.key, e.target.value) }, ...o.choices.map(([k, l]) => h('option', { value: k, selected: k === v }, l))));
    case 'multi': {
      // read the stored value on every change: the inspector is not rebuilt between two ticks
      const cur = () => { const x = optVal(w, o); return Array.isArray(x) ? x : []; };
      const optsBox = h('div', { class: 'opts' });
      let currentChoices = [...(o.choices || [])];
      const renderChoices = (choices) => {
        currentChoices = choices;
        const selected = cur();
        optsBox.replaceChildren(...choices.map(([k, l]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: selected.includes(k), onchange: (e) => {
          const picked = new Set(cur());
          if (e.target.checked) picked.add(k); else picked.delete(k);
          const knownOrder = currentChoices.map((c) => c[0]).filter((x) => picked.has(x));
          const preservedUnknown = [...picked].filter((x) => !knownOrder.includes(x));
          const next = [...knownOrder, ...preservedUnknown];
          if (!next.length) { e.target.checked = true; toast('Keep at least one', true); return; }
          set(o.key, next);
        } }), l)));
      };
      const withSaved = (list) => {
        const seen = new Set(list.map((c) => c[0]));
        const out = [...list];
        for (const id of cur()) if (id && !seen.has(id)) { seen.add(id); out.push([id, id]); }
        return out;
      };
      const baseChoices = [...(o.choices || [])];
      renderChoices(withSaved(baseChoices));
      if (o.key === 'providers') {
        apiFetch('/quotas').then((r) => r.ok ? r.json() : null).then((data) => {
          const seen = new Set(baseChoices.map((c) => c[0]));
          const merged = [...baseChoices];
          for (const p of (data?.providers || [])) {
            if (p?.id && !seen.has(p.id)) {
              seen.add(p.id);
              merged.push([p.id, p.name || p.id]);
            }
          }
          renderChoices(withSaved(merged));
        }).catch(() => {});
      }
      return field(optsBox);
    }
    case 'control-target': {
      let selected = v;
      const select = h('select', { onchange: e => { selected=e.target.value; set(o.key, selected); } }, h('option', { value: '' }, '(automatic / all)'));
      const load = async () => {
        try {
          const response = await apiFetch('/controls/state');
          if (!response.ok) return;
          const data = await response.json();
          let items = o.group === 'application' ? [...new Set((data.audio?.sessions || []).map(s => s.name))].map(name => ({ id: name, name }))
            : o.group === 'media' ? data.media || [] : o.group === 'monitor' ? data.monitors || []
            : (data.audio?.devices || []).filter(d => !o.group || d.direction === o.group);
          select.replaceChildren(h('option', { value: '' }, '(automatic / all)'),
            ...items.map(item => h('option', { value: item.id, selected: item.id === selected }, item.name)));
          if (selected && !items.some(item => item.id === selected)) select.append(h('option', { value: selected, selected: true }, 'Unavailable: ' + selected));
        } catch (_) { }
      };
      load();
      return field(h('div', { class: 'row', style: { gap: '8px' } }, select, h('button', { class: 'btn sm', onclick: load }, 'Refresh')));
    }
    case 'number':
      return field(h('input', { type: 'number', min: o.min, max: o.max, value: v ?? '', style: { maxWidth: '140px' }, onchange: (e) => set(o.key, e.target.value === '' ? o.default : Number(e.target.value)) }));
    case 'textarea':
      return field(h('textarea', { rows: /^command/.test(o.key) ? 3 : 4, style: /^command/.test(o.key) ? { fontFamily: 'Consolas, monospace', fontSize: '12.5px' } : {}, oninput: (e) => set(o.key, e.target.value) }, v ?? ''),
        o.key === 'command' ? h('span', { class: 'hint' }, 'Runs with PowerShell on Windows. The phone never sees the command, only its output. Tap the widget on the phone to run it now.')
          : o.key === 'commandUnix' ? h('span', { class: 'hint' }, 'On Linux (bash) and macOS (zsh) this one runs instead; empty = the command above.') : null);
    case 'lines':
      return field(h('textarea', { rows: 5, oninput: (e) => set(o.key, e.target.value.split('\n').map((x) => x.trim()).filter(Boolean)) }, (Array.isArray(v) ? v : []).join('\n')));
    case 'color':
      return field(h('div', { class: 'row', style: { gap: '8px' } }, h('input', { type: 'color', value: v || '#fbbf24', oninput: (e) => set(o.key, e.target.value) }),
        h('div', { class: 'swatches' }, ...COLORS.map((c) => h('button', { style: { background: c }, onclick: () => { set(o.key, c); renderInspector(); } })))));
    case 'shortcut':
      return field(h('select', { onchange: (e) => set(o.key, e.target.value) }, h('option', { value: '' }, '(first shortcut)'),
        ...cfg.shortcuts.map((s) => h('option', { value: s.id, selected: s.id === v }, `${s.icon} ${s.label}`))),
        h('span', { class: 'hint' }, 'New shortcuts get their id when you save.'));
    case 'shortcuts': {
      const cur = () => { const x = optVal(w, o); return Array.isArray(x) ? x : []; };
      return field(h('div', { class: 'opts' }, ...cfg.shortcuts.map((s) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cur().includes(s.id), onchange: (e) => {
        set(o.key, cfg.shortcuts.map((x) => x.id).filter((id) => (id === s.id ? e.target.checked : cur().includes(id))));
      } }), `${s.icon} ${s.label}`))));
    }
    default:
      return field(h('input', { type: 'text', value: v ?? '', oninput: (e) => set(o.key, e.target.value) }),
        w.type === 'push' && o.key === 'key' ? h('span', { class: 'hint' }, 'Send data with POST /api/desk/push/<key> — see the Webhooks section.') : null);
  }
}

// ---- template picker: new page (index null) or replace the widgets of page <index>
function miniMap(widgets) {
  return h('div', { class: 'mini' }, ...widgets.map((w) => {
    const b = h('span', {}, widgetDef(w.type).icon);
    b.style.gridArea = `${w.y + 1} / ${w.x + 1} / span ${w.h} / span ${w.w}`;
    return b;
  }));
}

function openTemplates(index) {
  const pick = (t) => {
    const widgets = JSON.parse(JSON.stringify(t ? t.widgets : []));
    // a template lists only what differs from the defaults; the rest is written out like for a widget added by hand
    for (const w of widgets) w.options = { ...defaultOptions(w.type), ...(w.options || {}) };
    if (index == null) {
      cfg.pages.push({ id: '', title: t ? t.title : 'New page', icon: t ? t.icon : '▫️', enabled: true, widgets });
      selPage = cfg.pages.length - 1;
    } else {
      cfg.pages[index].widgets = widgets;
    }
    selWidget = -1;
    closeModal(); renderPages(); changed();
  };
  $('modalBody').replaceChildren(
    h('h3', {}, index == null ? 'New page' : `Replace the widgets of "${cfg.pages[index].title}"`),
    h('div', { class: 'tpl-grid' },
      h('button', { class: 'tpl', onclick: () => pick(null) }, h('div', { class: 'mini empty-mini' }, '＋'), h('b', {}, 'Blank page'), h('small', {}, 'Start from an empty grid.')),
      ...catalog.templates.map((t) => h('button', { class: 'tpl', onclick: () => pick(t) }, miniMap(t.widgets), h('b', {}, `${t.icon} ${t.title}`), h('small', {}, t.desc)))));
  $('modal').hidden = false;
}
let onModalClose = null; // a dialog that has to clean up (the pairing code) sets this
function closeModal() {
  $('modal').hidden = true;
  const done = onModalClose; onModalClose = null;
  done?.();
}

// ---------------------------------------------------------------- phones
let phonesSeen = [];
async function loadPhones() {
  try { phonesSeen = await (await apiFetch('/phones')).json(); } catch (_) { return; }
  renderPhones();
}
function renderPhones() {
  cfg.phones ??= [];
  const ago = (ms) => { if (!ms) return 'not seen since the agent started'; const s = (Date.now() - ms) / 1000; return s < 15 ? 'connected now' : s < 3600 ? `seen ${Math.round(s / 60)} min ago` : `seen ${Math.round(s / 3600)} h ago`; };
  const list = phonesSeen.length ? phonesSeen : [];
  if (!list.length) { $('phoneList').replaceChildren(h('p', { class: 'hint', 'data-i18n': 's.phones.empty' }, t('s.phones.empty'))); return; }
  const entry = (id) => { let e = cfg.phones.find((x) => x.id === id); if (!e) { e = { id, name: '', pages: null }; cfg.phones.push(e); } return e; };
  $('phoneList').replaceChildren(...list.map((ph) => {
    const conf = cfg.phones.find((x) => x.id === ph.id);
    const chosen = conf?.pages || null;
    const all = !chosen?.length;
    const wvMajor = ph.webView ? ph.webView.split('/')[1]?.split(/[.-]/)[0] : '';
    return h('div', { class: 'phone-row' },
      h('div', { class: 'row' },
        h('input', { type: 'text', value: conf?.name || '', placeholder: ph.model || 'Phone', style: { maxWidth: '220px' }, oninput: (e) => { entry(ph.id).name = e.target.value; changed(); } }),
        h('span', { class: 'hint' }, `${ph.model || 'Android device'} · ${ago(ph.lastSeen)}${ph.via ? ' over ' + ph.via : ''}${wvMajor ? ' · WebView ' + wvMajor : ''}`)),
      ph.webviewProblem ? h('p', { class: 'hint', style: { margin: '6px 0 0', color: 'var(--warn)' } }, '⚠ ' + ph.webviewProblem) : null,
      h('label', { class: 'check', style: { marginTop: '8px' } },
        h('input', { type: 'checkbox', checked: all, onchange: (e) => { entry(ph.id).pages = e.target.checked ? null : cfg.pages.map((p) => p.id).filter(Boolean); changed(); renderPhones(); } }),
        'Shows all pages'),
      all ? null : h('div', { class: 'phone-pages' }, ...cfg.pages.filter((p) => p.id).map((p) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: chosen.includes(p.id), onchange: (e) => {
          const e2 = entry(ph.id);
          const set = new Set(e2.pages || []);
          if (e.target.checked) set.add(p.id); else set.delete(p.id);
          e2.pages = cfg.pages.map((x) => x.id).filter((id) => set.has(id));
          changed();
        } }), `${p.icon || ''} ${p.title}`.trim()))));
  }));
}

// ---------------------------------------------------------------- import / export
function download(name, obj) {
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' })), download: name + '.json' });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function pickFile() {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
    input.onchange = async () => { const f = input.files[0]; input.remove(); resolve(f ? await f.text() : null); };
    document.body.appendChild(input); input.click();
  });
}
// A page file: { "phonebox": "pages", "version": 1, "pages": [...] }. Command widgets keep their commands.
function exportPages(pages, name) {
  const withCommands = pages.some((p) => (p.widgets || []).some((w) => w.type === 'command' || w.type === 'html'));
  download(name, { phonebox: 'pages', version: 1, exported: new Date().toISOString(), pages: JSON.parse(JSON.stringify(pages)) });
  toast(withCommands ? 'Exported — it includes command / custom HTML widgets: check them before sharing' : 'Exported');
}
async function importPages() {
  const text = await pickFile();
  if (text == null) return;
  let data;
  try { data = JSON.parse(text); } catch (e) { toast('Not a JSON file: ' + e.message, true); return; }
  // a page file, a whole settings file, a list of pages or a single page
  const pages = Array.isArray(data) ? data : Array.isArray(data.pages) ? data.pages : data.widgets ? [data] : null;
  if (!pages?.length || !pages.every((x) => x && typeof x === 'object' && Array.isArray(x.widgets))) { toast('No pages found in that file', true); return; }
  const known = new Set(catalog.widgets.map((w) => w.type));
  const clean = pages.map((x) => ({ ...JSON.parse(JSON.stringify(x)), id: '', widgets: x.widgets.filter((w) => known.has(w.type)).map((w) => ({ ...w, id: '' })) }));
  const dropped = pages.reduce((n, x) => n + x.widgets.length, 0) - clean.reduce((n, x) => n + x.widgets.length, 0);
  // Command widgets run their command on this computer once saved, and custom HTML can run shortcuts: a file from
  // someone else must not bring those in unseen. Show them and keep them only with an explicit yes.
  const risky = clean.flatMap((p) => p.widgets.filter((w) => (w.type === 'command' && (w.options?.command || w.options?.commandUnix)) || (w.type === 'html' && w.options?.html)));
  if (risky.length) {
    const cut = (label, v) => { const t = String(v ?? ''); return t ? `• ${label}: ${t.length > 200 ? t.slice(0, 200) + ` … (${t.length} characters in all)` : t}` : null; };
    const list = risky.flatMap((w) => w.type === 'command'
      ? [cut('Command (Windows)', w.options.command), cut('Command (Linux / macOS)', w.options.commandUnix)].filter(Boolean)
      : [`• Custom HTML (${String(w.options.html).length} characters)`]).join('\n');
    const keep = confirm(`This file contains ${risky.length} widget(s) that run code on this computer:\n\n${list}\n\nOK = import them as they are (only if you trust the file)\nCancel = import them empty`);
    if (!keep) for (const w of risky) { w.options = { ...w.options }; delete w.options.command; delete w.options.commandUnix; if (w.type === 'html') w.options.html = ''; }
  }
  const replace = cfg.pages.length && confirm(`Import ${clean.length} page(s).\n\nOK = replace all ${cfg.pages.length} current pages\nCancel = add them after the current pages`);
  if (replace) cfg.pages = clean; else cfg.pages.push(...clean);
  selPage = replace ? 0 : cfg.pages.length - clean.length;
  selWidget = -1;
  renderPages(); changed();
  toast(`Imported ${clean.length} page(s)` + (dropped ? ` (${dropped} unknown widget(s) left out)` : '') + ' — remember to save');
}
$('downloadJson').onclick = () => download('phonebox-settings', cfg);
$('uploadJson').onclick = async () => {
  const text = await pickFile();
  if (text == null) return;
  try { JSON.parse(text); } catch (e) { $('jsonErr').textContent = e.message; return; }
  if (!confirm('This replaces all settings, including the commands that shortcuts and command widgets run on this computer. Only load your own or a trusted file. Continue?')) return;
  $('json').value = text;
  $('applyJson').click();
};

// ---------------------------------------------------------------- calendars
const CAL_COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#f87171'];
function renderCalendars() {
  cfg.calendars ??= [];
  $('calList').replaceChildren(...cfg.calendars.map((c, i) => h('div', { class: 'cal-row' },
    h('input', { type: 'text', value: c.name || '', placeholder: 'Name, e.g. Work', oninput: (e) => { c.name = e.target.value; changed(); } }),
    h('input', { type: 'text', class: 'cal-url', value: c.url || '', placeholder: 'https://calendar.google.com/calendar/ical/…/basic.ics', spellcheck: 'false',
      oninput: (e) => { c.url = e.target.value.trim(); changed(); } }),
    h('input', { type: 'color', value: c.color || CAL_COLORS[i % CAL_COLORS.length], title: 'Colour', oninput: (e) => { c.color = e.target.value; changed(); } }),
    h('button', { class: 'btn sm danger', onclick: () => { cfg.calendars.splice(i, 1); renderCalendars(); changed(); } }, 'Remove'))));
}
$('haTest').onclick = async () => {
  $('haState').textContent = 'checking…';
  try {
    const r = await (await apiFetch('/ha/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg.homeAssistant || {}) })).json();
    $('haState').textContent = r.result;
  } catch (_) { $('haState').textContent = 'Could not check'; }
};
$('obsTest').onclick = async () => {
  $('obsState').textContent = 'connecting…';
  try {
    const r = await (await apiFetch('/obs-test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg.obs || {}) })).json();
    $('obsState').textContent = r.result;
  } catch (_) { $('obsState').textContent = 'Could not check'; }
};
$('calAdd').onclick = () => {
  cfg.calendars ??= [];
  cfg.calendars.push({ name: '', url: '', color: CAL_COLORS[cfg.calendars.length % CAL_COLORS.length] });
  renderCalendars(); changed();
};

// ---------------------------------------------------------------- rules
const TRIGGERS = {
  'session-waiting': { label: 'an AI session needs me', match: 'any project (or: api|docs, codex)' },
  'session-busy': { label: 'an AI session is working', match: 'any project (or: api|docs, codex)' },
  'media-playing': { label: 'music or video plays', match: 'any app (or: Spotify|Music)' },
  'process-running': { label: 'an app is running', match: 'zoom|Teams|obs64' },
  'mic-in-use': { label: 'the microphone is in use', match: 'any app (or: Zoom|Teams)' },
  'camera-in-use': { label: 'the camera is in use', match: 'any app (or: Zoom|Teams)' },
  'calendar-event': { label: 'a calendar event is on', match: 'any event (or: meeting|call)' },
  'obs-live': { label: 'OBS is recording or streaming' },
  'cpu-above': { label: 'the CPU is busy', value: '% (for 15 s)', def: 85 },
  idle: { label: 'I am away from the PC', value: 'minutes', def: 5 },
  time: { label: 'it is between', match: '22:00-07:00' },
  push: { label: 'a pushed value', match: 'key, e.g. doorbell' },
  'quota-above': { label: 'an AI quota is above', value: '%', def: 80, match: 'any (or: claude|codex)' },
  'review-requested': { label: 'a GitHub review is requested', match: 'any repo (or: api|web)' },
  'ci-failed': { label: 'CI fails on my pull request', match: 'any repo (or: api|web)' },
  'battery-low': { label: 'a device battery is below', value: '%', def: 20, match: 'any device (or: mouse|headset)' },
  'ping-high': { label: 'the network is slow', value: 'ms (or unreachable)', def: 150 },
  always: { label: 'always (use the days and hours below)' },
};
const ACTIONS = { goto: 'show the page', notify: 'show a notification', push: 'push a value', shortcut: 'run a shortcut' };
const DAYS = [['mon', 'Mo'], ['tue', 'Tu'], ['wed', 'We'], ['thu', 'Th'], ['fri', 'Fr'], ['sat', 'Sa'], ['sun', 'Su']];
const PRIORITIES = { 2: 'low', 5: 'normal', 8: 'high' };
const pageId = (...ids) => ids.find((id) => cfg.pages.some((p) => p.id === id)) || cfg.pages[0]?.id || '';
const RULE_PRESETS = [
  ['✳️ Claude needs me → AI page', () => ({ name: 'Claude needs me', when: 'session-waiting', then: 'goto', page: pageId('ai', 'work'), whileActive: true })],
  ['🎵 Music plays → music page', () => ({ name: 'Music', when: 'media-playing', match: 'Spotify', then: 'goto', page: pageId('music', 'home'), whileActive: true })],
  ['🔴 On air while the mic is on', () => (osName === 'macos'
    ? { name: 'On air', when: 'process-running', match: 'zoom.us|Microsoft Teams|FaceTime', then: 'push', key: 'onair', pushValue: 'On air', whileActive: true }
    : { name: 'On air', when: 'mic-in-use', then: 'notify', text: '{detail} is using the microphone', level: 'warn', whileActive: false })],
  ['📆 In a meeting → on air', () => ({ name: 'In a meeting', when: 'calendar-event', then: 'push', key: 'onair', pushValue: '{detail}', whileActive: true })],
  ['🔥 CPU busy → notification', () => ({ name: 'CPU busy', when: 'cpu-above', value: 90, then: 'notify', text: '{detail} for a while', level: 'warn', whileActive: false })],
  ['🌙 Away → ambient page', () => ({ name: 'Away', when: 'idle', value: 10, then: 'goto', page: pageId('ambient', 'clock', 'calm'), whileActive: true })],
  ['🕙 Evenings → calm page', () => ({ name: 'Evenings', when: 'time', match: '22:00-07:00', then: 'goto', page: pageId('calm', 'clock', 'ambient'), whileActive: true })],
  ['🔔 Doorbell → notification', () => ({ name: 'Doorbell', when: 'push', match: 'doorbell', then: 'notify', text: 'Someone is at the door', level: 'warn', whileActive: false })],
  ['🎯 Quota above 80 % → warning', () => ({ name: 'Quota', when: 'quota-above', value: 80, then: 'notify', text: '{detail}', level: 'warn', whileActive: false, cooldownMin: 60 })],
  ['👀 Review requested → work page', () => ({ name: 'Review requested', when: 'review-requested', then: 'goto', page: pageId('work', 'devops'), whileActive: false, priority: 2, cooldownMin: 30, days: 'mon,tue,wed,thu,fri', during: '09:00-18:00' })],
  ['❌ CI failed → notification', () => ({ name: 'CI failed', when: 'ci-failed', then: 'notify', text: '{detail}', level: 'error', whileActive: false })],
  ['🌅 Workday mornings → daily page', () => ({ name: 'Morning', when: 'always', during: '08:30-09:30', days: 'mon,tue,wed,thu,fri', then: 'goto', page: pageId('daily', 'home'), whileActive: true, priority: 2 })],
  ['🔋 Mouse battery low', () => ({ name: 'Battery low', when: 'battery-low', value: 15, then: 'notify', text: '{detail} — time to charge', level: 'warn', whileActive: false, cooldownMin: 240 })],
  ['🌡️ Too warm (webhook value)', () => ({ name: 'Too warm', when: 'push', match: 'temperature', op: '>', arg: '28', then: 'notify', text: 'It is {detail} °C', level: 'warn', whileActive: false, cooldownMin: 60 })],
  ['➕ Empty rule', () => ({ name: '', when: 'session-waiting', then: 'goto', page: pageId('home'), whileActive: true })],
];
let activeRules = [];

function renderRules() {
  cfg.rules ??= []; cfg.calendars ??= []; cfg.phones ??= []; cfg.homeAssistant ??= {}; cfg.obs ??= { enabled: false, url: 'ws://127.0.0.1:4455' };
  $('rulePresets').replaceChildren(...RULE_PRESETS.map(([label, make]) => h('button', { class: 'btn', onclick: () => {
    cfg.rules.push({ id: '', enabled: true, ...make() });
    renderRules(); changed();
  } }, label)));
  const list = $('ruleList');
  if (!cfg.rules.length) { list.replaceChildren(h('p', { class: 'hint' }, 'No rules yet — start from one of the examples above.')); return; }
  list.replaceChildren(...cfg.rules.map((r, i) => ruleCard(r, i)));
}

function ruleCard(r, i) {
  const set = (k, v, rerender = false) => { r[k] = v; changed(); if (rerender) renderRules(); };
  const t = TRIGGERS[r.when] || TRIGGERS['session-waiting'];
  const sel = (value, options, onchange) => h('select', { onchange: (e) => onchange(e.target.value) },
    ...Object.entries(options).map(([k, v]) => h('option', { value: k, selected: k === value }, typeof v === 'string' ? v : v.label)));
  const text = (key, placeholder, cls = '') => h('input', { type: 'text', class: cls, value: r[key] ?? '', placeholder, oninput: (e) => set(key, e.target.value || null) });

  const cond = [];
  if (t.match) cond.push(text('match', t.match, 'grow'));
  if (r.when === 'push') cond.push(sel(r.op || 'on', { on: 'is on', '>': 'is above', '<': 'is below', '=': 'equals', '!=': 'is not' }, (v) => set('op', v === 'on' ? null : v, true)),
    r.op ? text('arg', 'value', '') : null);
  if (t.value) cond.push(h('input', { type: 'number', min: 0, style: 'width:90px', value: r.value ?? t.def, oninput: (e) => set('value', e.target.value === '' ? null : +e.target.value) }), h('span', { class: 'hint' }, t.value));

  const act = [];
  if (r.then === 'goto') act.push(h('select', { onchange: (e) => set('page', e.target.value) },
    ...(cfg.pages.some((p) => p.id === r.page) ? [] : [h('option', { value: r.page || '', selected: true }, '— pick a page —')]),
    ...cfg.pages.map((p) => h('option', { value: p.id, selected: p.id === r.page }, `${p.icon || ''} ${p.title}`.trim()))));
  if (r.then === 'notify') act.push(text('text', 'text ({detail} = what happened)', 'grow'),
    sel(r.level || 'info', { info: 'info', ok: 'ok', warn: 'warning', error: 'error' }, (v) => set('level', v)));
  if (r.then === 'push') act.push(text('key', 'key, e.g. onair'), text('pushValue', 'value (default: true)', 'grow'));
  if (r.then === 'shortcut') act.push(h('select', { onchange: (e) => set('shortcut', e.target.value || null) }, h('option', { value: '' }, '— pick a shortcut —'),
    ...(cfg.shortcuts || []).map((s) => h('option', { value: s.id, selected: s.id === r.shortcut }, `${s.icon || ''} ${s.label}`.trim()))));

  const num = (key, min, max, width = 64) => h('input', { type: 'number', min, max, style: `width:${width}px`, value: r[key] ?? '', placeholder: '0',
    oninput: (e) => set(key, e.target.value === '' ? (key === 'countdownSec' ? null : 0) : +e.target.value) });
  const days = (r.days || '').split(',').filter(Boolean);
  const dayBtns = h('span', { class: 'days' }, ...DAYS.map(([d, l]) => h('button', { class: 'day' + (!days.length || days.includes(d) ? ' on' : ''), title: 'Only on these days',
    onclick: () => {
      const cur = days.length ? days : DAYS.map(([x]) => x);
      const next = cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d];
      set('days', next.length === 7 || !next.length ? null : DAYS.map(([x]) => x).filter((x) => next.includes(x)).join(','), true);
    } }, l)));
  const opts = h('details', { class: 'ropts', open: !!(r.days || r.during || r.forSec || r.cooldownMin || (r.priority ?? 5) !== 5 || r.countdownSec != null) },
    h('summary', {}, 'Options', h('span', { class: 'hint' }, ' ' + ruleSummary(r))),
    h('div', { class: 'line' }, h('b', {}, 'Only'), dayBtns, h('span', { class: 'hint' }, 'between'), text('during', 'all day (or 09:00-18:00)')),
    h('div', { class: 'line' }, h('b', {}, 'Wait'), h('span', { class: 'hint' }, 'act when it lasts'), num('forSec', 0, 3600), h('span', { class: 'hint' }, 's · then rest'), num('cooldownMin', 0, 1440),
      h('span', { class: 'hint' }, 'min before it may act again')),
    r.then === 'goto' ? h('div', { class: 'line' }, h('b', {}, 'Page'), h('span', { class: 'hint' }, 'priority'),
      sel(String(r.priority ?? 5), PRIORITIES[r.priority ?? 5] ? PRIORITIES : { ...PRIORITIES, [r.priority]: String(r.priority) }, (v) => set('priority', +v)),
      h('span', { class: 'hint' }, '· countdown'), num('countdownSec', 0, 30, 56), h('span', { class: 'hint' }, `s (empty = ${cfg.display.switchCountdownSec ?? 3} s, as in General)`)) : null);

  const live = activeRules.includes(r.id);
  return h('div', { class: 'card rule' + (r.enabled === false ? ' off' : '') },
    h('div', { class: 'line' },
      h('label', { class: 'switch', title: 'Enabled' }, h('input', { type: 'checkbox', checked: r.enabled !== false, onchange: (e) => set('enabled', e.target.checked, true) }), h('span')),
      h('input', { type: 'text', class: 'grow', value: r.name || '', placeholder: 'Name (shown on notifications)', oninput: (e) => set('name', e.target.value) }),
      live ? h('span', { class: 'live' }, '● active now') : null,
      h('button', { class: 'btn sm', title: 'Run the action once', onclick: async () => {
        const res = await apiFetch('/rules/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) });
        toast(res.ok ? 'Done — look at the phone' : 'Could not run it', !res.ok);
      } }, 'Test'),
      h('button', { class: 'btn sm danger', onclick: () => { cfg.rules.splice(i, 1); renderRules(); changed(); } }, 'Delete')),
    h('div', { class: 'line' }, h('b', {}, 'When'), sel(r.when, TRIGGERS, (v) => { r.match = null; r.value = null; set('when', v, true); }), ...cond),
    h('div', { class: 'line' }, h('b', {}, 'Then'), sel(r.then, ACTIONS, (v) => { if (v === 'goto' && !cfg.pages.some((p) => p.id === r.page)) r.page = cfg.pages[0]?.id || null; set('then', v, true); }), ...act),
    r.then !== 'notify' ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: r.whileActive !== false, onchange: (e) => set('whileActive', e.target.checked) }),
      r.then === 'goto' ? 'Only while it lasts (then go back to the previous page)' : r.then === 'shortcut' ? 'Only while it lasts (a toggle shortcut switches back off)' : 'Only while it lasts (then remove the value)') : null,
    opts);
}

function ruleSummary(r) {
  const parts = [];
  if (r.days) parts.push(r.days.split(',').map((d) => d[0].toUpperCase() + d.slice(1, 2)).join(' '));
  if (r.during) parts.push(r.during);
  if (r.forSec) parts.push(`after ${r.forSec} s`);
  if (r.cooldownMin) parts.push(`rest ${r.cooldownMin} min`);
  if (r.then === 'goto' && (r.priority ?? 5) !== 5) parts.push(`${PRIORITIES[r.priority] || r.priority} priority`);
  if (r.then === 'goto' && r.countdownSec != null) parts.push(r.countdownSec ? `${r.countdownSec} s countdown` : 'no countdown');
  return parts.length ? '· ' + parts.join(' · ') : '· every day, at once';
}

// shows which rules hold right now while the Rules section is open
async function pollRules() {
  if (!$('rules').classList.contains('on')) return;
  try {
    const s = await (await apiFetch('/state')).json();
    const next = s.rules || [];
    rulesPausedUntil = s.rulesPaused || null;
    $('rulesPauseBtn').textContent = rulesPausedUntil ? 'Resume rules' : 'Pause all rules for 1 hour';
    $('rulesPausedState').textContent = rulesPausedUntil ? `⏸ Rules are paused until ${new Date(rulesPausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
      : 'Page switches count down on the phone and wait while you use it (General › Page switching).';
    if (next.join() !== activeRules.join()) { activeRules = next; if (!document.activeElement?.closest?.('#ruleList')) renderRules(); }
  } catch (_) {}
}
setInterval(pollRules, 2000);
let rulesPausedUntil = null;
$('rulesPauseBtn').onclick = async () => {
  await apiFetch(`/rules/pause?minutes=${rulesPausedUntil ? 0 : 60}`, { method: 'POST' });
  pollRules();
};

// ---------------------------------------------------------------- battery care
function renderCharge() {
  cfg.charge ??= { enabled: false, min: 50, max: 80, method: 'ha' };
  const sc = cfg.charge.method === 'shortcuts';
  $('chargeHa').hidden = sc; $('chargeOn').hidden = $('chargeOff').hidden = !sc;
  for (const [id, key] of [['chargeOnSel', 'onShortcut'], ['chargeOffSel', 'offShortcut']])
    $(id).replaceChildren(h('option', { value: '' }, '— pick a shortcut —'), ...(cfg.shortcuts || []).map((s) => h('option', { value: s.id, selected: s.id === cfg.charge[key] }, `${s.icon || ''} ${s.label}`.trim())));
}
async function chargeTest(action) {
  if (JSON.stringify(cfg) !== saved) { toast('Save first, then test', true); return; }
  const r = await apiFetch(`/charge/test?action=${action}`, { method: 'POST' });
  const j = await r.json().catch(() => ({}));
  toast(r.ok ? `Power ${action}` : j.error || 'Could not switch', !r.ok);
  pollCharge();
}
async function pollCharge() {
  if (!$('general').classList.contains('on')) return;
  try {
    const s = await (await apiFetch('/charge')).json();
    const p = s.phone;
    const age = p ? Math.round((Date.now() - p.at) / 1000) : null;
    $('chargeState').textContent = (p ? `Phone: ${p.level}% ${p.plugged ? '⚡ charging' : 'on battery'} (${age < 90 ? 'just now' : Math.round(age / 60) + ' min ago'})` : 'No report from the phone yet')
      + (s.power ? ` · power ${s.power}` : '') + (s.error ? ` · ${s.error}` : '');
  } catch (_) {}
}
setInterval(pollCharge, 5000);

// ---------------------------------------------------------------- webhooks
function renderWebhooks() {
  const o = location.origin;
  const auth = '-H "Authorization: Bearer tk_…"';
  const json = '-H "Content-Type: application/json"';
  const ex = [
    ['A number', `curl -X POST ${o}/api/desk/push/temperature ${auth} -d 21.5`],
    ['A status with a subtitle', `curl -X POST ${o}/api/desk/push/build ${auth} ${json} -d "{\\"value\\":\\"passed\\",\\"sub\\":\\"main · 3m 12s\\"}"`],
    ['A list (style: list)', `curl -X POST ${o}/api/desk/push/todo ${auth} ${json} -d "[\\"Ship 0.6.2\\",\\"Buy milk\\"]"`],
    ['Expires after 10 minutes', `curl -X POST "${o}/api/desk/push/door?ttl=600" ${auth} -d open`],
    ['Notification on the panel', `curl -X POST ${o}/api/desk/notify ${auth} ${json} -d "{\\"title\\":\\"Deploy\\",\\"text\\":\\"Production is live\\",\\"level\\":\\"ok\\"}"`],
    ['Switch the panel to a page', `curl -X POST ${o}/api/desk/goto/music ${auth}`],
    ['Refresh everything now', `curl -X POST ${o}/api/desk/refresh ${auth}`],
    ['PowerShell', `Invoke-RestMethod -Method Post ${o}/api/desk/push/cpu-fan -Headers @{ Authorization = 'Bearer tk_…' } -Body 1450`],
  ];
  $('whExamples').replaceChildren(...ex.map(([t, c]) => h('div', { class: 'ex' }, h('span', {}, t), h('code', { class: 'cmdline', title: 'Click to copy', onclick: () => { navigator.clipboard?.writeText(c); toast('Copied'); } }, c))));
  $('whLan').replaceChildren(
    h('p', { class: 'hint', style: { marginTop: 0 } }, 'Webhooks use a Tethernet API key, the same one the AI integrations use. Create one in ',
      h('a', { href: '/#/ai' }, 'Tethernet › AI › Connect'),
      ' and send it as ', h('code', {}, 'Authorization: Bearer tk_…'),
      '. A key opens only the webhook routes (push, notify, goto, refresh), never this editor. Replace it there if it leaks.'),
    h('p', { class: 'hint', style: { marginBottom: 0 } }, 'The examples above use this address (', h('code', {}, o),
      '). From another machine on your tailnet, use that machine\'s Tethernet address instead. The test buttons on this page use your signed-in session, so they need no key.'));
}

async function loadPushed() {
  if (location.hash !== '#webhooks') return;
  try {
    const r = await (await apiFetch('/push')).json();
    const items = Object.entries(r.items || {}).sort((a, b) => b[1].at - a[1].at);
    $('whItems').replaceChildren(...(items.length ? items.map(([k, v]) => h('tr', {},
      h('td', {}, h('code', {}, k)), h('td', { class: 'val' }, JSON.stringify(v.data)), h('td', { class: 'hint' }, new Date(v.at).toLocaleString()),
      h('td', {}, h('button', { class: 'btn sm danger', onclick: async () => { await apiFetch('/push/' + encodeURIComponent(k), { method: 'DELETE' }); loadPushed(); } }, 'Delete'))))
      : [h('tr', {}, h('td', { colspan: 4, class: 'hint' }, 'Nothing pushed yet.'))]));
  } catch (_) {}
}

async function postJson(url, body) {
  const r = await apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body == null ? '' : JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
}

/** Minimal HTML5 drag-and-drop reordering. */
function dragSort(el, arr, done) {
  el.addEventListener('dragstart', (e) => { el.classList.add('dragging'); e.dataTransfer.setData('text/plain', el.dataset.i); });
  el.addEventListener('dragend', () => el.classList.remove('dragging'));
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    el.classList.remove('over');
    const from = +e.dataTransfer.getData('text/plain'), to = +el.dataset.i;
    if (Number.isNaN(from) || from === to) return;
    const [x] = arr.splice(from, 1);
    arr.splice(to, 0, x);
    done(from, to);
  });
}

// ---------------------------------------------------------------- shortcuts
function renderDeck() {
  const deck = $('deck');
  deck.style.setProperty('--cols', deckCols());
  deck.textContent = '';
  cfg.shortcuts.forEach((s, i) => {
    const k = h('div', { class: 'key' + (i === selKey ? ' sel' : ''), draggable: 'true', 'data-i': i, style: { '--k': s.color || '#6b7280' },
      onclick: () => { selKey = i; renderDeck(); } },
      h('span', { class: 'ki' }, s.icon || '•'), h('span', { class: 'kl' }, s.label || '(untitled)'));
    k.style.setProperty('--k', s.color || '#6b7280');
    dragSort(k, cfg.shortcuts, (from, to) => { selKey = to; renderDeck(); changed(); });
    deck.append(k);
  });
  deck.append(h('div', { class: 'key add', onclick: addShortcut }, h('span', { class: 'ki' }, '＋'), h('span', { class: 'kl' }, 'New shortcut')));
  renderEditor();
}

function addShortcut() {
  cfg.shortcuts.push({ id: '', label: 'New shortcut', icon: '⭐', color: '#0ea5e9', cmd: '' });
  selKey = cfg.shortcuts.length - 1;
  renderDeck();
  changed();
  setTimeout(() => document.querySelector('#editor input')?.select(), 0);
}

function renderEditor() {
  const ed = $('editor');
  ed.textContent = '';
  const s = cfg.shortcuts[selKey];
  if (!s) { ed.append(h('p', { class: 'lead', style: { margin: 0 } }, 'No shortcuts yet. Add one with "New shortcut".')); return; }

  const upd = (key, val, rerender = true) => { s[key] = val; if (rerender) renderDeckKeysOnly(); changed(); };
  const text = (key, label, ph = '', hint = '') => h('div', { class: 'field' }, h('label', {}, label),
    h('input', { type: 'text', value: s[key] ?? '', placeholder: ph, oninput: (e) => upd(key, e.target.value) }),
    hint ? h('span', { class: 'hint' }, hint) : null);

  const iconIn = h('input', { type: 'text', class: 'icon-input', value: s.icon || '', maxlength: 8, oninput: (e) => upd('icon', e.target.value) });
  const colorIn = h('input', { type: 'color', value: s.color || '#6b7280', oninput: (e) => { upd('color', e.target.value); markSwatch(); } });
  const sw = h('div', { class: 'swatches' }, ...COLORS.map((c) => h('button', { title: c, style: { background: c }, 'data-c': c,
    onclick: () => { colorIn.value = c; upd('color', c); markSwatch(); } })));
  const markSwatch = () => sw.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.c === s.color));
  markSwatch();
  const cmdIn = h('input', { type: 'text', value: s.cmd || '', placeholder: 'e.g. wt.exe, https://…, builtin:lock', oninput: (e) => upd('cmd', e.target.value, false) });
  const preset = h('select', { onchange: (e) => { if (e.target.value) { cmdIn.value = e.target.value; upd('cmd', e.target.value, false); cmdIn.focus(); } e.target.value = ''; } },
    ...presets().map(([v, l]) => h('option', { value: v }, l)));

  ed.append(
    h('div', { class: 'row', style: { justifyContent: 'space-between', marginBottom: '12px' } },
      h('h3', { style: { margin: 0 } }, 'Edit shortcut'),
      h('div', { class: 'row', style: { gap: '6px' } },
        h('button', { class: 'btn sm', onclick: () => moveKey(-1), disabled: selKey === 0 }, '← Earlier'),
        h('button', { class: 'btn sm', onclick: () => moveKey(1), disabled: selKey === cfg.shortcuts.length - 1 }, 'Later →'),
        h('button', { class: 'btn sm', onclick: testKey }, '▶ Test'),
        h('button', { class: 'btn sm danger', onclick: delKey }, 'Delete'))),
    h('div', { class: 'grid2' },
      h('div', {},
        text('label', 'Label', 'Text shown on the key'),
        h('div', { class: 'field' }, h('label', {}, 'Icon (emoji)'), h('div', { class: 'row' }, iconIn),
          h('div', { class: 'emojis' }, ...EMOJIS.map((em) => h('button', { onclick: () => { iconIn.value = em; upd('icon', em); } }, em)))),
        h('div', { class: 'field' }, h('label', {}, 'Colour'), h('div', { class: 'row' }, colorIn), sw)),
      h('div', {}, ...actionFields(s, upd, text, cmdIn, preset),
        h('div', { class: 'field' }, h('label', {}, 'Id'), h('code', {}, s.id || '(generated on save)')))));
}

// What a key does: run a program, press keys, type text or run a macro; plus the on / off (toggle) options.
const KINDS = { run: 'Run a program, file or address', keys: 'Press keys', text: 'Type text', macro: 'Run a macro (several steps)' };
const kindOf = (s) => (s.cmd === 'builtin:keys' ? 'keys' : s.cmd === 'builtin:text' ? 'text' : s.cmd === 'builtin:macro' ? 'macro' : 'run');
function actionFields(s, upd, text, cmdIn, preset) {
  const kind = kindOf(s);
  const area = (value, ph, rows, oninput) => h('textarea', { rows, placeholder: ph, spellcheck: 'false', oninput }, value);
  const fields = [h('div', { class: 'field' }, h('label', {}, 'What it does'),
    h('select', { onchange: (e) => {
      const k = e.target.value;
      s.cmd = k === 'run' ? '' : 'builtin:' + k;
      if (k !== 'macro') delete s.steps;
      s.args = null; s.cwd = null;
      changed(); renderEditor();
    } }, ...Object.entries(KINDS).map(([k, l]) => h('option', { value: k, selected: k === kind }, l))))];
  if (kind === 'run') {
    fields.push(
      h('div', { class: 'field' }, h('label', {}, 'Command'), cmdIn, preset,
        h('span', { class: 'hint' }, osName === 'windows' ? 'Program, address or built-in command. Anything the Windows Run dialog accepts works.' : 'Program, address or built-in command.')),
      text('args', 'Arguments', osName === 'windows' ? 'e.g. -d D:\\Projects claude' : 'e.g. --new-window ~/Projects'),
      text('cwd', 'Working folder', 'optional'));
  } else if (kind === 'keys') {
    fields.push(text('args', 'Keys', 'e.g. ctrl+shift+m', 'Combine with +, several in a row with commas. Ctrl, Shift, Alt, Win (Cmd on a Mac), letters, digits, F1–F24, enter, tab, esc, space, arrows, home, end, pageup, pagedown, delete, playpause, next, prev, mute, volumeup, volumedown.'));
  } else if (kind === 'text') {
    fields.push(h('div', { class: 'field' }, h('label', {}, 'Text to type'), area(s.args || '', 'Typed into whatever window has the focus', 3, (e) => upd('args', e.target.value, false))));
  } else {
    fields.push(h('div', { class: 'field' }, h('label', {}, 'Steps, one per line'),
      area((s.steps || []).join('\n'), 'keys:ctrl+c\nwait:200\ntext:Hello\nshortcut:terminal', 6, (e) => upd('steps', e.target.value.split('\n').map((x) => x.trim()).filter(Boolean), false)),
      h('span', { class: 'hint' }, 'keys:… presses keys, text:… types, wait:300 waits (milliseconds), shortcut:id runs another shortcut.')));
  }
  if (osName === 'macos' && kind !== 'run') fields.push(h('p', { class: 'hint' }, 'macOS asks once to allow PhoneBoxAgent in System Settings › Privacy & Security › Accessibility.'));
  if (osName === 'linux' && kind !== 'run') fields.push(h('p', { class: 'hint' }, 'Needs xdotool (X11) or wtype (Wayland).'));

  const isMute = s.cmd === 'builtin:mute';
  fields.push(h('label', { class: 'check', style: { marginTop: '4px' } },
    h('input', { type: 'checkbox', checked: !!s.toggle || isMute, disabled: isMute, onchange: (e) => { s.toggle = e.target.checked; changed(); renderEditor(); } }),
    isMute ? 'On / off key (shows whether the sound is muted)' : 'On / off key: the phone shows its state'));
  if (s.toggle && !isMute) {
    fields.push(text('stateKey', 'State from a pushed value (optional)', 'e.g. teams-muted',
      'A value pushed to /api/desk/push/<key> (true / on / 1 = on). Without it the phone shows the state after each tap.'));
    if (kind === 'run') fields.push(text('offCmd', 'Command to switch off (optional)', 'empty = the same command'), text('offArgs', 'Arguments to switch off', ''));
  }
  return fields;
}

function renderDeckKeysOnly() {
  const keys = $('deck').querySelectorAll('.key:not(.add)');
  cfg.shortcuts.forEach((s, i) => {
    const k = keys[i];
    if (!k) return;
    k.style.setProperty('--k', s.color || '#6b7280');
    k.querySelector('.ki').textContent = s.icon || '•';
    k.querySelector('.kl').textContent = s.label || '(untitled)';
  });
}
function moveKey(d) {
  const j = selKey + d;
  [cfg.shortcuts[selKey], cfg.shortcuts[j]] = [cfg.shortcuts[j], cfg.shortcuts[selKey]];
  selKey = j; renderDeck(); changed();
}
function delKey() {
  const s = cfg.shortcuts[selKey];
  if (!confirm(`Delete "${s.label}"?`)) return;
  cfg.shortcuts.splice(selKey, 1);
  selKey = Math.max(0, selKey - 1);
  renderDeck(); changed();
}
async function testKey() {
  const s = cfg.shortcuts[selKey];
  const r = await apiFetch('/shortcuts/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) });
  const j = await r.json().catch(() => ({}));
  r.ok ? toast(`Ran "${s.label}"`) : toast(j.error || 'Could not run it', true);
}

// ---------------------------------------------------------------- general
function renderControlSettings() {
  const root = $('controlSettings');
  const c = cfg.controls ??= { actions: [], profiles: [] }; c.actions ??= []; c.profiles ??= [];
  const field = (label, obj, key, type = 'text') => {
    const input = h('input', {type, value:obj[key] ?? '', 'aria-label':label});
    if (type === 'checkbox') input.checked = !!obj[key];
    input.onchange = () => { obj[key] = type === 'checkbox' ? input.checked : type === 'number' ? Number(input.value) : input.value; changed(); };
    return h('div', {class:'field'},h('label',{},label),input);
  };
  const request = async (path, method='POST') => {
    const r = await apiFetch('/controls/'+path,{method}); const j = await r.json().catch(()=>({}));
    if (!r.ok || j.ok === false) throw new Error(j.error || 'Control request failed'); return j;
  };
  const btn = (text, fn) => h('button',{class:'btn',type:'button',onclick:async e=>{
    const b=e.currentTarget;b.disabled=true;try{await fn();}catch(error){toast(error.message,true);}finally{b.disabled=false;}
  }},text);
  root.replaceChildren(h('h3',{},'Control Deck'),h('p',{class:'hint'},'Define bindings here, then add widgets to a page. Save applies changes. Executable paths and credentials stay on this computer.'));
  root.append(field('Allow PC audio listening',c,'allowListening','checkbox'),field('Enable hold-to-confirm power controls',c,'allowPower','checkbox'),field('Allow third-party radio logo lookup (Radio Browser / TuneIn)',c,'allowOnlineRadioLogos','checkbox'));
  const spotify=h('details',{},h('summary',{},'Spotify connection'));
  const auth=h('p',{class:'hint'},'Register the redirect address in your Spotify Developer app. A Client ID is sufficient; no client secret is used.');
  spotify.append(field('Spotify Client ID',c,'spotifyClientId'),field('Spotify device ID (optional)',c,'spotifyDevice'),auth,
    btn('Connect Spotify',async()=>{
      if(!await save())return; const j=await request('spotify/connect','GET');
      const live=$('controlSettings');const result=h('p',{},'Register redirect address: '+j.redirectUri,h('br'),h('a',{href:j.url,target:'_blank',rel:'noopener'},'Continue to Spotify sign-in'));live.prepend(result);
    }),btn('Check Spotify connection',async()=>{const j=await request('spotify/state','GET');auth.textContent=j.connected?'Connected':j.error || 'Not connected';}),
    btn('Disconnect Spotify',async()=>{await request('spotify/disconnect');auth.textContent='Disconnected';}));
  root.append(spotify);
  const integration=h('details',{},h('summary',{},'Optional audio integrations'),field('SoundVolumeView executable path',c,'mixerExecutable'),field('Installed Voicemeeter Remote DLL path (64-bit)',c,'mixerLibrary'));root.append(integration);
  const hints={shortcut:'Target: existing shortcut ID.',app:'Target: application shortcut ID.',macro:'Target: macro shortcut ID.',snippet:'Target: text shortcut ID.',meeting:'Target: meeting shortcut ID.',discord:'Target: Discord shortcut ID.',focus:'Target: work/focus macro shortcut ID.',project:'Target: folder/project shortcut ID.',keys:'Target: chord, e.g. Ctrl+Shift+M.',text:'Target: text to type.',task:'Target: executable shortcut ID. Output remains on the computer.',server:'Target: executable shortcut ID. Stop affects only the process started by this control.',sound:'Target: full sound file path. Device: output ID. Value: volume 0–100.',radio:'Target: direct HTTP(S) stream or Windows-only HLS (.m3u8) URL. Device: output ID. Value: volume 0–100.',playlist:'Target: spotify:playlist:… (also album, track or episode).',midi:'Target: hex MIDI bytes, e.g. B0 07 {value}. Device: numeric output port. Value: 0–127.',osc:'Target: OSC address, e.g. /volume. Device: host:port. Value: whole number (sent as an OSC float).',service:'Target: Windows service name. Argument: start, stop, restart.',workflow:'Target: owner/repo. Argument: workflow filename. Device: optional branch/ref.','window-layout':'Target: process name. Argument: left, right, center, max.','display-profile':'Target: monitor ID. Argument: JSON with width, height, hz, optional x/y.','audio-route':'Target: process.exe. Device: output ID. Requires SoundVolumeView.',mixer:'Target: Strip[0].Gain or Bus[0].Gain. Value: −60 to 12 dB.','mixer-mute':'Target: Strip[0].Mute (or supported toggle). Value: 0 or 1.',presentation:'Target: POWERPNT or soffice. Argument: start, next, prev, end, blank.'};
  const stationFilter = h('input', { type: 'search', placeholder: 'Filter stations…', style: { marginBottom: '6px' } });
  const stationList = h('div', { class: 'stack-list' });
  const radioDetails = h('details', {}, h('summary', {}, 'Radio stations (enable & order)'),
    h('p', { class: 'hint' }, 'Order and enablement apply to all Radio widgets using the configured stations below.'),
    stationFilter, stationList);
  root.append(radioDetails);
  const actions = h('div'); root.append(h('h4', {}, 'Control bindings'), actions);

  let renderStations = () => {};
  const moveRadio = (fromIdx, toIdx) => {
    const radios = c.actions.filter((a) => a.kind === 'radio');
    if (fromIdx < 0 || fromIdx >= radios.length || toIdx < 0 || toIdx >= radios.length || fromIdx === toIdx) return;
    const [moved] = radios.splice(fromIdx, 1);
    radios.splice(toIdx, 0, moved);
    let rPtr = 0;
    c.actions = c.actions.map((a) => (a.kind === 'radio' ? radios[rPtr++] : a));
    changed();
    renderStations();
    renderActions();
  };

  renderStations = () => {
    const radios = c.actions.filter((a) => a.kind === 'radio');
    const q = stationFilter.value.trim().toLowerCase();
    const visible = q ? radios.filter((r) => (r.label || r.id || '').toLowerCase().includes(q)) : radios;
    if (!visible.length) {
      stationList.replaceChildren(h('p', { class: 'hint', style: { margin: '6px 0' } }, radios.length ? 'No matching radio stations.' : 'No radio stations configured yet.'));
      return;
    }
    stationList.replaceChildren(...visible.map((station) => {
      const idx = radios.indexOf(station);
      const isEnabled = station.enabled !== false;
      const row = h('div', {
        class: 'stack-row' + (isEnabled ? '' : ' off'),
        draggable: !q ? 'true' : null,
        ondragstart: (e) => {
          if (q || e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON') { e.preventDefault(); return; }
          row.classList.add('dragging');
          e.dataTransfer.setData('application/phonebox-radio-idx', String(idx));
          e.dataTransfer.effectAllowed = 'move';
        },
        ondragend: () => {
          row.classList.remove('dragging');
          stationList.querySelectorAll('.stack-row.over').forEach((el) => el.classList.remove('over'));
        },
        ondragover: (e) => {
          if (q) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          row.classList.add('over');
        },
        ondragleave: () => row.classList.remove('over'),
        ondrop: (e) => {
          if (q) return;
          e.preventDefault();
          e.stopPropagation();
          row.classList.remove('over');
          const fromIdx = parseInt(e.dataTransfer.getData('application/phonebox-radio-idx'), 10);
          if (!Number.isNaN(fromIdx) && fromIdx !== idx) moveRadio(fromIdx, idx);
        }
      },
        h('span', { class: 'stack-row-handle', title: q ? 'Clear search to drag' : 'Drag to reorder' }, '⋮⋮'),
        h('input', {
          type: 'checkbox',
          class: 'stack-row-check',
          checked: isEnabled,
          title: isEnabled ? 'Enabled' : 'Disabled',
          onchange: (e) => {
            e.stopPropagation();
            station.enabled = e.target.checked;
            changed();
            renderStations();
            renderActions();
          }
        }),
        h('span', { class: 'stack-row-ico' }, '📻'),
        h('span', { class: 'stack-row-name', title: station.target || '' }, station.label || station.id),
        h('div', { class: 'stack-row-actions' },
          h('button', { type: 'button', class: 'stack-btn-sm', title: 'Move up', disabled: !!q || idx === 0, onclick: (e) => { e.stopPropagation(); moveRadio(idx, idx - 1); } }, '▲'),
          h('button', { type: 'button', class: 'stack-btn-sm', title: 'Move down', disabled: !!q || idx === radios.length - 1, onclick: (e) => { e.stopPropagation(); moveRadio(idx, idx + 1); } }, '▼')
        )
      );
      return row;
    }));
  };
  stationFilter.oninput = () => renderStations();

  const renderActions = () => {
    actions.replaceChildren(...c.actions.map((a) => {
      if (a.enabled === undefined) a.enabled = true;
      const box = h('details', {}, h('summary', {}, a.label || a.id));
      const kind = h('select', { 'aria-label': 'Control kind' }, ...Object.keys(hints).map((k) => h('option', { value: k, selected: a.kind === k }, k)));
      const hint = h('p', { class: 'hint' }, hints[a.kind] || 'Select a kind.');
      const iconField = field('Icon / logo URL (optional)', a, 'icon');
      iconField.hidden = a.kind !== 'radio';
      kind.onchange = () => { a.kind = kind.value; hint.textContent = hints[a.kind]; iconField.hidden = a.kind !== 'radio'; changed(); renderStations(); };
      const enField = field('Enabled', a, 'enabled', 'checkbox');
      enField.querySelector('input').addEventListener('change', () => renderStations());
      const lblField = field('Control label', a, 'label');
      lblField.querySelector('input').addEventListener('change', () => renderStations());
      box.append(enField, field('Control ID', a, 'id'), lblField, h('label', {}, 'Kind'), kind, hint, field('Target', a, 'target'), iconField, field('Argument', a, 'argument'), field('Device / port / branch', a, 'device'), field('Value', a, 'value', 'number'));
      const output = h('pre', { style: { maxHeight: '240px', overflow: 'auto', whiteSpace: 'pre-wrap' } });
      box.append(btn('Show task output', async () => { const r = await apiFetch('/controls/task-output/' + encodeURIComponent(a.id)); if (!r.ok) throw new Error('Output unavailable'); output.textContent = await r.text(); }), btn('Remove control', () => { c.actions = c.actions.filter((x) => x !== a); changed(); renderActions(); }), output);
      return box;
    }));
    renderStations();
  };
  renderActions();
  root.append(btn('Add control', () => { c.actions.push({ id: 'control-' + crypto.randomUUID().slice(0, 8), label: 'New control', kind: 'shortcut', target: '', value: 75, enabled: true }); changed(); renderActions(); actions.lastChild.open = true; }));

  const radioDir = h('details', {}, h('summary', {}, 'Import & verify radio stations (radio-browser.info)'));
  const countrySelect = h('select', { 'aria-label': 'Country', style: { minWidth: '200px' } }, h('option', { value: '' }, 'Load countries first…'));
  const limitInput = h('input', { type: 'number', min: 1, max: 100, value: 30, style: { width: '90px' }, 'aria-label': 'Station count' });
  const dirStatus = h('p', { class: 'hint', style: { margin: '6px 0' } }, 'Import popular stations by country from the public radio-browser.info directory (CC0), or check configured radio stream URLs.');
  const checkReport = h('pre', { style: { maxHeight: '200px', overflow: 'auto', whiteSpace: 'pre-wrap' } });
  radioDir.append(
    dirStatus,
    h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', marginBottom: '8px' } },
      btn('Load countries', async () => {
        try {
          const res = await request('radio-directory/countries', 'GET');
          const list = res.countries || [];
          countrySelect.replaceChildren(
            h('option', { value: '' }, '— Select country —'),
            ...list.map((cty) => h('option', { value: cty.code }, `${cty.name} (${cty.stationCount})`))
          );
          dirStatus.textContent = `Loaded ${list.length} countries.`;
        } catch (e) {
          dirStatus.textContent = e.message || 'Could not load countries from radio-browser.info.';
          throw e;
        }
      }),
      countrySelect,
      limitInput,
      btn('Import stations', async () => {
        const cc = countrySelect.value;
        if (!cc) { toast('Select a country first', true); return; }
        const MAX_ACTIONS = 512;
        c.actions ||= [];
        if (c.actions.length >= MAX_ACTIONS) {
          dirStatus.textContent = `Control Deck is full (${MAX_ACTIONS} controls maximum). Remove unused controls before importing.`;
          toast(`Control Deck is full (${MAX_ACTIONS} max)`, true);
          return;
        }
        const limit = Math.max(1, Math.min(100, parseInt(limitInput.value || '30', 10)));
        try {
          const res = await request(`radio-directory/stations?country=${encodeURIComponent(cc)}&limit=${limit}`, 'GET');
          const stations = res.stations || [];
          const existingTargets = new Set(c.actions.filter((a) => a.kind === 'radio').map((a) => (a.target || '').trim().toLowerCase()));
          const existingIds = new Set(c.actions.map((a) => a.id));
          let added = 0, skipped = 0, capped = 0;
          for (const st of stations) {
            const normUrl = (st.streamUrl || '').trim().toLowerCase();
            if (!normUrl || existingTargets.has(normUrl)) { skipped++; continue; }
            if (c.actions.length >= MAX_ACTIONS) { capped++; continue; }
            let id = st.id || ('radio-' + crypto.randomUUID().slice(0, 8));
            let suffix = 2;
            while (existingIds.has(id)) id = `${st.id}-${suffix++}`;
            existingIds.add(id);
            existingTargets.add(normUrl);
            c.actions.push({ id, label: st.label, kind: 'radio', target: st.streamUrl, value: 80, enabled: true });
            added++;
          }
          if (added > 0) { changed(); renderActions(); }
          const msg = `Imported ${added} new station(s)`
            + (skipped ? ` (${skipped} already present)` : '')
            + (capped ? ` — stopped at ${MAX_ACTIONS}-control limit (${capped} omitted)` : '')
            + '. Click Save to apply.';
          dirStatus.textContent = msg;
          toast(capped ? `Imported ${added} stations (${MAX_ACTIONS} limit reached)` : `Imported ${added} station(s)`);
        } catch (e) {
          dirStatus.textContent = e.message || 'Could not import stations from radio-browser.info.';
          throw e;
        }
      }),
      btn('Check configured streams', async () => {
        const radios = c.actions.filter((a) => a.kind === 'radio');
        if (!radios.length) { toast('No radio controls configured', true); return; }
        dirStatus.textContent = `Checking ${radios.length} stream(s)…`;
        const r = await apiFetch('/controls/radio-directory/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stations: radios.map((a) => ({ id: a.id, streamUrl: a.target })) })
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Stream check failed');
        const results = j.results || [];
        const byId = new Map(results.map((x) => [x.id, x]));
        const okCount = results.filter((x) => x.ok).length;
        dirStatus.textContent = `Checked ${results.length} stream(s): ${okCount} live, ${results.length - okCount} unreachable (no controls were modified).`;
        checkReport.textContent = radios.map((a) => {
          const st = byId.get(a.id);
          return `${st?.ok ? '✓' : '✗'} ${a.label || a.id} — ${st?.status || 'Unknown'} (${a.target})`;
        }).join('\n');
      })
    ),
    checkReport
  );
  root.append(radioDir);
  root.append(h('details',{},h('summary',{},'Available shortcut IDs'),h('p',{class:'hint'},'Create executable, text and macro shortcuts in Deck first.'),...cfg.shortcuts.map(s=>h('div',{},s.id+' — '+s.label))));
  const profiles=h('div');root.append(h('h4',{},'Audio and routine profiles'),profiles);
  const renderProfiles=()=>profiles.replaceChildren(...c.profiles.map(p=>{
    const box=h('details',{},h('summary',{},p.label || p.id));
    box.append(field('Profile ID',p,'id'),field('Profile label',p,'label'),field('Override output device ID',p,'output'),field('Override microphone device ID',p,'input'));
    const levels=h('details',{},h('summary',{},'Captured audio levels'));
    for(const level of p.levels || []) levels.append(h('p',{class:'hint'},level.kind+': '+level.id),field('Volume',level,'volume','number'),field('Muted',level,'muted','checkbox'));
    box.append(levels);
    const list=h('textarea',{'aria-label':'Profile action IDs',rows:3},(p.actions || []).join('\n'));
    list.onchange=()=>{p.actions=list.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);changed();};
    box.append(h('label',{},'Control IDs to run in order'),list,h('p',{class:'hint'},(p.levels?.length || 0)+' captured levels. Explicit input/output overrides take precedence over captured audio roles.'),btn('Remove profile',()=>{c.profiles=c.profiles.filter(x=>x!==p);changed();renderProfiles();}));return box;
  }));renderProfiles();
  root.append(btn('Capture current audio profile',async()=>{c.profiles.push(await request('capture'));changed();renderProfiles();profiles.lastChild.open=true;}),btn('Add routine profile',()=>{c.profiles.push({id:'profile-'+crypto.randomUUID().slice(0,8),label:'New routine',levels:[],defaults:{},actions:[]});changed();renderProfiles();profiles.lastChild.open=true;}));
  const hardware=h('pre',{style:{maxHeight:'240px',overflow:'auto',whiteSpace:'pre-wrap'}});
  root.append(btn('List device, monitor and MIDI IDs',async()=>{
    const d=await request('state','GET');hardware.textContent=[...(d.audio?.devices || []).map(i=>i.direction+': '+i.name+'\n'+i.id),...(d.monitors || []).map(i=>'Monitor: '+i.name+'\n'+i.id),...(d.midi || []).map(i=>'MIDI: '+i.name+'\n'+i.id)].join('\n\n');if(d.hardwareLoading)hardware.textContent+='\nHardware discovery is running; refresh shortly.';
  }),hardware);
}

let appearancePreviewFrame = null, appearancePreviewReady = false, appearancePreviewObserver = null;

function appearanceEditor(owner, parents, label, widget = false) {
  const root = h('details', { 'aria-label': label, class: 'appearance-editor', style: { marginTop: '12px' } });
  const effective = () => PhoneBoxAppearance.resolve(...parents(), owner.appearance);
  const update = () => { changed(); renderCanvas(); };
  const set = (key, value) => {
    const appearance = { ...(owner.appearance || {}) };
    if (value == null) delete appearance[key]; else appearance[key] = value;
    if (Object.keys(appearance).length) owner.appearance = appearance; else delete owner.appearance;
    update();
  };
  const render = () => {
    const current = effective();
    const style = h('select', { 'aria-label': 'Surface style', onchange: e => {
      if (e.target.value) owner.appearance = { style: e.target.value }; else delete owner.appearance;
      update(); render();
    } }, ...[['', 'Inherit / current look'], ['default', 'Original appearance'], ['cards', 'Rounded cards'], ['flat', 'Flat surfaces'], ['borderless', 'Content only'], ['seamless', 'Seamless panel']]
      .map(([value, text]) => h('option', { value, selected: (owner.appearance?.style || '') === value }, text)));
    const fields = [h('div', { class: 'field' }, h('label', {}, 'Surface style'), style)];
    const fontLabels = { default: 'Original font', sans: 'Sans-serif', rounded: 'Rounded', condensed: 'Condensed', serif: 'Serif', mono: 'Monospace' };
    const inheritedFont = (() => {
      const inherited = { ...(owner.appearance || {}) }; delete inherited.font;
      return PhoneBoxAppearance.resolve(...parents(), inherited).font;
    })();
    fields.push(h('div', { class: 'field' }, h('label', {}, 'Font'),
      h('select', { 'aria-label': 'Font', onchange: e => { set('font', e.target.value || null); render(); } },
        h('option', { value: '', selected: owner.appearance?.font == null }, !inheritedFont || inheritedFont === 'default' ? 'Original widget font' : 'Inherit (' + fontLabels[inheritedFont] + ')'),
        ...Object.entries(fontLabels).map(([value, text]) => h('option', { value, selected: owner.appearance?.font === value }, text)))));
    const numeric = (key, title, max, fallback, min = 0, step = 1, unit = ' px') => {
      const value = current[key];
      const output = h('output', { style: { minWidth: '80px', fontVariantNumeric: 'tabular-nums' } }, value == null ? 'Automatic' : value + unit);
      const input = h('input', { type: 'range', min, max, step, value: value ?? fallback, 'aria-label': title, style: { flex: '1', minWidth: '60px' } });
      input.oninput = () => { set(key, Number(input.value)); output.textContent = input.value + unit; };
      const reset = h('button', { type: 'button', class: 'btn sm', 'aria-label': 'Inherit ' + title.toLowerCase(), onclick: () => { set(key, null); render(); } }, 'Inherit');
      fields.push(h('div', { class: 'field' }, h('label', {}, title), h('div', { class: 'row', style: { gap: '10px' } }, input, output, reset)));
    };
    numeric('fontScale', 'Font size', 200, 100, 50, 5, '%');
    numeric('radius', 'Corner radius', 32, 16);
    if (!widget) numeric('gap', 'Widget spacing', 24, 8);
    numeric('padding', 'Widget inner padding', 24, 12);
    if (!widget) numeric('pagePadding', 'Page edge padding', 32, 14);
    for (const [key, title] of [['border', 'Widget border'], ['shadow', 'Widget shadow']]) {
      const value = owner.appearance?.[key];
      const inherited = { ...(owner.appearance || {}) }; delete inherited[key];
      const fallback = PhoneBoxAppearance.resolve(...parents(), inherited)[key];
      fields.push(h('div', { class: 'field' }, h('label', {}, title),
        h('select', { 'aria-label': title, onchange: e => set(key, e.target.value === '' ? null : e.target.value === 'true') },
          h('option', { value: '', selected: value == null }, fallback == null ? 'Original widget default' : 'Inherit (' + (fallback ? 'on' : 'off') + ')'),
          h('option', { value: 'true', selected: value === true }, 'On'), h('option', { value: 'false', selected: value === false }, 'Off'))));
    }
    root.replaceChildren(h('summary', {}, label), h('p', { class: 'hint' }, widget
      ? 'Overrides the page and global appearance. Inherit restores the preset or parent value.'
      : 'Choose a preset, then adjust individual values. Safe areas and page navigation remain reserved.'), ...fields,
      h('button', { type: 'button', class: 'btn sm', onclick: () => { delete owner.appearance; update(); render(); } }, t('s.appearance.reset')));
  };
  render(); return root;
}

function renderAppearanceSettings() {
  const root = $('appearanceSettings');
  appearancePreviewObserver?.disconnect();
  appearancePreviewFrame = null; appearancePreviewReady = false;
  const editor = appearanceEditor(cfg.display, () => [], t('s.appearance.global'));
  editor.open = true;
  const preview = h('div', { class: 'preview', hidden: true });
  const selector = h('select', { id: 'appearancePreviewPage', 'aria-label': 'Appearance preview page', onchange: queuePreview },
    ...(cfg.pages || []).map((p, index) => p.enabled !== false ? h('option', { value: index }, p.title) : null));
  const toggle = h('button', { type: 'button', class: 'btn', onclick: () => {
    preview.hidden = !preview.hidden;
    toggle.textContent = preview.hidden ? t('s.appearance.showPreview') : t('s.appearance.hidePreview');
    if (!appearancePreviewFrame && !preview.hidden) {
      appearancePreviewFrame = h('iframe', { src: '/desk/?preview=1', title: 'Live appearance preview' });
      preview.append(appearancePreviewFrame);
      const frame = appearancePreviewFrame;
      appearancePreviewObserver = new ResizeObserver(() => { frame.style.transform = 'scale(' + preview.clientWidth / 780 + ')'; });
      appearancePreviewObserver.observe(preview);
    }
    queuePreview();
  } }, t('s.appearance.showPreview'));
  root.replaceChildren(h('h3', {}, t('s.appearance.title')), h('p', { class: 'hint' }, 'Global defaults → page overrides → widget overrides. Preview your unsaved changes, then Save to apply them to the phone.'),
    editor, h('div', { class: 'row', style: { gap: '10px', marginBottom: '12px' } }, selector, toggle), preview);
}

const t = (k, v) => (window.PhoneBoxI18n ? window.PhoneBoxI18n.t(k, v) : k);

function applyLanguageUi(langPref) {
  const I18n = window.PhoneBoxI18n;
  if (!I18n) return;
  I18n.setLang(langPref || 'auto');
  I18n.populateSelect($('langSel'), true);
  I18n.populateSelect($('displayLangSel'), true);
  if ($('langSel')) $('langSel').value = I18n.getPref();
  if ($('displayLangSel')) $('displayLangSel').value = I18n.getPref();
  I18n.applyDom();
}

function bindLanguage() {
  const I18n = window.PhoneBoxI18n;
  if (!I18n) return;
  const pref = cfg.display?.language || 'auto';
  applyLanguageUi(pref);
  const onPick = (val) => {
    cfg.display ??= {};
    cfg.display.language = val || 'auto';
    applyLanguageUi(cfg.display.language);
    renderAppearanceSettings();
    renderPages(); // the pages editor and inspector hold localized strings too
    if (typeof queuePreview === 'function') queuePreview();
    changed();
  };
  if ($('langSel')) $('langSel').onchange = (e) => onPick(e.target.value);
  if ($('displayLangSel')) $('displayLangSel').onchange = (e) => onPick(e.target.value);
}

function bindForm() {
  renderAppearanceSettings();
  renderControlSettings();
  bindLanguage();
  document.querySelectorAll('[data-bind]').forEach((el) => {
    const p = el.dataset.bind, type = el.dataset.type;
    if (p === 'display.language') return;
    const v = getPath(cfg, p);
    if (el.type === 'checkbox') el.checked = !!v;
    else if (type === 'hour12') el.value = v === true || v === 'true' ? 'true' : v === 'auto' ? 'auto' : 'false';
    else el.value = v ?? '';
    el.oninput = el.onchange = () => {
      let val = el.type === 'checkbox' ? el.checked : el.value;
      if (type === 'num') val = parseFloat(val);
      if (type === 'int') val = parseInt(val || '0', 10);
      if (type === 'hour12') val = val === 'true' ? true : val === 'auto' ? 'auto' : false;
      setPath(cfg, p, val);
      $('nbv').textContent = Math.round(cfg.night.brightness * 100) + '%';
      if (p === 'charge.method') renderCharge();
      changed();
    };
  });
  bindCodexBar();
  $('nbv').textContent = Math.round(cfg.night.brightness * 100) + '%';
}

function bindCodexBar() {
  cfg.codexBar ??= { providers: ['claude', 'codex', 'antigravity'], rotate: true, pageSize: 2, rotateInterval: 8 };
  if (cfg.codexBar.rotate === undefined) cfg.codexBar.rotate = true;
  const provs = Array.isArray(cfg.codexBar.providers) ? cfg.codexBar.providers : ['claude', 'codex', 'antigravity'];
  ['claude', 'codex', 'antigravity'].forEach((id) => {
    const el = $('cb_' + id);
    if (!el) return;
    el.checked = provs.includes(id);
    el.onchange = () => {
      const cur = Array.isArray(cfg.codexBar.providers) ? cfg.codexBar.providers : [];
      const next = ['claude', 'codex', 'antigravity'].filter((x) => x === id ? el.checked : cur.includes(x));
      if (!next.length) { el.checked = true; toast('Keep at least one AI service', true); return; }
      cfg.codexBar.providers = next;
      changed();
    };
  });
}

async function searchCity() {
  const q = $('citySearch').value.trim();
  const box = $('cityResults');
  if (!q) return;
  box.hidden = false;
  box.replaceChildren(h('button', { disabled: true }, t('s.searching')));
  try {
    const lang = window.PhoneBoxI18n ? window.PhoneBoxI18n.getLang() : 'en';
    const target = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=${encodeURIComponent(lang)}&format=json`;
    const r = await apiFetch('/proxy?url=' + encodeURIComponent(target));
    if (!r.ok) throw new Error('City search is unavailable');
    const j = await r.json();
    const res = j.results || [];
    box.replaceChildren(...(res.length ? res.map((c) => h('button', { onclick: () => {
      cfg.weather = { city: c.name, lat: +c.latitude.toFixed(3), lon: +c.longitude.toFixed(3) };
      bindForm(); changed(); box.hidden = true; toast(`Location: ${c.name}`);
    } }, c.name, ' ', h('small', {}, [c.admin1, c.country].filter(Boolean).join(', ')))) : [h('button', { disabled: true }, t('s.noResults'))]));
  } catch (_) { box.replaceChildren(h('button', { disabled: true }, t('s.searchFailed'))); }
}

async function loadInfo() {
  try {
    const r = await apiFetch('/info');
    if (r.ok) {
      const i = await r.json();
      if (i.version) $('ver').textContent = 'v' + i.version;
      osName = i.os || 'windows';
      const rows = [['Version', i.version], ['Settings', i.configPath && h('code', {}, i.configPath)], ['Log', i.logPath && h('code', {}, i.logPath)]]
        .filter(([, v]) => v);
      $('info').replaceChildren(...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
      $('info').parentElement.hidden = !rows.length;
    }
  } catch (_) {}
  try {
    const hk = await (await apiFetch('/claude/hook')).json();
    $('hookState').textContent = hk.installed ? 'Installed in ' + hk.path : 'Not installed';
    $('hookBtn').dataset.i18n = hk.installed ? 's.claude.removeHook' : 's.claude.installHook';
    $('hookBtn').textContent = t($('hookBtn').dataset.i18n);
    $('hookBtn').dataset.installed = hk.installed ? '1' : '';
  } catch (_) {}
}

// ---------------------------------------------------------------- load / save
async function load() {
  try {
    if (!catalog.widgets.length) {
      const cr = await apiFetch('/catalog');
      if (!cr.ok) throw new Error('Could not load the widget catalog');
      catalog = await cr.json();
    }
    const res = await apiFetch('/settings');
    if (!res.ok) throw new Error('Could not load the desk settings');
    cfgVersion = res.headers.get('X-Config-Version');
    cfg = await res.json();
  } catch (e) { if (!signedOut) toast(e.message, true); return; }
  cfg.pages ??= []; cfg.shortcuts ??= []; cfg.rules ??= []; cfg.display ??= {}; cfg.night ??= {}; cfg.weather ??= {}; cfg.lan ??= { enabled: false, port: 8766 }; cfg.updates ??= { auto: true, repo: 'ersinkoc/phonebox' }; cfg.claude ??= { phoneApprovals: true, timeoutSec: 90, onlyWhenAway: false };
  cfg.codexBar ??= { providers: ['claude', 'codex', 'antigravity'], rotate: true, pageSize: 2, rotateInterval: 8 };
  for (const [k, v] of Object.entries({ language: 'auto', hour12: false, idleReturnSec: 90, switchCountdownSec: 3, touchGraceSec: 20, minDwellSec: 15, holdMaxMin: 30, keepAwake: true })) cfg.display[k] ??= v;
  cfg.charge ??= { enabled: false, min: 50, max: 80, method: 'ha' };
  saved = JSON.stringify(cfg);
  renderPages(); renderDeck(); renderRules(); renderCalendars(); renderCharge(); bindForm(); changed(); renderWebhooks(); loadInfo(); loadPhones();
}

async function save() {
  try { return await doSave(); } catch (e) { if (!signedOut) toast(e.message, true); return false; }
}
async function doSave() {
  const headers = { 'Content-Type': 'application/json' };
  if (cfgVersion) headers['X-Config-Version'] = cfgVersion;
  const r = await apiFetch('/settings', { method: 'PUT', headers, body: JSON.stringify(cfg) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { toast(j.error || t('s.couldNotSave'), true); return false; }
  await load();
  toast(t('s.savedToast'));
  return true;
}

$('save').onclick = save;
$('revert').onclick = () => { cfg = JSON.parse(saved); renderPages(); renderDeck(); renderRules(); renderCalendars(); renderPhones(); renderCharge(); bindForm(); changed(); };
// Sends the page selected in the editor to every connected panel (the hub tells them over the live stream).
$('openPhone').onclick = async () => {
  const p = cfg?.pages?.[selPage];
  // the panel only has the saved pages: a page that is new or hidden in unsaved edits is not there yet
  let onPanel = null;
  try { onPanel = (JSON.parse(saved || '{}').pages || []).find((s) => s.id === p?.id && s.enabled !== false); } catch (_) { }
  if (p?.id && p.enabled !== false && !onPanel) {
    toast(`Save first: ${p.title || 'this page'} is not on the panel yet`, true);
    return;
  }
  if (!p?.id || p.enabled === false) { toast('Pick a shown page first', true); return; }
  try {
    const r = await apiFetch('/goto/' + encodeURIComponent(p.id) + '?countdown=0', { method: 'POST' });
    toast(r.ok ? `Showing ${p.title || 'this page'} on the panel` : 'Could not switch the panel', !r.ok);
  } catch (e) { if (!signedOut) toast(e.message, true); }
};
$('cityBtn').onclick = searchCity;
$('hookBtn').onclick = async () => {
  const remove = !!$('hookBtn').dataset.installed;
  const r = await apiFetch('/claude/hook', { method: remove ? 'DELETE' : 'POST' });
  const j = await r.json().catch(() => ({}));
  r.ok ? toast(remove ? 'Hook removed' : 'Hook installed — new Claude Code sessions pick it up') : toast(j.error || 'Could not change the hook', true);
  loadInfo();
};
$('modalClose').onclick = closeModal;
$('modal').onclick = (e) => { if (e.target.id === 'modal') closeModal(); };
const whTry = (fn, ok) => async () => { try { await fn(); toast(ok); loadPushed(); } catch (e) { toast(e.message, true); } };
$('whNotify').onclick = whTry(() => postJson('/notify', { title: 'Tethernet', text: 'Hello from the desk panel editor 👋', level: 'ok' }), 'Sent — look at the panel');
$('whPush').onclick = whTry(() => postJson('/push/demo', { value: Math.round(Math.random() * 100), unit: '%', sub: 'sent ' + new Date().toLocaleTimeString() }), 'Pushed "demo"');
$('whRefresh').onclick = whTry(() => postJson('/refresh'), 'The panel refreshes');
$('whReload').onclick = whTry(() => postJson('/refresh?reload=1'), 'The panel reloads');
$('whClear').onclick = async () => { if (!confirm('Delete all pushed values?')) return; await apiFetch('/push', { method: 'DELETE' }); loadPushed(); };
setInterval(loadPushed, 4000);
$('citySearch').onkeydown = (e) => { if (e.key === 'Enter') searchCity(); };
$('applyJson').onclick = () => {
  try { cfg = JSON.parse($('json').value); $('jsonErr').textContent = ''; renderPages(); renderDeck(); renderRules(); renderCalendars(); renderPhones(); renderCharge(); bindForm(); changed(); toast(t('s.jsonLoaded')); }
  catch (e) { $('jsonErr').textContent = e.message; }
};
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (!$('save').disabled) save(); } });
window.addEventListener('beforeunload', (e) => { if (!$('save').disabled) { e.preventDefault(); e.returnValue = ''; } });

// ---------------------------------------------------------------- handlers (no inline attributes: the CSP forbids them)
$('homePageSel').addEventListener('change', (e) => { cfg.display.homePage = e.target.value || null; changed(); renderPageEditor(); });
$('chargeOnSel').addEventListener('change', (e) => { cfg.charge.onShortcut = e.target.value || null; changed(); });
$('chargeOffSel').addEventListener('change', (e) => { cfg.charge.offShortcut = e.target.value || null; changed(); });
$('chargeTestOff').addEventListener('click', () => chargeTest('off'));
$('chargeTestOn').addEventListener('click', () => chargeTest('on'));
$('signinReload').addEventListener('click', () => location.reload());
// follow the theme chosen in Tethernet (another tab changed it) without a reload
window.addEventListener('storage', (e) => {
  if (e.key !== 'tether.theme') return;
  try { const v = JSON.parse(e.newValue); if (v === 'light' || v === 'dark') document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme; } catch (_) {}
});

function route() {
  const id = (location.hash || '#pages').slice(1);
  document.querySelectorAll('section').forEach((s) => s.classList.toggle('on', s.id === id));
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#' + id));
  if (id === 'webhooks') loadPushed();
}
window.addEventListener('hashchange', route);
route();
applyLanguageUi(window.PhoneBoxI18n?.getPref() || 'auto');
load();
