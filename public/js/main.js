import { h, icon, mark, clear, api, socketUrl, toast, store, busy } from './lib.js';
import { live } from './state.js';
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
import * as homeView from './home.js';
import * as deviceView from './device.js';
import * as activityView from './activity.js';
import * as youView from './you.js';
import { fleet } from './fleet.js';
import { openPlus } from './plus.js';

const VIEWS = {
  home: { title: 'Home', icon: 'house', mod: homeView },
  device: { title: 'Device', icon: 'laptop', mod: deviceView },
  activity: { title: 'Activity', icon: 'inbox', mod: activityView },
  you: { title: 'You', icon: 'circle-user', mod: youView },
  live: { title: 'Live', icon: 'activity', mod: liveView },
  files: { title: 'Files', icon: 'folder', mod: filesView },
  hub: { title: 'Hub', icon: 'workflow', mod: hubView },
  ai: { title: 'AI', icon: 'bot', mod: aiView },
  terminal: { title: 'Terminal', icon: 'square-terminal', mod: terminalView },
  remote: { title: 'Remote', icon: 'monitor', mod: remoteView },
  apps: { title: 'Apps', icon: 'layout-grid', mod: appsView },
  history: { title: 'History', icon: 'chart-spline', mod: historyView },
  devices: { title: 'Devices', icon: 'map-pin', mod: devicesView },
  security: { title: 'Security', icon: 'shield-check', mod: securityView },
  friends: { title: 'Friends', icon: 'users', mod: friendsView },
  setup: { title: 'Setup guide', icon: 'circle-help', mod: setupView },
  more: { title: 'More', icon: 'ellipsis', mod: moreView },
};
// The four places in the bar. Every other page belongs to one of them (that is the item shown as current).
const PLACES = ['home', 'activity', 'files', 'you'];
const PLACE_OF = {
  home: 'home', device: 'home', live: 'home', apps: 'home', terminal: 'home', remote: 'home',
  activity: 'activity', hub: 'activity', history: 'activity', files: 'files',
  you: 'you', ai: 'you', devices: 'you', friends: 'you', security: 'you', setup: 'you', more: 'you',
};
// Old links keep working: these pages now live inside the PC's device sheet (or in You).
const MOVED = { live: '/device/self', apps: '/device/self/apps', terminal: '/device/self/terminal', remote: '/device/self/remote', more: '/you' };

const root = document.getElementById('app');
let current = null; // { name, cleanup }
let mainEl, navLinks = [], hostEl, connDots = [];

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
  return { auto: ['sun-moon', 'Theme: auto'], light: ['sun', 'Theme: light'], dark: ['moon', 'Theme: dark'] }[t];
}

function setTheme(next) {
  store.set('theme', next);
  if (next === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  window.dispatchEvent(new Event('tether:theme'));
  renderThemeButtons();
}

function cycleTheme() {
  const order = ['auto', 'light', 'dark'];
  setTheme(order[(order.indexOf(store.get('theme', 'auto')) + 1) % 3]);
}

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

const ctx = { setTheme, signOut: () => signOut(), openConnect: () => openConnectDialog() };

function startApp() {
  themeBtns = [];
  connDots = [];
  fleet.start();
  const link = (name) => ({ name, el: h('a', { href: `#/${name}` }, icon(VIEWS[name].icon), VIEWS[name].title) });
  const sideLinks = PLACES.map(link);
  const tabLinks = PLACES.map(link);
  navLinks = [...sideLinks, ...tabLinks];
  watchFriendRequests();

  const themeSide = h('button', { class: 'btn ghost sm', onclick: cycleTheme });
  themeBtns.push(themeSide);
  hostEl = h('div', { class: 'host' }, icon('laptop'), h('strong', null, '…'), h('span', null, '…'));

  const lockSide = h('button', { class: 'btn' }, icon('lock'), 'Lock laptop');
  lockSide.onclick = busy(lockSide, lockLaptop);
  const screenSide = h('button', { class: 'btn' }, icon('monitor-off'), 'Screen off');
  screenSide.onclick = busy(screenSide, screenOff);
  const outSide = h('button', { class: 'btn ghost sm' }, icon('log-out'), 'Sign out');
  outSide.onclick = busy(outSide, signOut);

  // Switch to the desk panel: this device becomes a full-screen dashboard and touch deck for the computer.
  const deskLink = () => h('a', { class: 'btn ghost sm desk-btn', href: '/desk/', 'aria-label': 'Desk panel', title: 'Desk panel: full-screen widgets and touch controls' }, icon('layout-dashboard', 'sm'), h('span', { class: 'hl' }, 'Desk panel'));
  const newSide = h('button', { class: 'btn primary new-btn', type: 'button', onclick: openPlus, 'aria-haspopup': 'dialog' }, icon('plus'), 'New');

  const sidebar = h('aside', { class: 'sidebar' },
    h('div', { class: 'brand' }, mark(), 'Tethernet'),
    hostEl,
    newSide,
    h('nav', { class: 'nav', 'aria-label': 'Sections' }, sideLinks.map((l) => l.el)),
    h('div', { class: 'sidebar-foot' }, deskLink(), h('button', { class: 'btn ghost sm', onclick: openConnectDialog }, icon('smartphone'), 'Open on phone'), screenSide, lockSide, h('div', { class: 'row' }, themeSide, outSide)),
  );

  // Phone chrome
  const dot = h('span', { class: 'dot', title: 'Connecting…' });
  connDots.push(dot);
  const menuBtn = h('button', { class: 'btn ghost icon-only', 'aria-label': 'Menu', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, icon('settings'));
  const themeMenu = h('button', { onclick: cycleTheme });
  themeBtns.push(themeMenu);
  const pop = h('div', { class: 'menu-pop', role: 'menu', hidden: true },
    themeMenu,
    h('button', { onclick: () => lockLaptop().catch((e) => toast(e.message, { error: true })) }, icon('lock'), 'Lock laptop'),
    h('button', { onclick: () => screenOff().catch((e) => toast(e.message, { error: true })) }, icon('monitor-off'), 'Screen off'),
    h('hr'),
    h('button', { onclick: () => signOut().catch((e) => toast(e.message, { error: true })) }, icon('log-out'), 'Sign out'),
  );
  menuBtn.onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; menuBtn.setAttribute('aria-expanded', String(!pop.hidden)); };
  const closeMenu = (e) => { if (!pop.contains(e.target)) { pop.hidden = true; menuBtn.setAttribute('aria-expanded', 'false'); } };
  document.addEventListener('click', closeMenu);
  appOffs.push(() => document.removeEventListener('click', closeMenu));

  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'brand' }, mark(), h('span', { class: 'top-host' }, 'Tethernet'), dot),
    h('div', { class: 'acts' }, deskLink(), h('div', { class: 'menu' }, menuBtn, pop)),
  );
  // Home, Activity, [ + ], Files, You
  const plus = h('button', { class: 'tab-plus', type: 'button', 'aria-label': 'New: send a file, run a job, and more', 'aria-haspopup': 'dialog', onclick: openPlus }, h('span', null, icon('plus', 'lg')));
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Sections' }, tabLinks[0].el, tabLinks[1].el, plus, tabLinks[2].el, tabLinks[3].el);

  mainEl = h('main', { class: 'main', id: 'main' });
  clear(root, h('div', { class: 'shell' }, sidebar, topbar, mainEl, tabbar));
  renderThemeButtons();

  signingOut = false;
  live.start();
  startAutoShare();
  appOffs.push(live.on('status', updateConnection), live.on('system', updateHost));
  route();
}

let appOffs = [];
let signingOut = false;
function stopApp() {
  clearInterval(friendWatch);
  fleet.stop();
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
  const top = document.querySelector('.top-host');
  if (top) top.textContent = sys.hostname;
}

// ---------- router ----------

function parseRoute() {
  const hash = location.hash;
  let m = hash.match(/^#\/device\/([^/?]+)(?:\/(\w+))?/);
  if (m) return { view: 'device', key: `device/${m[1]}`, params: { id: decodeURIComponent(m[1]), tab: m[2] } };
  m = hash.match(/^#\/activity(?:\/(\w+))?/);
  if (m) return { view: 'activity', key: 'activity', params: { tab: m[1] } };
  const name = (hash.match(/^#\/(\w+)/) || [])[1];
  return { view: VIEWS[name] ? name : 'home', key: VIEWS[name] ? name : 'home', params: {} };
}

function route() {
  if (!mainEl) return;
  const first = (location.hash.match(/^#\/(\w+)/) || [])[1];
  if (MOVED[first]) history.replaceState(null, '', `#${MOVED[first]}`);
  else if (!VIEWS[first]) history.replaceState(null, '', '#/home');
  const { view, key, params } = parseRoute();
  if (current?.key === key) {
    current.cleanup?.retarget?.(params);
    afterRoute();
    return;
  }
  current?.cleanup?.();
  const place = PLACE_OF[view];
  for (const l of navLinks) {
    if (l.name === place) l.el.setAttribute('aria-current', 'page');
    else l.el.removeAttribute('aria-current');
  }
  document.title = `${VIEWS[view].title} · Tethernet`;
  document.body.dataset.view = view;
  mainEl.replaceChildren();
  mainEl.scrollTop = 0;
  window.scrollTo(0, 0);
  const cleanup = VIEWS[view].mod.mount(mainEl, { ...params, ctx });
  current = { name: view, key, cleanup };
  afterRoute();
}

// "Start a training run" in the [ + ] sheet lands on the Hub page and brings the training form into view.
function afterRoute() {
  if (/^#\/hub\?train/.test(location.hash)) {
    history.replaceState(null, '', '#/hub');
    setTimeout(() => document.querySelector('.panel.tr')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 500);
  }
}

window.addEventListener('hashchange', route);
boot();
