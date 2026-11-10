// Start page: shows Tailscale sign-in and hub start-up, then hands the window over to the hub.
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);
let hubReady = false, netReady = false;

// state: wait (working), act (needs you), ok, bad
function step(id, state, text) { $(`s-${id}`).className = `step ${state}`; $(`t-${id}`).textContent = text; heading(); }

function heading() {
  const cls = (id) => $(`s-${id}`).className;
  const [title, lead] =
    [cls('net'), cls('hub')].some((c) => c.includes('bad')) ? ['Something went wrong', 'Details are below. Quitting Tethernet from the tray and opening it again usually fixes it.']
    : cls('net').includes('act') ? ['Sign in to get started', 'Sign in once to add this computer to your private network. Your phone uses the same account.']
    : hubReady && netReady ? ['Ready', 'Opening Tethernet…']
    : ['Starting Tethernet', 'Getting your private network and hub ready. This takes a few seconds.'];
  $('title').textContent = title;
  $('lead').textContent = lead;
}

function showNet(n) {
  if (!n) return;
  if (n.state === 'Running') {
    netReady = true;
    step('net', 'ok', `Connected as ${n.dnsName || 'this computer'}.`);
    $('login').hidden = true;
  } else if (n.state === 'Stopped') {
    step('net', 'bad', `The built-in Tailscale stopped: ${n.error || 'unknown error'}.`);
    $('login').hidden = true;
  } else if (n.state === 'NeedsLogin' || n.authURL) {
    step('net', 'act', n.authURL ? 'Waiting for you to sign in. It opens in your browser.' : 'Getting a sign-in link…');
    $('login').hidden = !n.authURL;
  } else {
    step('net', 'wait', n.state ? `${n.state}…` : 'Starting the built-in Tailscale…');
  }
  maybeOpen();
}

function maybeOpen() {
  $('open').hidden = !hubReady;
  heading();
  if (hubReady && netReady) invoke('open_hub');
}

$('login').onclick = () => invoke('open_login').catch((e) => step('net', 'bad', String(e)));
$('open').onclick = () => invoke('open_hub');

listen('net-state', (e) => showNet(e.payload));
listen('hub-failed', (e) => step('hub', 'bad', e.payload));
listen('hub-ready', () => { hubReady = true; step('hub', 'ok', 'Running.'); maybeOpen(); });

invoke('get_state').then((s) => {
  if (s.problem) { step('hub', 'bad', s.problem); return; }
  showNet(s.net);
});
