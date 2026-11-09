// Start page: shows Tailscale sign-in and hub start-up, then hands the window over to the hub.
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);
let hubReady = false, netReady = false;

function step(id, state, text) { $(`s-${id}`).className = `step ${state}`; $(`t-${id}`).textContent = text; }

function showNet(n) {
  if (!n) return;
  if (n.state === 'Running') {
    netReady = true;
    step('net', 'ok', `Connected as ${n.dnsName || 'this computer'}. Your phone can open https://${n.dnsName || '…'}`);
    $('login').hidden = true;
  } else if (n.state === 'Stopped') {
    step('net', 'bad', `Built-in Tailscale stopped: ${n.error || 'unknown error'}. Quit Tethernet from the tray and open it again.`);
    $('login').hidden = true;
  } else if (n.state === 'NeedsLogin' || n.authURL) {
    step('net', 'wait', 'Sign in once to add this computer to your private network. Use the same account on your phone (in the Tethernet app).');
    $('login').hidden = !n.authURL;
  } else {
    step('net', 'wait', n.state ? `${n.state}…` : 'Starting…');
  }
  maybeOpen();
}

function maybeOpen() {
  $('open').hidden = !hubReady;
  if (hubReady && netReady) invoke('open_hub');
}

$('login').onclick = () => invoke('open_login').catch((e) => alert(e));
$('open').onclick = () => invoke('open_hub');

listen('net-state', (e) => showNet(e.payload));
listen('hub-failed', (e) => step('hub', 'bad', e.payload));
listen('hub-ready', () => { hubReady = true; step('hub', 'ok', 'Running.'); maybeOpen(); });

invoke('get_state').then((s) => {
  if (s.problem) { step('hub', 'bad', s.problem); return; }
  showNet(s.net);
});
