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

const VIEWS = {
  live: { title: 'Live', icon: 'activity', mod: liveView },
  files: { title: 'Files', icon: 'folder', mod: filesView },
  hub: { title: 'Hub', icon: 'workflow', mod: hubView },
  ai: { title: 'AI', icon: 'bot', mod: aiView },
  terminal: { title: 'Terminal', icon: 'square-terminal', mod: terminalView },
  apps: { title: 'Apps', icon: 'layout-grid', mod: appsView },
  history: { title: 'History', icon: 'chart-spline', mod: historyView },
  devices: { title: 'Devices', icon: 'map-pin', mod: devicesView },
  security: { title: 'Security', icon: 'shield-check', mod: securityView },
  friends: { title: 'Friends', icon: 'users', mod: friendsView },
  setup: { title: 'Setup guide', icon: 'circle-help', mod: setupView },
  more: { title: 'More', icon: 'ellipsis', mod: moreView },
};
// The phone's tab bar has room for five; the rest live under More.
const TABS = ['live', 'apps', 'hub', 'ai', 'more'];
const MORE = ['files', 'terminal', 'history', 'devices', 'friends', 'security', 'setup'];
const SIDEBAR = ['live', 'files', 'hub', 'ai', 'terminal', 'apps', 'history', 'devices', 'friends', 'security', 'setup'];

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

function renderFatal(message) {
  clear(root, h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
    h('div', { class: 'brand' }, mark(), 'Tethernet'),
    h('div', { class: 'notice' }, icon('circle-alert'), h('div', { class: 'grow' }, h('strong', null, 'Not connected'), h('span', null, message))),
    h('button', { class: 'btn', onclick: () => location.reload() }, icon('refresh-cw'), 'Try again'),
  )));
}

function renderAuth(state) {
  const setup = !state.hasPasscode;
  if (setup && !state.canSetup) {
    return clear(root, h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
      h('div', { class: 'brand' }, mark(), 'Tethernet'),
      h('h1', null, 'Finish setup on the laptop'),
      h('p', { class: 'lead' }, 'For safety, the passcode can only be created on the laptop itself. On the laptop, open ',
        h('a', { href: 'http://localhost:7777' }, 'localhost:7777'), ', create a passcode, then come back here.'),
      h('button', { class: 'btn', onclick: () => location.reload() }, icon('refresh-cw'), 'I’ve set it — reload'),
    )));
  }

  const err = h('p', { class: 'error-text', hidden: true });
  const pass = h('input', { class: 'input', id: 'pc', type: 'password', required: true, minlength: setup ? 6 : null, autocomplete: setup ? 'new-password' : 'current-password', autofocus: true });
  const confirm = setup ? h('input', { class: 'input', id: 'pc2', type: 'password', required: true, autocomplete: 'new-password' }) : null;
  const submit = h('button', { class: 'btn primary', type: 'submit' }, icon(setup ? 'key-round' : 'lock'), setup ? 'Create passcode' : 'Unlock');

  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      if (setup && pass.value !== confirm.value) { err.hidden = false; clear(err, icon('circle-alert', 'sm'), 'The two passcodes don’t match.'); return; }
      submit.disabled = true;
      try {
        await api(setup ? '/api/auth/setup' : '/api/auth/login', { passcode: pass.value });
        startApp();
      } catch (ex) {
        err.hidden = false; clear(err, icon('circle-alert', 'sm'), ex.message);
        pass.select();
      } finally { submit.disabled = false; }
    },
  },
    h('div', { class: 'field' }, h('label', { for: 'pc' }, setup ? 'New passcode' : 'Passcode'), pass),
    confirm && h('div', { class: 'field' }, h('label', { for: 'pc2' }, 'Type it again'), confirm),
    err, submit,
  );

  const forgot = !setup && h('div', { class: 'auth-foot' },
    h('button', { class: 'link-btn', type: 'button', onclick: () => (state.canReset ? renderReset(state) : showResetElsewhere()) }, 'Forgot passcode?'));
  const elsewhere = h('div', { class: 'notice', hidden: true }, icon('laptop'),
    h('span', null, 'For safety, the passcode can only be reset on the laptop. On the laptop, open ',
      h('a', { href: 'http://localhost:7777' }, 'localhost:7777'), ', choose Forgot passcode, and confirm with Windows Hello.'));
  function showResetElsewhere() { elsewhere.hidden = false; }

  clear(root, h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
    h('div', { class: 'brand' }, mark(), 'Tethernet'),
    h('div', null,
      h('h1', null, setup ? 'Create a passcode' : 'Welcome back'),
      h('p', { class: 'lead', style: { marginTop: '6px' } }, setup
        ? 'Every phone or computer on your tailnet asks for this once before it can see or control this computer. Use at least 10 characters; a few random words work well.'
        : 'Enter your Tethernet passcode.'),
    ),
    form, forgot, elsewhere,
    // On the laptop itself, offer the phone address straight away (the server only answers this from the laptop).
    state.canSetup && h('details', { class: 'auth-phone' }, h('summary', null, 'Use Tethernet on your phone'), connectQr()),
  )));
  pass.focus();
}

function renderReset(state) {
  const err = h('p', { class: 'error-text', hidden: true });
  const showError = (msg) => { err.hidden = false; clear(err, icon('circle-alert', 'sm'), msg); };
  const back = h('button', { class: 'link-btn', type: 'button', onclick: () => renderAuth(state) }, icon('arrow-left', 'sm'), 'Back to sign in');
  const body = h('div', { class: 'auth-step' });
  const title = h('h1', null, 'Reset your passcode');
  const lead = h('p', { class: 'lead', style: { marginTop: '6px' } },
    'Confirm it’s you with Windows Hello — the PIN, fingerprint or face you use to unlock this laptop.');

  const verifyBtn = h('button', { class: 'btn primary', type: 'button' }, icon('key-round'), 'Verify with Windows Hello');
  const waiting = h('p', { class: 'muted', hidden: true, style: { fontSize: '14px' } }, 'Look for the Windows Security prompt on this screen.');
  verifyBtn.onclick = async () => {
    err.hidden = true;
    verifyBtn.disabled = true;
    waiting.hidden = false;
    clear(verifyBtn, icon('loader-circle', 'spin'), 'Waiting for Windows…');
    try {
      const { token } = await api('/api/auth/reset/verify', {});
      stepTwo(token);
    } catch (e) {
      showError(e.message);
      verifyBtn.disabled = false;
      waiting.hidden = true;
      clear(verifyBtn, icon('key-round'), 'Try again');
    }
  };
  body.append(verifyBtn, waiting, err);

  function stepTwo(token) {
    title.textContent = 'Choose a new passcode';
    lead.textContent = 'Windows confirmed it’s you. Every other device is signed out and will ask for the new passcode.';
    const pass = h('input', { class: 'input', id: 'np', type: 'password', required: true, minlength: 6, autocomplete: 'new-password' });
    const again = h('input', { class: 'input', id: 'np2', type: 'password', required: true, autocomplete: 'new-password' });
    const submit = h('button', { class: 'btn primary', type: 'submit' }, icon('check'), 'Save new passcode');
    err.hidden = true;
    clear(body, h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true;
        if (pass.value !== again.value) return showError('The two passcodes don’t match.');
        submit.disabled = true;
        try {
          await api('/api/auth/reset/finish', { token, passcode: pass.value });
          toast('Passcode changed');
          startApp();
        } catch (ex) {
          showError(ex.message);
          if (ex.status === 401) { setTimeout(() => renderReset(state), 1500); }
        } finally { submit.disabled = false; }
      },
    },
      h('div', { class: 'field' }, h('label', { for: 'np' }, 'New passcode'), pass),
      h('div', { class: 'field' }, h('label', { for: 'np2' }, 'Type it again'), again),
      err, submit));
    pass.focus();
  }

  clear(root, h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
    h('div', { class: 'brand' }, mark(), 'Tethernet'),
    h('div', null, title, lead),
    body,
    h('div', { class: 'auth-foot' }, back),
  )));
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

function cycleTheme() {
  const order = ['auto', 'light', 'dark'];
  const next = order[(order.indexOf(store.get('theme', 'auto')) + 1) % 3];
  store.set('theme', next);
  if (next === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  window.dispatchEvent(new Event('tether:theme'));
  renderThemeButtons();
}

let themeBtns = [];
function renderThemeButtons() {
  const [ic, label] = themeLabel();
  for (const b of themeBtns) clear(b, icon(ic), b.classList.contains('icon-only') ? h('span', { class: 'sr-only' }, label) : label);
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

function startApp() {
  themeBtns = [];
  connDots = [];
  const link = (name) => ({ name, el: h('a', { href: `#/${name}` }, icon(VIEWS[name].icon), VIEWS[name].title) });
  const sideLinks = SIDEBAR.map(link);
  const tabLinks = TABS.map(link);
  navLinks = [...sideLinks, ...tabLinks];
  watchFriendRequests();

  const themeSide = h('button', { class: 'btn ghost sm', onclick: cycleTheme });
  themeBtns.push(themeSide);
  hostEl = h('div', { class: 'host' }, icon('laptop'), h('strong', null, '…'), h('span', null, '…'));

  const lockSide = h('button', { class: 'btn' }, icon('lock'), 'Lock laptop');
  lockSide.onclick = busy(lockSide, lockLaptop);
  const outSide = h('button', { class: 'btn ghost sm' }, icon('log-out'), 'Sign out');
  outSide.onclick = busy(outSide, signOut);

  // A shortcut to History beside the logo and connection status, so it is one tap from anywhere.
  const historyLink = () => ({ name: 'history', el: h('a', { class: 'btn ghost sm hist-btn', href: '#/history', 'aria-label': 'History', title: 'History' }, icon('history', 'sm'), h('span', { class: 'hl' }, 'History')) });
  const histSide = historyLink(), histTop = historyLink();
  navLinks.push(histSide, histTop);

  const sidebar = h('aside', { class: 'sidebar' },
    h('div', { class: 'brand' }, mark(), 'Tethernet', histSide.el),
    hostEl,
    h('nav', { class: 'nav', 'aria-label': 'Sections' }, sideLinks.map((l) => l.el)),
    h('div', { class: 'sidebar-foot' }, h('button', { class: 'btn ghost sm', onclick: openConnectDialog }, icon('smartphone'), 'Open on phone'), lockSide, h('div', { class: 'row' }, themeSide, outSide)),
  );

  // Phone chrome
  const dot = h('span', { class: 'dot', title: 'Connecting…' });
  connDots.push(dot);
  const lockTop = h('button', { class: 'btn ghost icon-only', 'aria-label': 'Lock laptop', title: 'Lock laptop' }, icon('lock'));
  lockTop.onclick = busy(lockTop, lockLaptop);
  const menuBtn = h('button', { class: 'btn ghost icon-only', 'aria-label': 'More', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, icon('settings'));
  const themeMenu = h('button', { onclick: cycleTheme });
  themeBtns.push(themeMenu);
  const pop = h('div', { class: 'menu-pop', role: 'menu', hidden: true },
    themeMenu,
    h('hr'),
    h('button', { onclick: () => signOut().catch((e) => toast(e.message, { error: true })) }, icon('log-out'), 'Sign out'),
  );
  menuBtn.onclick = (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; menuBtn.setAttribute('aria-expanded', String(!pop.hidden)); };
  const closeMenu = (e) => { if (!pop.contains(e.target)) { pop.hidden = true; menuBtn.setAttribute('aria-expanded', 'false'); } };
  document.addEventListener('click', closeMenu);
  appOffs.push(() => document.removeEventListener('click', closeMenu));

  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'brand' }, mark(), h('span', { class: 'top-host' }, 'Tethernet'), dot, histTop.el),
    h('div', { class: 'acts' }, lockTop, h('div', { class: 'menu' }, menuBtn, pop)),
  );
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Sections' }, tabLinks.map((l) => l.el));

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

function route() {
  if (!mainEl) return;
  const name = (location.hash.match(/^#\/(\w+)/) || [])[1];
  const view = VIEWS[name] ? name : 'live';
  if (!VIEWS[name]) history.replaceState(null, '', '#/live');
  if (current?.name === view) return;
  current?.cleanup?.();
  for (const l of navLinks) {
    if (l.name === view || (l.name === 'more' && MORE.includes(view))) l.el.setAttribute('aria-current', 'page');
    else l.el.removeAttribute('aria-current');
  }
  document.title = `${VIEWS[view].title} · Tethernet`;
  mainEl.replaceChildren();
  mainEl.scrollTop = 0;
  window.scrollTo(0, 0);
  const cleanup = VIEWS[view].mod.mount(mainEl);
  current = { name: view, cleanup };
}

window.addEventListener('hashchange', route);
boot();
