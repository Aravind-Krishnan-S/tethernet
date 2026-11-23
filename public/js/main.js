import { h, icon, mark, clear, api, socketUrl, toast, store, busy } from './lib.js';
import { live } from './state.js';
import { screenOff, lockLaptop, signOut } from './actions.js';
import { startAppearance, stopAppearance, setTheme } from './appearance.js';
import { watchPlatform } from './platform.js';
import { toggleQuickActions, closeQuickActions } from './quick.js';
import { startAutoShare, stopAutoShare } from './geo.js';
import { connectQr, openConnectDialog } from './connectqr.js';
import * as liveView from './views/live.js';
import * as historyView from './views/history.js';
import * as appsView from './views/apps.js';
import * as terminalView from './views/terminal.js';
import * as devicesView from './views/devices.js';
import * as filesView from './views/files.js';
import * as hubView from './views/hub.js';
import * as moreView from './views/more.js';
import * as aiView from './views/ai.js';
import * as securityView from './views/security.js';
import * as setupView from './views/setup.js';
import * as friendsView from './views/friends.js';
import * as remoteView from './views/remote.js';
import * as settingsView from './views/settings.js';

// Every route there has ever been still opens. The app shows them as six places; the rest hang off More.
const VIEWS = {
  live: { title: 'Home', icon: 'house', mod: liveView },
  files: { title: 'Files', icon: 'folder', mod: filesView, fab: { icon: 'upload', label: 'Upload', run: (main) => [...main.querySelectorAll('button')].find((b) => /Upload/.test(b.textContent))?.click() } },
  hub: { title: 'Hub', icon: 'workflow', mod: hubView, fab: { icon: 'play', label: 'Run a job', run: (main) => { const box = main.querySelector('textarea'); box?.scrollIntoView({ block: 'center' }); box?.focus(); } } },
  ai: { title: 'AI', icon: 'bot', mod: aiView },
  terminal: { title: 'Terminal', icon: 'square-terminal', mod: terminalView, compact: true },
  remote: { title: 'Remote', icon: 'monitor', mod: remoteView, compact: true },
  apps: { title: 'Apps', icon: 'layout-grid', mod: appsView },
  history: { title: 'History', icon: 'chart-spline', mod: historyView },
  devices: { title: 'Devices', icon: 'map-pin', mod: devicesView },
  security: { title: 'Security', icon: 'shield-check', mod: securityView },
  friends: { title: 'Friends', icon: 'users', mod: friendsView },
  setup: { title: 'Setup guide', icon: 'circle-help', mod: setupView },
  settings: { title: 'Settings', icon: 'settings', mod: settingsView },
  more: { title: 'More', icon: 'ellipsis', mod: moreView },
};
// The six places. On a computer they are the navigation pane (More opens out into its pages); on a phone the bottom bar shows
// five of them and Hub lives under More.
const PLACES = ['live', 'files', 'remote', 'ai', 'hub', 'more'];
const UNDER_MORE = ['devices', 'apps', 'history', 'terminal', 'friends', 'security', 'setup'];
const TABS = ['live', 'files', 'remote', 'ai', 'more'];
const PHONE_MORE = ['hub', ...UNDER_MORE, 'settings'];
// Old links: #/home is Home, and anything unknown falls back to Home.
const ALIASES = { home: 'live', hub: 'hub' };

const root = document.getElementById('app');
let current = null; // { name, cleanup }
let mainEl, navLinks = [], hostEl, connDots = [], largeTitleEl, smallTitleEl, topbarEl, shellEl, fabEl, hostNameEls = [];

// ---------- auth ----------

async function boot() {
  let state;
  try { state = await api('/api/auth/state'); }
  catch (e) { return renderFatal(e.message); }
  if (state.authed) return startApp();
  renderAuth(state);
}

const MIN_PASSCODE = 10; // the hub enforces the same (server/auth.js)

/** The frame every sign-in screen shares: the mark, a heading, and the content. */
function authScreen({ title, lead, body, foot }) {
  clear(root, h('main', { class: 'auth' },
    h('div', { class: 'auth-card' },
      h('div', { class: 'auth-head' },
        h('div', { class: 'auth-mark' }, mark()),
        h('h1', null, title),
        lead && h('p', { class: 'lead' }, lead)),
      body,
      foot),
    h('p', { class: 'auth-trust' }, icon('shield-check', 'sm'), 'Only your own Tailscale devices can reach this page.')));
}

/** A passcode box with show/hide and a Caps Lock warning. */
function passField(id, label, autocomplete) {
  const input = h('input', { class: 'input', id, type: 'password', required: true, autocomplete, spellcheck: 'false', autocapitalize: 'off', 'aria-describedby': `${id}-caps` });
  const eye = h('button', { class: 'pass-eye', type: 'button', 'aria-label': 'Show passcode', 'aria-pressed': 'false' }, icon('eye'));
  eye.onclick = () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.setAttribute('aria-pressed', String(show));
    eye.setAttribute('aria-label', show ? 'Hide passcode' : 'Show passcode');
    clear(eye, icon(show ? 'eye-off' : 'eye'));
    input.focus();
  };
  const caps = h('p', { class: 'field-hint warn', id: `${id}-caps`, hidden: true }, icon('triangle-alert', 'sm'), 'Caps Lock is on');
  const onKey = (e) => { if (e.getModifierState) caps.hidden = !e.getModifierState('CapsLock'); };
  input.addEventListener('keydown', onKey); input.addEventListener('keyup', onKey);
  input.addEventListener('blur', () => { caps.hidden = true; });
  const el = h('div', { class: 'field' }, h('label', { for: id }, label), h('div', { class: 'pass-wrap' }, input, eye), caps);
  return { el, input };
}

/** New-passcode form (first setup and reset): live checks, so the rules are visible before submitting. */
function newPasscodeForm({ submitLabel, submitIcon, onSave, error }) {
  const a = passField('pc', 'New passcode', 'new-password');
  const b = passField('pc2', 'Type it again', 'new-password');
  const rule = (text) => h('li', null, icon('check', 'sm'), text);
  const long = rule(`At least ${MIN_PASSCODE} characters`), same = rule('Both match');
  const checks = h('ul', { class: 'pass-checks', 'aria-live': 'polite' }, long, same);
  const submit = h('button', { class: 'btn primary block', type: 'submit' }, icon(submitIcon), submitLabel);
  const update = () => {
    long.classList.toggle('ok', a.input.value.length >= MIN_PASSCODE);
    same.classList.toggle('ok', !!a.input.value && a.input.value === b.input.value);
  };
  a.input.addEventListener('input', update); b.input.addEventListener('input', update);
  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      error.hidden = true;
      if (a.input.value.length < MIN_PASSCODE) return showError(error, `Use at least ${MIN_PASSCODE} characters. A few random words work well.`, a.input);
      if (a.input.value !== b.input.value) return showError(error, 'The two passcodes don’t match.', b.input);
      const label = [...submit.childNodes];
      submit.disabled = true;
      clear(submit, icon('loader-circle', 'spin'), 'Saving…');
      try { await onSave(a.input.value); }
      catch (ex) { showError(error, ex.message, a.input); }
      finally { submit.disabled = false; clear(submit, ...label); }
    },
  }, a.el, b.el, checks, error, submit);
  return { form, focus: () => a.input.focus() };
}

function showError(el, message, input) {
  el.hidden = false;
  clear(el, icon('circle-alert', 'sm'), message);
  if (input) { input.select(); input.focus(); }
}

const errorLine = () => h('p', { class: 'error-text', role: 'alert', hidden: true });

function renderFatal(message) {
  authScreen({
    title: 'Can’t reach this hub',
    lead: 'The hub didn’t answer. Check that Tethernet is running on the computer and that this device is connected to Tailscale.',
    body: h('div', { class: 'auth-stack' },
      h('div', { class: 'notice' }, icon('circle-alert'), h('div', { class: 'grow' }, h('span', null, message))),
      h('button', { class: 'btn primary block', onclick: () => location.reload() }, icon('refresh-cw'), 'Try again')),
  });
}

function renderAuth(state) {
  const setup = !state.hasPasscode;
  if (setup && !state.canSetup) {
    return authScreen({
      title: 'Finish setup on the computer',
      lead: 'For safety, the passcode can only be created on the computer running Tethernet.',
      body: h('div', { class: 'auth-stack' },
        h('ol', { class: 'auth-steps' },
          h('li', null, 'On that computer, open ', h('a', { href: 'http://localhost:7777' }, 'localhost:7777'), ' (or the Tethernet app).'),
          h('li', null, 'Create a passcode.'),
          h('li', null, 'Come back here and sign in with it.')),
        h('button', { class: 'btn primary block', onclick: () => location.reload() }, icon('refresh-cw'), 'I’ve done it')),
    });
  }

  const error = errorLine();
  if (setup) {
    const { form, focus } = newPasscodeForm({
      submitLabel: 'Create passcode', submitIcon: 'key-round', error,
      onSave: async (passcode) => { await api('/api/auth/setup', { passcode }); startApp(); },
    });
    authScreen({
      title: 'Create a passcode',
      lead: 'Each of your phones and computers asks for it once before it can see or control this one. A few random words make a strong one.',
      body: form,
      // On the computer itself, offer the phone address straight away (the server only answers this locally).
      foot: h('details', { class: 'auth-phone' }, h('summary', null, icon('smartphone', 'sm'), 'Use Tethernet on your phone'), connectQr()),
    });
    return focus();
  }

  const pass = passField('pc', 'Passcode', 'current-password');
  const submit = h('button', { class: 'btn primary block', type: 'submit' }, icon('lock-keyhole'), 'Unlock');
  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      error.hidden = true;
      if (!pass.input.value) return showError(error, 'Enter your passcode.', pass.input);
      submit.disabled = true;
      clear(submit, icon('loader-circle', 'spin'), 'Unlocking…');
      try { await api('/api/auth/login', { passcode: pass.input.value }); startApp(); }
      catch (ex) {
        showError(error, ex.message, pass.input);
        form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
        submit.disabled = false;
        clear(submit, icon('lock-keyhole'), 'Unlock');
      }
    },
  }, pass.el, error, submit);

  const elsewhere = h('div', { class: 'notice', hidden: true }, icon('laptop'),
    h('span', null, 'For safety, the passcode can only be reset on the computer running Tethernet. There, open ',
      h('a', { href: 'http://localhost:7777' }, 'localhost:7777'), ', choose Forgot passcode, and confirm with Windows Hello.'));
  const foot = h('div', { class: 'auth-foot' },
    h('button', { class: 'link-btn', type: 'button', onclick: () => (state.canReset ? renderReset(state) : (elsewhere.hidden = false)) }, 'Forgot passcode?'),
    elsewhere,
    state.canSetup && h('details', { class: 'auth-phone' }, h('summary', null, icon('smartphone', 'sm'), 'Use Tethernet on your phone'), connectQr()));

  authScreen({ title: 'Welcome back', lead: 'Enter your passcode to open Tethernet.', body: form, foot });
  pass.input.focus();
}

function renderReset(state) {
  const error = errorLine();
  const back = h('div', { class: 'auth-foot' }, h('button', { class: 'link-btn', type: 'button', onclick: () => renderAuth(state) }, icon('arrow-left', 'sm'), 'Back to sign in'));
  const verifyBtn = h('button', { class: 'btn primary block', type: 'button' }, icon('key-round'), 'Verify with Windows Hello');
  const waiting = h('p', { class: 'field-hint', hidden: true }, 'Look for the Windows Security prompt on this screen.');
  verifyBtn.onclick = async () => {
    error.hidden = true;
    verifyBtn.disabled = true;
    waiting.hidden = false;
    clear(verifyBtn, icon('loader-circle', 'spin'), 'Waiting for Windows…');
    try {
      const { token } = await api('/api/auth/reset/verify', {});
      stepTwo(token);
    } catch (e) {
      showError(error, e.message);
      verifyBtn.disabled = false;
      waiting.hidden = true;
      clear(verifyBtn, icon('key-round'), 'Try again');
    }
  };

  function stepTwo(token) {
    const err2 = errorLine();
    const { form, focus } = newPasscodeForm({
      submitLabel: 'Save new passcode', submitIcon: 'check', error: err2,
      onSave: async (passcode) => {
        try { await api('/api/auth/reset/finish', { token, passcode }); }
        catch (ex) { if (ex.status === 401) setTimeout(() => renderReset(state), 1500); throw ex; }
        toast('Passcode changed');
        startApp();
      },
    });
    authScreen({ title: 'Choose a new passcode', lead: 'Windows confirmed it’s you. Every other device is signed out and will ask for the new passcode.', body: form, foot: back });
    focus();
  }

  authScreen({
    title: 'Reset your passcode',
    lead: 'Confirm it’s you with Windows Hello: the PIN, fingerprint or face you use to unlock this computer.',
    body: h('div', { class: 'auth-stack' }, verifyBtn, waiting, error),
    foot: back,
  });
}

window.addEventListener('tether:signedout', () => {
  // Several requests can fail at once; act on the first.
  if (signingOut) return;
  signingOut = true;
  stopApp();
  boot();
});


// ---------- shell ----------

function themeLabel() {
  const t = store.get('theme', 'auto');
  return { auto: ['sun-moon', 'Theme: match device'], light: ['sun', 'Theme: light'], dark: ['moon', 'Theme: dark'] }[t] || ['sun-moon', 'Theme: match device'];
}

function cycleTheme() {
  const order = ['auto', 'light', 'dark'];
  setTheme(order[(order.indexOf(store.get('theme', 'auto')) + 1) % 3]);
  renderThemeButtons();
}

let themeBtns = [];
function renderThemeButtons() {
  const [ic, label] = themeLabel();
  for (const b of themeBtns) { clear(b, icon(ic), h('span', { class: 'sr-only' }, label)); b.title = label; b.setAttribute('aria-label', label); }
}

// "Ask me each time" only works if you notice the asking, so any page tells you (the Friends page shows the buttons).
let friendWatch = null;
const seenRequests = new Set();
function watchFriendRequests() {
  clearInterval(friendWatch);
  friendWatch = setInterval(async () => {
    if (document.hidden || current?.name === 'friends') return;
    let list = [];
    try { list = (await api('/api/friends')).requests; } catch { return; }
    for (const r of list) {
      if (seenRequests.has(r.id)) continue;
      seenRequests.add(r.id);
      toast(`${r.name} wants to see your ${r.what}. Open Friends to answer.`, { ms: 8000 });
    }
  }, 10_000);
}

const PANE_KEY = 'pane';
const paneIsCompact = () => store.get(PANE_KEY, innerWidth >= 1100 ? 'open' : 'compact') === 'compact';

function startApp() {
  themeBtns = [];
  connDots = [];
  startAppearance();
  const label = (name) => (name === 'live' ? 'Home' : VIEWS[name].title);
  const item = (name, cls = 'nav-item') => ({ name, el: h('a', { class: cls, href: `#/${name}`, title: label(name) }, icon(VIEWS[name].icon), h('span', { class: 'nav-label' }, label(name))) });

  // ---- navigation pane (computers) ----
  const places = PLACES.map((n) => item(n));
  const subs = UNDER_MORE.map((n) => item(n, 'nav-item nav-sub-item'));
  const settingsItem = item('settings');
  const moreIdx = PLACES.indexOf('more');
  const moreOpen = h('button', { class: 'nav-chev', type: 'button', 'aria-label': 'Show more pages', 'aria-expanded': 'false', 'aria-controls': 'nav-more-list' }, icon('chevron-down', 'sm'));
  const subList = h('div', { class: 'nav-sub', id: 'nav-more-list' }, subs.map((l) => l.el));
  const moreGroup = h('div', { class: 'nav-group' }, h('div', { class: 'nav-row' }, places[moreIdx].el, moreOpen), subList);
  moreOpen.onclick = () => {
    const open = moreGroup.dataset.open !== 'true';
    moreGroup.dataset.open = String(open);
    moreOpen.setAttribute('aria-expanded', String(open));
    moreOpen.setAttribute('aria-label', open ? 'Hide more pages' : 'Show more pages');
  };
  const paneToggle = h('button', { class: 'pane-toggle btn ghost icon-only', type: 'button', 'aria-label': 'Collapse navigation', 'aria-expanded': 'true', title: 'Collapse navigation' }, icon('menu'));
  const setPane = (compact) => {
    store.set(PANE_KEY, compact ? 'compact' : 'open');
    shellEl.dataset.pane = compact ? 'compact' : 'open';
    paneToggle.setAttribute('aria-expanded', String(!compact));
    paneToggle.setAttribute('aria-label', compact ? 'Expand navigation' : 'Collapse navigation');
    paneToggle.title = paneToggle.getAttribute('aria-label');
  };
  paneToggle.onclick = () => setPane(shellEl.dataset.pane !== 'compact');

  const sidebar = h('aside', { class: 'sidebar', 'aria-label': 'Navigation' },
    h('div', { class: 'pane-top' }, paneToggle, h('div', { class: 'brand' }, mark(), h('span', { class: 'brand-name' }, 'Tethernet'))),
    h('nav', { class: 'nav', 'aria-label': 'Sections' },
      places.slice(0, moreIdx).map((l) => l.el), moreGroup, places.slice(moreIdx + 1).map((l) => l.el)),
    h('div', { class: 'sidebar-foot' }, settingsItem.el));

  // ---- bottom navigation bar (phones) ----
  const tabLinks = TABS.map((name) => ({ name, el: h('a', { class: 'tab', href: `#/${name}` }, h('span', { class: 'tab-pill' }, icon(VIEWS[name].icon)), h('span', { class: 'tab-label' }, label(name))) }));
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Sections' }, tabLinks.map((l) => l.el));

  navLinks = [
    ...places.map((l) => ({ ...l, match: (v) => v === l.name })),
    ...subs.map((l) => ({ ...l, match: (v) => v === l.name })),
    { ...settingsItem, match: (v) => v === 'settings' },
    ...tabLinks.map((l) => ({ ...l, match: (v) => v === l.name || (l.name === 'more' && PHONE_MORE.includes(v)) })),
  ];

  // ---- top bar: the command bar on a computer, the top app bar on a phone ----
  hostEl = h('div', { class: 'host' }, icon('laptop'), h('strong', null, '…'), h('span', null, '…'));
  const dot = h('span', { class: 'dot', title: 'Connecting…' });
  connDots.push(dot);

  const quickBtn = h('button', { class: 'btn quick-btn', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, icon('zap'), h('span', { class: 'cb-label' }, 'Quick actions'));
  quickBtn.onclick = () => toggleQuickActions(quickBtn);
  const lockBtn = h('button', { class: 'btn ghost cb-btn cb-wide' }, icon('lock'), h('span', { class: 'cb-label' }, 'Lock'));
  lockBtn.onclick = busy(lockBtn, lockLaptop);
  const offBtn = h('button', { class: 'btn ghost cb-btn cb-wide' }, icon('monitor-off'), h('span', { class: 'cb-label' }, 'Screen off'));
  offBtn.onclick = busy(offBtn, screenOff);
  const deskBtn = h('a', { class: 'btn ghost cb-btn cb-wide', href: '/desk/', title: 'Desk panel: full-screen widgets and touch controls' }, icon('layout-dashboard'), h('span', { class: 'cb-label' }, 'Desk panel'));
  const themeBtn = h('button', { class: 'btn ghost icon-only cb-wide', type: 'button', onclick: cycleTheme });
  themeBtns.push(themeBtn);
  const gear = h('a', { class: 'btn ghost icon-only cb-narrow', href: '#/settings', 'aria-label': 'Settings', title: 'Settings' }, icon('settings'));

  smallTitleEl = h('span', { class: 'tb-title' }, 'Home');
  largeTitleEl = h('h2', { class: 'tb-large-title' }, 'Home');
  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'tb-row' },
      h('div', { class: 'tb-lead' },
        h('div', { class: 'tb-brand' }, h('span', { class: 'tb-mark' }, mark()), dot, h('span', { class: 'tb-host' }, '…')),
        smallTitleEl),
      hostEl,
      h('div', { class: 'tb-acts' }, deskBtn, lockBtn, offBtn, themeBtn, quickBtn, gear)),
    h('div', { class: 'tb-large' }, largeTitleEl));
  topbarEl = topbar;

  fabEl = h('button', { class: 'fab', type: 'button', hidden: true });
  mainEl = h('main', { class: 'main', id: 'main' });
  shellEl = h('div', { class: 'shell', 'data-pane': paneIsCompact() ? 'compact' : 'open' }, sidebar, h('div', { class: 'content' }, topbar, mainEl), tabbar, fabEl);
  clear(root, shellEl);
  setPane(paneIsCompact());
  renderThemeButtons();

  // The large title collapses as the page scrolls (the phone's top app bar); how far is a number the stylesheet reads.
  const onScroll = () => { if (document.documentElement.dataset.bar !== 'small') topbarEl.style.setProperty('--collapse', String(Math.min(1, Math.max(0, scrollY / 64)))); };
  window.addEventListener('scroll', onScroll, { passive: true });
  appOffs.push(() => window.removeEventListener('scroll', onScroll));
  appOffs.push(watchPlatform());
  appOffs.push(() => closeQuickActions());

  signingOut = false;
  live.start();
  startAutoShare();
  watchFriendRequests();
  appOffs.push(live.on('status', updateConnection), live.on('system', updateHost));
  route();
}

let appOffs = [];
let signingOut = false;
function stopApp() {
  clearInterval(friendWatch);
  stopAppearance();
  live.stop();
  stopAutoShare();
  current?.cleanup?.();
  current = null;
  mainEl = null;
  appOffs.forEach((off) => off());
  appOffs = [];
}

function updateConnection(ok) {
  for (const d of connDots) {
    d.className = `dot ${ok ? 'on' : 'warn'}`;
    d.title = ok ? 'Connected to the laptop' : 'Reconnecting…';
  }
  const span = hostEl?.querySelector('span');
  if (span) clear(span, h('span', { class: `dot ${ok ? 'on' : 'warn'}` }), ok ? 'Connected' : 'Reconnecting…');
}

function updateHost(sys) {
  const strong = hostEl?.querySelector('strong');
  if (strong) strong.textContent = sys.hostname;
  const top = document.querySelector('.tb-host');
  if (top) top.textContent = sys.hostname;
}

// ---------- router ----------

function route() {
  if (!mainEl) return;
  const raw = (location.hash.match(/^#\/(\w+)/) || [])[1];
  const name = ALIASES[raw] || raw;
  const view = VIEWS[name] ? name : 'live';
  if (!VIEWS[name]) history.replaceState(null, '', '#/live');
  if (current?.name === view) return;
  current?.cleanup?.();
  const pageName = view === 'live' ? 'Home' : VIEWS[view].title;
  for (const l of navLinks) {
    if (l.match(view)) l.el.setAttribute('aria-current', 'page');
    else l.el.removeAttribute('aria-current');
  }
  // More opens out on a computer when you are on one of its pages.
  const group = document.querySelector('.nav-group');
  if (group && (view === 'more' || UNDER_MORE.includes(view))) {
    group.dataset.open = 'true';
    group.querySelector('.nav-chev')?.setAttribute('aria-expanded', 'true');
  }
  document.title = `${pageName} · Tethernet`;
  document.documentElement.dataset.view = view;
  document.documentElement.dataset.bar = VIEWS[view].compact ? 'small' : 'large';
  smallTitleEl.textContent = pageName;
  largeTitleEl.textContent = pageName;
  topbarEl.style.setProperty('--collapse', VIEWS[view].compact ? '1' : '0');
  // The phone's floating action button: the main thing to do on this page (Home: Quick actions).
  const fab = view === 'live' ? { icon: 'zap', label: 'Quick actions', run: () => toggleQuickActions(fabEl) } : VIEWS[view].fab;
  fabEl.hidden = !fab;
  if (fab) {
    clear(fabEl, icon(fab.icon), h('span', { class: 'fab-label' }, fab.label));
    fabEl.setAttribute('aria-label', fab.label);
    fabEl.onclick = () => fab.run(mainEl);
  }
  mainEl.replaceChildren();
  mainEl.scrollTop = 0;
  window.scrollTo(0, 0);
  const cleanup = VIEWS[view].mod.mount(mainEl);
  current = { name: view, cleanup };
}

window.addEventListener('hashchange', route);
boot();
