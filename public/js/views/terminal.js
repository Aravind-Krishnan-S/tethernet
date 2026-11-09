import { h, icon, clear, api, toast, socketUrl, store } from '../lib.js';
import { css } from '../charts.js';

let xtermLoaded = null;
function loadXterm() {
  if (!xtermLoaded) {
    document.head.append(h('link', { rel: 'stylesheet', href: '/vendor/xterm.css' }));
    xtermLoaded = Promise.all([import('/vendor/xterm.mjs?v=6.0.0'), import('/vendor/xterm-fit.mjs?v=0.11.0')]);
  }
  return xtermLoaded;
}

const phone = () => matchMedia('(max-width: 860px)').matches;

function termTheme() {
  return {
    background: css('--term-bg'), foreground: css('--ink'), cursor: css('--ink'), cursorAccent: css('--term-bg'),
    selectionBackground: css('--select'),
  };
}

export function mount(main) {
  let term, fit, ws = null, sessions = [], activeId = store.get('termActive', null), alive = true, ctrlArmed = false;
  let fontSize = store.get('termFont', phone() ? 12 : 13);

  const tabs = h('div', { class: 'term-tabs', role: 'tablist', 'aria-label': 'Terminal sessions' });
  const newMenu = h('div', { class: 'menu-pop', role: 'menu', hidden: true },
    h('button', { onclick: () => newSession('powershell') }, icon('square-terminal'), 'PowerShell'),
    h('button', { onclick: () => newSession('cmd') }, icon('square-terminal'), 'Command Prompt'));
  const newBtn = h('button', { class: 'btn sm', 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); newMenu.hidden = !newMenu.hidden; } }, icon('plus', 'sm'), 'New');
  const onDocClick = (e) => { if (!newMenu.contains(e.target)) newMenu.hidden = true; };
  document.addEventListener('click', onDocClick);

  const smaller = h('button', { class: 'btn sm ghost icon-only', 'aria-label': 'Smaller text', title: 'Smaller text', onclick: () => setFont(fontSize - 1) }, icon('a-arrow-down'));
  const bigger = h('button', { class: 'btn sm ghost icon-only', 'aria-label': 'Larger text', title: 'Larger text', onclick: () => setFont(fontSize + 1) }, icon('a-arrow-up'));

  const box = h('div', { class: 'term-box' });
  const ctrlBtn = h('button', { 'aria-pressed': 'false', 'aria-label': 'Control key: applies to the next key you type' }, 'Ctrl');
  const send = (s) => () => { if (ws?.readyState === 1) ws.send('i' + s); term?.focus(); };
  const keybar = h('div', { class: 'keybar', role: 'toolbar', 'aria-label': 'Extra keys' },
    h('button', { onclick: send('\x1b') }, 'Esc'),
    h('button', { onclick: send('\t') }, 'Tab'),
    ctrlBtn,
    h('button', { onclick: send('\x03'), 'aria-label': 'Control C: stop the running command' }, '^C'),
    h('button', { onclick: send('\x1b[A'), 'aria-label': 'Up' }, icon('arrow-up', 'sm')),
    h('button', { onclick: send('\x1b[B'), 'aria-label': 'Down' }, icon('arrow-down', 'sm')),
    h('button', { onclick: send('\x1b[D'), 'aria-label': 'Left' }, icon('arrow-left', 'sm')),
    h('button', { onclick: send('\x1b[C'), 'aria-label': 'Right' }, icon('arrow-right', 'sm')),
    h('button', { onclick: send('|') }, '|'),
    h('button', { onclick: send('-') }, '-'),
    h('button', { onclick: send('/') }, '/'),
    h('button', { onclick: send('\\') }, '\\'),
    h('button', { onclick: send('~') }, '~'),
    h('button', { onclick: paste, 'aria-label': 'Paste' }, icon('clipboard-paste', 'sm')),
  );
  ctrlBtn.onclick = () => { ctrlArmed = !ctrlArmed; ctrlBtn.setAttribute('aria-pressed', String(ctrlArmed)); term?.focus(); };

  const view = h('div', { class: 'view term-view' },
    h('div', { class: 'term-bar' }, tabs, smaller, bigger, h('div', { class: 'menu' }, newBtn, newMenu)),
    box, keybar);
  main.append(view);

  async function paste() {
    try { const t = await navigator.clipboard.readText(); if (t && ws?.readyState === 1) ws.send('i' + t); term?.focus(); }
    catch { toast('This browser won’t share the clipboard. Long-press inside the terminal to paste.', { error: true }); }
  }

  function setFont(n) {
    fontSize = Math.max(9, Math.min(22, n));
    store.set('termFont', fontSize);
    if (term) { term.options.fontSize = fontSize; fitNow(); }
  }

  function fitNow() {
    if (!fit || !term) return;
    try { fit.fit(); } catch {}
    if (ws?.readyState === 1) ws.send(`r${term.cols},${term.rows}`);
  }

  function renderTabs() {
    clear(tabs, sessions.map((s) => h('div', {
      class: 'term-tab', role: 'tab', tabindex: 0, 'aria-selected': String(s.id === activeId),
      onclick: () => attach(s.id),
      onkeydown: (e) => { if (e.key === 'Enter') attach(s.id); },
    }, icon('square-terminal', 'sm'), s.name,
      h('button', { class: 'x', 'aria-label': `End ${s.name}`, title: 'End session', onclick: (e) => { e.stopPropagation(); endSession(s.id); } }, icon('x', 'sm')))));
  }

  async function refreshSessions() {
    sessions = (await api('/api/terminals')).terminals;
    renderTabs();
  }

  async function newSession(shell = 'powershell') {
    newMenu.hidden = true;
    try {
      const s = await api('/api/terminals', { shell, cols: term?.cols || 80, rows: term?.rows || 24 });
      await refreshSessions();
      attach(s.id);
    } catch (e) { toast(e.message, { error: true }); }
  }

  async function endSession(id) {
    // Detach first so the socket's own "exited" handling doesn't race this one.
    if (id === activeId) { const s = ws; ws = null; s?.close(); }
    await api('/api/terminals/kill', { id }).catch(() => {});
    await refreshSessions();
    if (id === activeId) {
      if (sessions[0]) attach(sessions[0].id);
      else { activeId = null; ws?.close(); term?.reset(); showEnded(); }
    }
  }

  function showEnded() {
    term?.reset();
    term?.write('\x1b[2mNo terminal is running. Choose New to start one.\x1b[0m\r\n');
  }

  let retries = 0;
  function attach(id, { reconnect = false } = {}) {
    activeId = id;
    store.set('termActive', id);
    if (!reconnect) retries = 0;
    renderTabs();
    ws?.close();
    term.reset();
    const sock = new WebSocket(socketUrl(`/ws/term?id=${encodeURIComponent(id)}`));
    ws = sock;
    sock.onopen = () => { retries = 0; fitNow(); term.focus(); };
    sock.onmessage = (e) => term.write(e.data);
    sock.onclose = async (e) => {
      if (ws !== sock || !alive) return;
      if (e.code === 4404 || e.reason === 'exited') {
        // The shell ended: show the next one, or say there is none.
        await refreshSessions().catch(() => {});
        const next = sessions.find((s) => s.id !== id);
        if (next) attach(next.id);
        else { activeId = null; renderTabs(); showEnded(); }
        return;
      }
      // Network blip (phone went to sleep, Wi-Fi switch): reattach; the laptop kept the shell running.
      const wait = Math.min(15_000, 1000 * 2 ** retries++);
      setTimeout(() => { if (alive && activeId === id && ws === sock) attach(id, { reconnect: true }); }, wait);
    };
  }

  // Phone keyboards: keep the terminal and key bar above the on-screen keyboard.
  const vv = window.visualViewport;
  const onVV = () => {
    if (!phone() || !vv) return;
    const open = vv.height < window.innerHeight * 0.8;
    document.body.classList.toggle('kb-open', open);
    document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
    if (open) window.scrollTo(0, 0);
    requestAnimationFrame(fitNow);
  };
  vv?.addEventListener('resize', onVV);

  const onTheme = () => { if (term) term.options.theme = termTheme(); };
  window.addEventListener('tether:theme', onTheme);
  const ro = new ResizeObserver(() => requestAnimationFrame(fitNow));

  (async () => {
    let mods;
    try { mods = await loadXterm(); }
    catch { xtermLoaded = null; clear(box, h('div', { class: 'empty' }, icon('circle-alert', 'lg'), h('strong', null, 'The terminal couldn’t load'), h('p', null, 'Reload the page to try again.'))); return; }
    const [{ Terminal }, { FitAddon }] = mods;
    if (!alive) return;
    term = new Terminal({
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono'),
      fontSize, lineHeight: 1.2, cursorBlink: true, scrollback: 5000, theme: termTheme(), allowProposedApi: false,
    });
    fit = new FitAddon();
    term.loadAddon(fit);
    term.open(box);
    term.onData((d) => {
      if (ctrlArmed && d.length === 1) {
        const c = d.toUpperCase().charCodeAt(0);
        if (c >= 64 && c <= 95) d = String.fromCharCode(c - 64);
        ctrlArmed = false; ctrlBtn.setAttribute('aria-pressed', 'false');
      }
      if (ws?.readyState === 1) ws.send('i' + d);
    });
    ro.observe(box);
    fitNow();
    try {
      await refreshSessions();
      const target = sessions.find((s) => s.id === activeId) || sessions[0];
      if (target) attach(target.id);
      else await newSession('powershell');
    } catch (e) { toast(e.message, { error: true }); }
  })();

  return () => {
    alive = false;
    ws?.close();
    ro.disconnect();
    term?.dispose();
    vv?.removeEventListener('resize', onVV);
    window.removeEventListener('tether:theme', onTheme);
    document.removeEventListener('click', onDocClick);
    document.body.classList.remove('kb-open');
  };
}
