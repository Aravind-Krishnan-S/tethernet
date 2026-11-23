// Home: the desk-style opening screen. Square modules on a black canvas: clock, now playing, CPU, GPU, RAM, network,
// power, volume and a block of keys. Big readings are dot-matrix; a long press on any module opens the menu of
// every section. All numbers update live from the same socket the Live page uses, media comes from the desk API.
import { h, icon, api, rate } from '../lib.js';
import { live } from '../state.js';
import { dotText, segMeter } from '../dotmatrix.js';
import { actions } from '../actions.js';

const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
const HOT = 90;
const shortGpu = (name) => String(name).replace(/^(NVIDIA|AMD|Intel)\s+(GeForce\s+)?/i, '');

function head(label, right) {
  return h('header', { class: 'mod-h' }, h('span', null, label), right && h('span', { class: 'mod-r' }, right));
}

/** A reading module: label, a big dot-matrix number with its unit, a segmented meter and one line of detail. */
function reading(label, href) {
  const val = dotText('--', { label: false });
  const unit = h('span', { class: 'unit' });
  const meter = segMeter({ cells: 24, label });
  const sub = h('div', { class: 'sub' }, ' ');
  const el = h('a', { class: 'mod reading', href, 'aria-label': `${label}: open Live` },
    head(label), h('div', { class: 'big' }, val, unit), meter, sub);
  return {
    el, meter,
    set(text, unitText, pct, subText, alert) {
      val.set(text);
      unit.textContent = unitText || '';
      meter.set(pct ?? 0, { alert: alert ?? (pct != null && pct >= HOT) });
      if (subText != null) sub.textContent = subText || ' ';
    },
  };
}

function key(ic, label, onClick, href) {
  const content = [icon(ic), h('span', null, label)];
  return href
    ? h('a', { class: 'key', href }, content)
    : h('button', { class: 'key', type: 'button', onclick: onClick }, content);
}

export function mount(main) {
  const offs = [];
  const timers = [];
  const st = { media: null, audio: null, at: 0 };

  // ---- clock
  const hhmm = dotText('00:00', { label: false });
  const secs = dotText('00', { label: false });
  const dateEl = h('div', { class: 'date' });
  const hostLabel = h('span', null, 'This laptop');
  const upEl = h('div', { class: 'sub' }, ' ');
  const clock = h('section', { class: 'mod clock' },
    head(hostLabel, h('span', { class: 'live-tag' }, h('i', { class: 'adot calm', 'aria-hidden': 'true' }), 'Live')),
    h('div', { class: 'time' }, hhmm, secs), dateEl, upEl);
  const tickClock = () => {
    const d = new Date();
    hhmm.set(`${pad(d.getHours())}:${pad(d.getMinutes())}`);
    secs.set(pad(d.getSeconds()));
    dateEl.textContent = d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  };

  // ---- now playing
  const art = h('img', { class: 'art-img', alt: '', hidden: true });
  const artBox = h('div', { class: 'art' }, h('span', { class: 'art-ph' }, '♪'), art);
  const mApp = 'Media';
  const mTitle = h('div', { class: 'm-title' }, 'Nothing playing');
  const mArtist = h('div', { class: 'm-artist' }, 'Press play on the laptop');
  const prog = segMeter({ cells: 48, label: 'Track position' });
  const posEl = h('span', null, '0:00'), durEl = h('span', null, '0:00');
  const playIc = h('span', { class: 'swap' }, icon('play'));
  const btnPrev = h('button', { class: 'key sq', type: 'button', 'aria-label': 'Previous track' }, icon('skip-back'));
  const btnPlay = h('button', { class: 'key sq go', type: 'button', 'aria-label': 'Play or pause' }, playIc);
  const btnNext = h('button', { class: 'key sq', type: 'button', 'aria-label': 'Next track' }, icon('skip-forward'));
  const appLabel = h('span', null, mApp);
  const media = h('section', { class: 'mod media idle' }, head('Now playing', appLabel),
    h('div', { class: 'm-body' }, artBox, h('div', { class: 'm-text' }, mTitle, mArtist)),
    prog, h('div', { class: 'times' }, posEl, durEl),
    h('div', { class: 'm-keys' }, btnPrev, btnPlay, btnNext));

  // ---- volume
  const volVal = dotText('--', { label: false });
  const volMeter = segMeter({ cells: 24, label: 'Volume' });
  const volDown = h('button', { class: 'key sq', type: 'button', 'aria-label': 'Volume down' }, icon('volume-1'));
  const volUp = h('button', { class: 'key sq', type: 'button', 'aria-label': 'Volume up' }, icon('volume-2'));
  const volMute = h('button', { class: 'key sq', type: 'button', 'aria-label': 'Mute', 'aria-pressed': 'false' }, icon('volume-x'));
  const volume = h('section', { class: 'mod volume' }, head('Volume', 'Sound'),
    h('div', { class: 'big' }, volVal, h('span', { class: 'unit' }, '%')), volMeter,
    h('div', { class: 'm-keys' }, volDown, volUp, volMute));

  // ---- readings
  const cpu = reading('CPU', '#/live');
  const gpu = reading('GPU', '#/live');
  const ram = reading('RAM', '#/live');
  const net = reading('Network', '#/live');
  const pow = reading('Power', '#/live');

  // ---- keys
  const keys = h('section', { class: 'mod keys' }, head('Keys', 'Hold anywhere for all sections'),
    h('div', { class: 'key-grid' },
      key('lock', 'Lock', () => actions.lock?.()),
      key('monitor-off', 'Screen off', () => actions.screenOff?.()),
      key('layout-dashboard', 'Desk panel', null, '/desk/'),
      key('folder', 'Files', null, '#/files'),
      key('square-terminal', 'Terminal', null, '#/terminal'),
      key('monitor', 'Remote', null, '#/remote'),
      key('bot', 'AI', null, '#/ai'),
      key('layout-grid', 'All', null, '#/more')));
  keys.querySelectorAll('button.key').forEach((b) => {
    const fn = b.onclick;
    b.onclick = async () => { b.disabled = true; try { await fn(); } catch { /* the shell shows the error */ } finally { b.disabled = false; } };
  });

  const grid = h('div', { class: 'home' }, clock, media, cpu.el, gpu.el, ram.el, net.el, pow.el, volume, keys);
  main.append(h('div', { class: 'view home-view' }, grid));

  // ---- live numbers
  let peak = 1;
  function update(s) {
    if (!s) return;
    cpu.set(String(Math.round(s.cpu)), '%', s.cpu, `${s.cores} cores${s.temps?.cpu != null ? ` · ${Math.round(s.temps.cpu)}°C` : ''}`);
    const g = (s.gpus || []).slice().sort((a, b) => (b.util || 0) - (a.util || 0))[0];
    if (g) gpu.set(String(Math.round(g.util || 0)), '%', g.util || 0, `${g.sensors?.temp != null ? `${Math.round(g.sensors.temp)}°C · ` : ''}${shortGpu(g.name)}`);
    else gpu.set('--', '', 0, 'No graphics card found');
    const memPct = s.mem.total ? (s.mem.used / s.mem.total) * 100 : 0;
    ram.set(String(Math.round(memPct)), '%', memPct, `${(s.mem.used / 1024 ** 3).toFixed(1)} of ${(s.mem.total / 1024 ** 3).toFixed(1)} GB`);
    const [dn, du] = rate(s.net.rx).split(' ');
    peak = Math.max(peak * 0.995, s.net.rx, s.net.tx, 1);
    net.set(dn, du, (s.net.rx / peak) * 100, `Down. Up ${rate(s.net.tx)}`, false);
    const b = s.battery;
    if (b && b.percent != null) {
      const charging = [6, 7, 8, 9].includes(b.status), onAc = charging || b.status === 2;
      pow.set(String(b.percent), '%', b.percent, charging ? 'Charging' : onAc ? 'Plugged in' : 'On battery', !onAc && b.percent < 20);
    } else pow.set('AC', '', 100, 'No battery, mains power', false);
    const sys = live.system;
    if (sys) { hostLabel.textContent = sys.hostname; upEl.textContent = `Up ${Math.floor((s.uptime ?? sys.uptime) / 3600)} h · ${sys.os || ''}`; }
  }
  offs.push(live.on('tick', update));
  offs.push(live.on('system', () => update(live.latest)));
  update(live.latest);
  tickClock();

  // ---- media and volume from the desk API
  let artId = null;
  const posNow = () => (st.media ? Math.min(st.media.durMs || Infinity, (st.media.posMs || 0) + (st.media.playing ? performance.now() - st.at : 0)) : 0);
  function paintProgress() {
    const m = st.media;
    if (!m) { prog.set(0); posEl.textContent = durEl.textContent = '0:00'; return; }
    const p = posNow();
    prog.set(m.durMs > 0 ? (p / m.durMs) * 100 : m.playing ? 100 : 0);
    posEl.textContent = fmtTime(p);
    durEl.textContent = m.durMs > 0 ? fmtTime(m.durMs) : m.app === 'Internet Radio' ? 'Live' : '0:00';
  }
  function paintMedia() {
    const m = st.media;
    media.classList.toggle('idle', !m);
    media.classList.toggle('playing', !!m?.playing);
    playIc.replaceChildren(icon(m?.playing ? 'pause' : 'play'));
    appLabel.textContent = m?.app || mApp;
    mTitle.textContent = m ? (m.title || 'Unknown track') : 'Nothing playing';
    mArtist.textContent = m ? ([m.artist, m.album].filter(Boolean).join(' · ') || ' ') : 'Press play on the laptop';
    if ((m?.artId ?? null) !== artId) {
      artId = m?.artId ?? null;
      if (artId) { art.src = `/api/desk/art?id=${artId}`; art.hidden = false; } else { art.hidden = true; art.removeAttribute('src'); }
    }
    paintProgress();
  }
  function paintAudio() {
    const a = st.audio;
    volVal.set(a ? String(Math.round(a.volume)) : '--');
    volMeter.set(a?.volume ?? 0);
    volume.classList.toggle('off', !a || a.canControl === false);
    volMute.setAttribute('aria-pressed', String(!!a?.muted));
    volume.classList.toggle('muted', !!a?.muted);
  }
  const mediaCall = async (action) => {
    try { const r = await api(`/api/desk/media/${action}`, {}); if (r?.media !== undefined) { st.media = r.media; st.at = performance.now(); paintMedia(); } } catch { /* no player to control */ }
  };
  const volCall = async (op) => {
    try { const a = await api(`/api/desk/volume?op=${op}`, {}); if (a && a.volume != null) { st.audio = a; paintAudio(); } } catch { /* no audio helper */ }
  };
  btnPrev.onclick = () => mediaCall('prev');
  btnNext.onclick = () => mediaCall('next');
  btnPlay.onclick = () => {
    if (st.media) { st.media.posMs = posNow(); st.media.playing = !st.media.playing; st.at = performance.now(); paintMedia(); }
    mediaCall('playpause');
  };
  volDown.onclick = () => volCall('down');
  volUp.onclick = () => volCall('up');
  volMute.onclick = () => volCall('mute');
  async function poll() {
    if (document.hidden) return;
    try {
      const s = await api('/api/desk/state');
      st.media = s.media || null; st.audio = s.audio || null; st.at = performance.now();
    } catch { st.media = null; st.audio = null; }
    paintMedia(); paintAudio();
  }
  poll();
  timers.push(setInterval(poll, 2500));
  timers.push(setInterval(() => { tickClock(); paintProgress(); }, 1000));

  // ---- a long press anywhere on the modules opens the menu of every section
  let press = null, swallow = 0;
  grid.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, .key')) return;
    clearTimeout(press);
    press = setTimeout(() => { swallow = Date.now() + 600; location.hash = '#/more'; }, 650);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) grid.addEventListener(ev, () => clearTimeout(press));
  grid.addEventListener('pointermove', (e) => { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 6) clearTimeout(press); });
  grid.addEventListener('click', (e) => { if (Date.now() < swallow) { e.preventDefault(); e.stopPropagation(); } }, true);

  return () => { timers.forEach(clearInterval); clearTimeout(press); offs.forEach((o) => o()); };
}
