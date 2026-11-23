import { h, icon, mark, clear, api, socketUrl, toast, store, busy } from './lib.js';
import { live } from './state.js';
import { startAutoShare, stopAutoShare } from './geo.js';
import { connectQr, openConnectDialog } from './connectqr.js';
import { PLACES, SETTINGS, ALL_PLACES, ALIASES, HUB_SUBS, tabHash, parseHash, placeOf } from './places.js';
import { fleet } from './fleet.js';
import { applyTheme } from './theme.js';
import { mountInspector, closeInspector, isOpen as inspectorOpen } from './inspector.js';
import { inspectDevice } from './inspectors.js';
import { createPalette } from './palette.js';
import { createStatusBar } from './statusbar.js';
import * as overviewView from './views/overview.js';
import * as liveView from './views/live.js';
import * as processesView from './views/processes.js';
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

// Every view keeps its old route (#/live, #/hub, #/devices ...); places.js says which place on the rail it belongs to.
const VIEWS = {
  overview: { title: 'Overview', icon: 'radar', mod: overviewView },
  live: { title: 'Live', icon: 'activity', mod: liveView },
  processes: { title: 'Processes', icon: 'list', mod: processesView },
  files: { title: 'Files', icon: 'folder', mod: filesView },
  hub: { title: 'Work', icon: 'workflow', mod: hubView },
  ai: { title: 'AI', icon: 'bot', mod: aiView },
  terminal: { title: 'Terminal', icon: 'square-terminal', mod: terminalView },
  remote: { title: 'Remote', icon: 'monitor', mod: remoteView },
  apps: { title: 'Apps', icon: 'layout-grid', mod: appsView },
  history: { title: 'History', icon: 'chart-spline', mod: historyView },
  devices: { title: 'Devices', icon: 'map-pin', mod: devicesView },
  security: { title: 'Security', icon: 'shield-check', mod: securityView },
  friends: { title: 'Friends', icon: 'users', mod: friendsView },
  setup: { title: 'Setup guide', icon: 'circle-help', mod: setupView },
  settings: { title: 'Settings', icon: 'settings', mod: settingsView },
  more: { title: 'More', icon: 'ellipsis', mod: moreView },
};
// The phone's bottom bar has room for five; everything else is in More (and in the command bar).
const PHONE_TABS = ['overview', 'machines', 'work', 'files', 'more'];

const root = document.getElementById('app');
let current = null; // { key, cleanup }
let mainEl, shellEl, hostEl, connDots = [];
let railLinks = new Map(), tabLinks = new Map(), subnavEl, crumbEl, shellParts = null;
let statusBar = null, palette = null;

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

const THEMES = ['auto', 'light', 'dark'];
function themeLabel() {
  const t = store.get('theme', 'auto');
  return { auto: ['sun-moon', 'Theme: match device'], light: ['sun', 'Theme: light'], dark: ['moon', 'Theme: dark'] }[t];
}

function setTheme(t) {
  if (t === 'next') t = THEMES[(THEMES.indexOf(store.get('theme', 'auto')) + 1) % 3];
  applyTheme(t);
  renderThemeButtons();
  toast(`Theme: ${{ auto: 'match this device', light: 'light', dark: 'dark' }[t]}`);
}
const cycleTheme = () => setTheme('next');

let themeBtns = [];
function renderThemeButtons() {
  const [ic, label] = themeLabel();
  for (const b of themeBtns) clear(b, icon(ic), b.classList.contains('icon-only') ? h('span', { class: 'sr-only' }, label) : label);
}

async function screenOff() {
  await api('/api/screen-off', {});
  toast(`${live.system?.hostname || 'Laptop'}'s screen is off. Move its mouse to wake it.`);
}

async function lockLaptop() {
  await api('/api/lock', {});
  toast(`${live.system?.hostname || 'Laptop'} is locked`);
}

async function signOut() {
  await api('/api/auth/logout', {});
  window.dispatchEvent(new Event('tether:signedout'));
}

// "Ask me each time" only works if you notice the asking, so any page tells you (the Friends tab shows the buttons).
const seenRequests = new Set();
function watchFriendRequests() {
  for (const r of fleet.friends?.requests || []) {
    if (seenRequests.has(r.id)) continue;
    seenRequests.add(r.id);
    if (current?.view === 'friends' || document.hidden) continue;
    toast(`${r.name} wants to see your ${r.what}. Open Activity › Friends to answer.`, { ms: 8000 });
  }
  const badge = railLinks.get('activity')?.badge;
  if (badge) { badge.hidden = !fleet.requests; badge.textContent = fleet.requests ? String(fleet.requests) : ''; }
  const fb = tabLinks.get('friends');
  if (fb) fb.dataset.count = fleet.requests ? String(fleet.requests) : '';
}

const go = (hash) => {
  if (location.hash === hash) { current?.cleanup?.(); current = null; route(); } else location.hash = hash;
};

function startApp() {
  themeBtns = [];
  connDots = [];
  railLinks = new Map();
  tabLinks = new Map();
  fleet.start();

  // ---- left rail: seven places, Settings at the bottom ----
  const railItem = (p) => {
    const badge = h('span', { class: 'rail-badge', hidden: true });
    const el = h('a', { class: 'rail-item', href: tabHash(p.tabs[0]), 'data-tip': p.title, 'aria-label': p.title }, icon(p.icon), badge);
    railLinks.set(p.id, { el, badge, place: p });
    return el;
  };
  const rail = h('nav', { class: 'rail', 'aria-label': 'Places' },
    h('a', { class: 'rail-brand', href: '#/overview', 'aria-label': 'Tethernet overview', 'data-tip': 'Tethernet' }, mark()),
    h('div', { class: 'rail-list' }, PLACES.map(railItem)),
    h('div', { class: 'rail-foot' }, railItem(SETTINGS)));

  // ---- command bar ----
  palette = createPalette({
    go,
    openDevice: (id) => inspectDevice(id),
    error: (e) => toast(e.message || String(e), { error: true }),
    actions: {
      lock: () => lockLaptop(), screenOff: () => screenOff(), signOut: () => signOut(), setTheme, openPhone: openConnectDialog,
      deskPanel: () => { location.href = '/desk/'; }, refresh: () => fleet.refresh().then(() => toast('Devices refreshed')),
    },
  });
  const searchBtn = h('button', { class: 'cmd-btn', type: 'button', 'aria-label': 'Search and commands', 'aria-keyshortcuts': 'Control+K', title: 'Search and commands (Ctrl+K)', onclick: () => palette.open() },
    icon('search', 'sm'), h('span', { class: 'cmd-txt' }, 'Search destinations, devices and actions'), h('span', { class: 'cmd-keys', 'aria-hidden': 'true' }, h('kbd', null, 'Ctrl'), h('kbd', null, 'K')));

  // ---- top bar ----
  const dot = h('span', { class: 'dot', title: 'Connecting…' });
  connDots.push(dot);
  hostEl = h('span', { class: 'host-chip', title: 'This computer runs the hub' }, dot, h('strong', null, '…'));
  crumbEl = h('div', { class: 'crumb', 'aria-live': 'polite' });
  const lockTop = h('button', { class: 'btn ghost icon-only', 'aria-label': 'Lock this computer', title: 'Lock this computer' }, icon('lock'));
  lockTop.onclick = busy(lockTop, lockLaptop);
  const screenTop = h('button', { class: 'btn ghost icon-only', 'aria-label': 'Turn the screen off', title: 'Turn the screen off' }, icon('monitor-off'));
  screenTop.onclick = busy(screenTop, screenOff);
  const deskTop = h('a', { class: 'btn ghost icon-only top-desk', href: '/desk/', 'aria-label': 'Desk panel', title: 'Desk panel: full-screen widgets and touch controls' }, icon('layout-dashboard'));
  const menuBtn = h('button', { class: 'btn ghost icon-only', 'aria-label': 'More actions', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: 'More' }, icon('ellipsis'));
  const themeMenu = h('button', { onclick: cycleTheme });
  themeBtns.push(themeMenu);
  const pop = h('div', { class: 'menu-pop', role: 'menu', hidden: true },
    themeMenu,
    h('button', { onclick: openConnectDialog }, icon('smartphone'), 'Open on phone'),
    h('a', { class: 'menu-link', href: '/desk/' }, icon('layout-dashboard'), 'Desk panel'),
    h('hr'),
    h('button', { onclick: () => signOut().catch((e) => toast(e.message, { error: true })) }, icon('log-out'), 'Sign out'));
  menuBtn.onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; menuBtn.setAttribute('aria-expanded', String(!pop.hidden)); };
  const closeMenu = (e) => { if (!pop.hidden && !pop.contains(e.target)) { pop.hidden = true; menuBtn.setAttribute('aria-expanded', 'false'); } };
  document.addEventListener('click', closeMenu);
  appOffs.push(() => document.removeEventListener('click', closeMenu));
  const topbar = h('header', { class: 'topbar' },
    h('a', { class: 'top-brand', href: '#/overview', 'aria-label': 'Tethernet overview' }, mark()),
    crumbEl, searchBtn,
    h('div', { class: 'top-acts' }, hostEl, deskTop, screenTop, lockTop, h('div', { class: 'menu' }, menuBtn, pop)));

  // ---- sub tabs, status bar, phone tab bar ----
  subnavEl = h('nav', { class: 'subnav', 'aria-label': 'Sections of this place', hidden: true });
  statusBar = createStatusBar();
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Places' }, PHONE_TABS.map((id) => {
    const p = ALL_PLACES.find((x) => x.id === id);
    const title = p ? p.title : 'More';
    const el = h('a', { href: p ? tabHash(p.tabs[0]) : '#/more' }, icon(p ? p.icon : 'ellipsis'), h('span', null, title));
    tabLinks.set(id, el);
    return el;
  }));

  mainEl = h('main', { class: 'main', id: 'main', tabindex: '-1' });
  shellEl = h('div', { class: 'shell', 'data-tabs': '0' }, rail, topbar, statusBar.el, subnavEl, mainEl, tabbar);
  clear(root, h('a', { class: 'skip', href: '#main', onclick: (e) => { e.preventDefault(); mainEl.focus(); } }, 'Skip to content'), shellEl);
  mountInspector(shellEl);
  renderThemeButtons();

  signingOut = false;
  live.start();
  startAutoShare();
  appOffs.push(live.on('status', updateConnection), live.on('system', updateHost), fleet.on(watchFriendRequests));
  document.addEventListener('keydown', onKey);
  appOffs.push(() => document.removeEventListener('keydown', onKey));
  route();
}

// ---------- keyboard ----------

let chordAt = 0;
function typing(t) {
  return !!t?.closest?.('input, textarea, select, [contenteditable="true"], .rv-stage, .xterm');
}
function onKey(e) {
  if (e.defaultPrevented) return;
  const t = e.target;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
    if (t?.closest?.('.rv-stage, .xterm')) return; // those pass every key to the other computer
    e.preventDefault(); palette.toggle(); return;
  }
  if (palette?.isOpen()) return;
  if (e.key === 'Escape' && inspectorOpen() && !typing(t)) { e.preventDefault(); closeInspector(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey || typing(t)) return;
  if (e.key === '/') { e.preventDefault(); palette.open(); return; }
  if (e.key === '?') { e.preventDefault(); palette.open(); return; }
  // Go to: press G, then the letter shown next to a place in the command bar.
  if (e.key.toLowerCase() === 'g') { chordAt = Date.now(); return; }
  if (chordAt && Date.now() - chordAt < 1200) {
    chordAt = 0;
    const p = ALL_PLACES.find((x) => x.key === e.key.toLowerCase());
    if (p) { e.preventDefault(); go(lastTabHash(p)); }
  }
}

let appOffs = [];
let signingOut = false;
function stopApp() {
  live.stop();
  stopAutoShare();
  fleet.stop();
  statusBar?.destroy(); statusBar = null;
  palette?.close(); palette = null;
  closeInspector({ restoreFocus: false });
  current?.cleanup?.();
  current = null;
  mainEl = null;
  appOffs.forEach((off) => off());
  appOffs = [];
}

function updateConnection(ok) {
  for (const d of connDots) {
    d.className = `dot ${ok ? 'on' : 'warn'}`;
    d.title = ok ? 'Connected to the computer' : 'Reconnecting…';
  }
}

function updateHost(sys) {
  const strong = hostEl?.querySelector('strong');
  if (strong) strong.textContent = sys.hostname;
}

// ---------- router ----------

const lastTabHash = (p) => {
  const saved = store.get(`tab.${p.id}`, null);
  return saved && p.tabs.some((t) => tabHash(t) === saved) ? saved : tabHash(p.tabs[0]);
};

function renderSubnav(place, view, sub) {
  const tabs = place?.tabs || [];
  const show = tabs.length > 1;
  subnavEl.hidden = !show;
  shellEl.dataset.tabs = show ? '1' : '0';
  if (subnavEl.dataset.place !== (place?.id || '')) {
    subnavEl.dataset.place = place?.id || '';
    tabLinksInner.clear();
    clear(subnavEl, ...(show ? tabs.map((t) => {
      const el = h('a', { class: 'subtab', href: tabHash(t) }, t.label, t.view === 'friends' && h('span', { class: 'subtab-count' }));
      tabLinksInner.set(tabHash(t), el);
      if (t.view === 'friends') tabLinks.set('friends', el);
      return el;
    }) : []));
    watchFriendRequests();
  }
  const here = tabHash({ view, sub });
  for (const [hash, el] of tabLinksInner) { if (hash === here) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); }
}
const tabLinksInner = new Map();

function route() {
  if (!mainEl) return;
  let { name, sub } = parseHash();
  let view = VIEWS[name] ? name : ALIASES[name];
  if (!view) { view = 'overview'; history.replaceState(null, '', '#/overview'); }
  else if (!VIEWS[name]) history.replaceState(null, '', `#/${view}`);
  if (view === 'hub' ? !HUB_SUBS.includes(sub) : true) sub = '';
  const key = `${view}/${sub}`;
  if (current?.key === key) return;
  current?.cleanup?.();

  const place = placeOf(view, sub);
  for (const [id, { el, place: p }] of railLinks) {
    if (place?.id === id) { el.setAttribute('aria-current', 'page'); el.href = tabHash(place.tabs.find((t) => t.view === view && (t.sub ?? '') === sub) || p.tabs[0]); }
    else el.removeAttribute('aria-current');
  }
  if (place) store.set(`tab.${place.id}`, tabHash({ view, sub }));
  const phoneId = place && PHONE_TABS.includes(place.id) ? place.id : 'more';
  for (const [id, el] of tabLinks) {
    if (id === 'friends') continue;
    if (id === phoneId) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
  }
  renderSubnav(place, view, sub);
  const tab = place?.tabs.find((t) => t.view === view && (t.sub ?? '') === sub);
  clear(crumbEl, h('span', { class: 'crumb-place' }, place?.title || VIEWS[view].title),
    place && place.tabs.length > 1 && tab && [h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, '/'), h('span', { class: 'crumb-tab' }, tab.label)]);
  document.title = `${tab && place.tabs.length > 1 ? `${tab.label} · ${place.title}` : place?.title || VIEWS[view].title} · Tethernet`;
  mainEl.replaceChildren();
  mainEl.scrollTop = 0;
  window.scrollTo(0, 0);
  const cleanup = VIEWS[view].mod.mount(mainEl, { sub });
  current = { key, view, sub, cleanup };
}

window.addEventListener('hashchange', route);
window.addEventListener('tether:theme-changed', () => renderThemeButtons());
boot();
