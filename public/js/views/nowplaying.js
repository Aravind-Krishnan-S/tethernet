// "Now playing" on the Live page: see what the laptop is playing (Apple Music, Spotify, a browser, ...) and control it from
// here: previous, play or pause, next, drag the progress bar, change the volume. It uses the desk panel's media routes.
import { h, api, toast } from '../lib.js';

const svg = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = d; return s; };
const ICON = {
  prev: '<path d="M6 5h2v14H6zM20 5v14L9.5 12z"/>',
  next: '<path d="M16 5h2v14h-2zM4 5v14l10.5-7z"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  pause: '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>',
  vol: '<path d="M3 10v4h4l5 4V6L7 10zM16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M3 10v4h4l5 4V6L7 10z"/>',
};
const fmt = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Returns { el, stop }. Polls while mounted; nothing is shown until the laptop is playing something. */
export function nowPlaying() {
  const art = h('img', { class: 'np-art', alt: '', hidden: true });
  const artFallback = h('div', { class: 'np-art np-art-none', 'aria-hidden': 'true' }, svg('<path d="M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'));
  const app = h('div', { class: 'np-app' });
  const title = h('div', { class: 'np-title' });
  const artist = h('div', { class: 'np-artist' });
  const fill = h('i');
  const bar = h('div', { class: 'np-bar', role: 'slider', 'aria-label': 'Playback position', 'aria-valuemin': '0', tabindex: '0' }, fill);
  const pos = h('span'), dur = h('span');
  const mkBtn = (cls, label, d, onclick) => h('button', { class: `np-btn ${cls}`, 'aria-label': label, onclick }, svg(d));
  const playBtn = mkBtn('np-play', 'Play or pause', ICON.play, () => act('playpause'));
  const prevBtn = mkBtn('', 'Previous track', ICON.prev, () => act('prev'));
  const nextBtn = mkBtn('', 'Next track', ICON.next, () => act('next'));
  const vol = h('input', { type: 'range', min: '0', max: '100', step: '1', value: '50', class: 'np-vol', 'aria-label': 'Volume' });
  const volVal = h('span', { class: 'np-volval' }, '--');
  const el = h('section', { class: 'panel np', 'aria-label': 'Now playing', hidden: true },
    h('div', { class: 'np-top' }, art, artFallback, h('div', { class: 'np-meta' }, app, title, artist)),
    h('div', { class: 'np-time' }, bar, h('div', { class: 'np-times' }, pos, dur)),
    h('div', { class: 'np-controls' }, prevBtn, playBtn, nextBtn, h('span', { class: 'np-voli' }, svg(ICON.vol)), vol, volVal));

  let media = null, at = 0, artId = -1, alive = true, seeking = null, volDragging = false, volTimer = 0, busy = false;

  async function act(action) {
    if (busy) return;
    busy = true;
    if (action === 'playpause' && media) { media.playing = !media.playing; at = performance.now(); paint(); } // answer at once
    try {
      const r = await api(`/api/desk/media/${action}`, {});
      if (r?.media !== undefined) { media = r.media; at = performance.now(); }
    } catch (e) { toast(e.message); }
    busy = false;
    paint();
  }

  const seekMs = (e) => { const r = bar.getBoundingClientRect(); return Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * media.durMs); };
  const paintSeek = (ms) => { fill.style.width = (ms / media.durMs) * 100 + '%'; pos.textContent = fmt(ms); };
  bar.addEventListener('pointerdown', (e) => {
    if (!media || !media.durMs) return;
    if (!media.canSeek) { toast(`${media.app || 'This player'} doesn’t allow seeking from here`); return; }
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    seeking = { id: e.pointerId, ms: seekMs(e) };
    bar.classList.add('seeking');
    paintSeek(seeking.ms);
  });
  bar.addEventListener('pointermove', (e) => { if (seeking && e.pointerId === seeking.id) { seeking.ms = seekMs(e); paintSeek(seeking.ms); } });
  const endSeek = async (e, commit) => {
    if (!seeking || e.pointerId !== seeking.id) return;
    const ms = seeking.ms;
    seeking = null;
    bar.classList.remove('seeking');
    if (!commit || !media) return;
    media.posMs = ms; at = performance.now();
    try { await api(`/api/desk/media/seek?ms=${ms}`, {}); } catch (err) { toast(err.message); }
  };
  bar.addEventListener('pointerup', (e) => endSeek(e, true));
  bar.addEventListener('pointercancel', (e) => endSeek(e, false));
  bar.addEventListener('lostpointercapture', (e) => endSeek(e, false));

  const paintVol = (v) => { vol.style.setProperty('--p', v + '%'); volVal.textContent = v; };
  vol.addEventListener('pointerdown', () => { volDragging = true; });
  ['pointerup', 'pointercancel'].forEach((ev) => vol.addEventListener(ev, () => setTimeout(() => { volDragging = false; }, 600)));
  vol.addEventListener('input', () => {
    volDragging = true;
    paintVol(vol.value);
    clearTimeout(volTimer);
    volTimer = setTimeout(() => api(`/api/desk/volume?level=${vol.value}`, {}).catch(() => {}), 120);
  });
  vol.addEventListener('change', () => setTimeout(() => { volDragging = false; }, 600));

  function paint() {
    el.hidden = !media;
    if (!media) return;
    app.textContent = media.app || 'Media';
    title.textContent = media.title || 'Unknown track';
    artist.textContent = [media.artist, media.album].filter(Boolean).join(' · ') || '';
    el.classList.toggle('playing', !!media.playing);
    playBtn.replaceChildren(svg(media.playing ? ICON.pause : ICON.play));
    bar.classList.toggle('static', !media.canSeek);
    bar.setAttribute('aria-valuemax', String(Math.round((media.durMs || 0) / 1000)));
    dur.textContent = media.durMs ? fmt(media.durMs) : '';
    if (media.artId && media.artId !== artId) { artId = media.artId; art.src = `/api/desk/art?id=${media.artId}`; }
    if (!media.artId) { artId = 0; art.hidden = true; artFallback.hidden = false; }
    if (!seeking) tickBar();
  }
  art.addEventListener('load', () => { art.hidden = false; artFallback.hidden = true; });
  art.addEventListener('error', () => { art.hidden = true; artFallback.hidden = false; });

  function tickBar() {
    if (!media || seeking) return;
    if (media.durMs > 0) {
      const p = Math.min(media.durMs, media.posMs + (media.playing ? performance.now() - at : 0));
      fill.style.width = (p / media.durMs) * 100 + '%';
      pos.textContent = fmt(p);
    } else { fill.style.width = '0'; pos.textContent = ''; }
  }

  async function poll() {
    try {
      const s = await api('/api/desk/state');
      if (!alive) return;
      media = s.media || null;
      at = performance.now();
      if (s.audio && !volDragging) { vol.value = s.audio.volume; paintVol(s.audio.volume); vol.disabled = s.audio.canControl === false; }
      paint();
    } catch { /* the Live page shows its own connection problems */ }
  }
  poll();
  const pollTimer = setInterval(() => { if (!document.hidden) poll(); }, 2000);
  const barTimer = setInterval(tickBar, 500);

  return { el, stop() { alive = false; clearInterval(pollTimer); clearInterval(barTimer); } };
}
