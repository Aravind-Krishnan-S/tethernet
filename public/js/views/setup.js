import { h, icon, copyText, toast } from '../lib.js';
import { connectQr } from '../connectqr.js';

// Static diagrams, drawn with currentColor so they follow the light and dark themes.
const HTTPS_DIAGRAM = `<svg viewBox="0 0 560 120" role="img" aria-label="Phone reaches the computer through Tailscale over HTTPS" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="2" style="width:100%;max-width:560px;height:auto">
  <rect x="10" y="30" width="110" height="60" rx="10"/><text x="65" y="65" text-anchor="middle" fill="currentColor" stroke="none" font-size="14">Your phone</text>
  <rect x="225" y="30" width="110" height="60" rx="10"/><text x="280" y="58" text-anchor="middle" fill="currentColor" stroke="none" font-size="13">Tailscale</text><text x="280" y="76" text-anchor="middle" fill="currentColor" stroke="none" font-size="11" opacity=".7">private network</text>
  <rect x="440" y="30" width="110" height="60" rx="10"/><text x="495" y="58" text-anchor="middle" fill="currentColor" stroke="none" font-size="13">This computer</text><text x="495" y="76" text-anchor="middle" fill="currentColor" stroke="none" font-size="11" opacity=".7">tailscale serve</text>
  <path d="M120 60h105M335 60h105" stroke-dasharray="6 5"/>
  <text x="172" y="50" text-anchor="middle" fill="currentColor" stroke="none" font-size="12">https://</text><text x="388" y="50" text-anchor="middle" fill="currentColor" stroke="none" font-size="12">port 7777</text>
</svg>`;

const BLOCKED_DIAGRAM = `<svg viewBox="0 0 560 150" role="img" aria-label="Windows Smart App Control blocks unsigned programs; signed engines pass" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="2" style="width:100%;max-width:560px;height:auto">
  <rect x="10" y="10" width="130" height="50" rx="10"/><text x="75" y="40" text-anchor="middle" fill="currentColor" stroke="none" font-size="12">Ollama, LM Studio</text>
  <rect x="10" y="90" width="130" height="50" rx="10"/><text x="75" y="120" text-anchor="middle" fill="currentColor" stroke="none" font-size="12">llama.cpp, Kobold</text>
  <rect x="215" y="40" width="130" height="70" rx="12"/><text x="280" y="70" text-anchor="middle" fill="currentColor" stroke="none" font-size="13">Windows</text><text x="280" y="90" text-anchor="middle" fill="currentColor" stroke="none" font-size="12">Smart App Control</text>
  <path d="M140 35h75M345 75h85M140 115h40"/><path d="M186 106l14 18M200 106l-14 18" stroke-width="3"/>
  <rect x="430" y="50" width="120" height="50" rx="10"/><text x="490" y="80" text-anchor="middle" fill="currentColor" stroke="none" font-size="13">Runs</text>
  <text x="130" y="146" text-anchor="middle" fill="currentColor" stroke="none" font-size="12">Not signed: blocked</text>
</svg>`;

function diagram(svg) { const d = h('div', { class: 'diagram' }); d.innerHTML = svg; return d; }

function cmd(text) {
  return h('div', { class: 'row', style: { gap: '8px', alignItems: 'center', margin: '6px 0' } },
    h('code', { class: 'mono', style: { flex: '1', overflowX: 'auto' } }, text),
    h('button', { class: 'btn sm', onclick: async () => { await copyText(text); toast('Copied'); } }, icon('copy', 'sm'), 'Copy'));
}

export function mount(main) {
  const secure = window.isSecureContext && location.protocol === 'https:';
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const status = secure
    ? h('div', { class: 'notice' }, icon('check'), h('div', { class: 'grow' }, h('strong', null, 'HTTPS is on. '), 'This device can share its GPS location.'))
    : h('div', { class: 'notice' }, icon('triangle-alert'), h('div', { class: 'grow' }, h('strong', null, local ? 'You are on the computer itself. ' : 'This page is not on HTTPS. '),
      local ? 'That is fine here. Your phone needs the HTTPS address below to share GPS.' : 'Phones cannot share GPS until you finish the steps below and open the https:// address.'));

  main.append(h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'Setup guide'), h('p', { class: 'muted' }, 'Two things that need a little help from you, once.'))),

    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, '1. Turn on HTTPS so phones can share location')),
      h('div', { class: 'panel-body' },
        status,
        h('p', null, 'Phone browsers only share GPS on secure (https) pages. Tailscale can give this computer a free secure address on your private network. Nobody outside your Tailscale devices can reach it.'),
        diagram(HTTPS_DIAGRAM),
        h('ol', { class: 'steps' },
          h('li', null, 'Open the Tailscale admin page (login.tailscale.com/admin/dns), find ', h('strong', null, 'HTTPS Certificates'), ' and click ', h('strong', null, 'Enable'), '. You do this once for your whole network.'),
          h('li', null, 'On this computer, open PowerShell and run:', cmd('tailscale serve --bg 7777')),
          h('li', null, 'Check it worked:', cmd('tailscale serve status'), 'You should see an address that starts with https:// and ends in .ts.net.'),
          h('li', null, 'On your phone, scan this code (or open the https:// address), then go to ', h('strong', null, 'Devices › Share location'), '.', h('div', { style: { marginTop: '10px' } }, connectQr()))),
        h('p', { class: 'muted' }, 'To undo it later: ', h('code', { class: 'mono' }, 'tailscale serve reset')))),

    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, '2. An AI engine is blocked by Windows')),
      h('div', { class: 'panel-body' },
        h('p', null, 'Some Windows 11 PCs have a protection called ', h('strong', null, 'Smart App Control'), '. It only lets programs run if they are digitally signed. Engines such as ', h('strong', null, 'llama.cpp'), ' and ', h('strong', null, 'KoboldCpp'), ' are not signed, so Windows stops them.'),
        diagram(BLOCKED_DIAGRAM),
        h('p', null, h('strong', null, 'Tethernet never starts an engine or changes Windows protection for you. '), 'It only notices engines that are already running. Pick one of these, safest first:'),
        h('ol', { class: 'steps' },
          h('li', null, h('strong', null, 'Use a signed engine instead. '), 'Ollama and LM Studio are signed and work with Smart App Control on. Install one, download a model, and Tethernet finds it within about 20 seconds.'),
          h('li', null, h('strong', null, 'Run it somewhere else. '), 'Use another computer, or WSL or Docker, for that engine. Tethernet can use an engine on any of your devices.'),
          h('li', null, h('strong', null, 'Turn Smart App Control off (last resort). '), 'Windows Security › App & browser control › Smart App Control settings › Off. ',
            h('strong', null, 'Warning: '), 'this protects the whole PC from unknown programs, and on many versions of Windows you cannot turn it back on without resetting Windows. Only do it if you accept that, and start the engine yourself afterwards.')),
        h('p', { class: 'muted' }, 'Not sure? Choose option 1. You lose nothing.')))));
}
