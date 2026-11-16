// Live lyrics (Tethernet): the line being sung is highlighted and scrolls to the middle, in time with the song. The lyrics
// come from the hub (GET /api/desk/lyrics, looked up in LRCLIB in the background). Used by the "Lyrics" widget and by the
// lyrics button on the Now playing card.
import { api, h, media } from '../main.js';
import { W } from '../registry.js';

const LEAD_MS = 250; // a line lights up a moment early: reading takes a beat

/** { el, update() }: call update() often (every 250 ms is plenty); it fetches by itself when the song changes. */
export function lyricsView() {
  const stage = h('div', 'lyr-stage');
  const note = h('div', 'lyr-note');
  const el = h('div', 'lyr', stage, note);
  let trackKey = '', data = null, lines = [], els = [], active = -2, retry = 0, retryTimer = 0, fetching = false;

  const identity = (m) => (m ? `${m.app}|${m.title}|${m.artist}|${Math.round((m.durMs || 0) / 3000)}` : '');
  const say = (text) => { note.textContent = text || ''; note.hidden = !text; };

  function build() {
    stage.replaceChildren();
    els = lines.map(([, text]) => h('div', 'lyr-l', text || '♪'));
    stage.append(...els);
    active = -2;
    stage.style.transform = 'translateY(0)';
  }

  async function load(m) {
    if (fetching) return;
    fetching = true;
    const mine = trackKey;
    try {
      const d = await api('/lyrics', 'GET', 9000);
      if (mine !== trackKey) return; // the song changed while asking
      data = d;
      if (d.state === 'ready') { lines = d.lines || []; build(); say(''); retry = 0; }
      else if (d.state === 'loading') { lines = []; build(); say('Finding lyrics…'); if (retry++ < 12) retryTimer = setTimeout(() => { fetching = false; load(m); }, 1500); }
      else if (d.state === 'off') { lines = []; build(); say('Lyrics are turned off on the PC.'); }
      else { lines = []; build(); say('No lyrics found for this song.'); }
    } catch { if (mine === trackKey) say('Lyrics are unavailable right now.'); }
    finally { fetching = false; }
  }

  function position() {
    if (!media) return 0;
    return (media.posMs || 0) + (media.playing ? performance.now() - media.at : 0);
  }

  function update() {
    const k = identity(media);
    if (k !== trackKey) {
      trackKey = k; data = null; lines = []; retry = 0; clearTimeout(retryTimer); fetching = false;
      build();
      if (!media) { say('Nothing playing'); return; }
      say('Finding lyrics…');
      load(media);
      return;
    }
    if (!els.length || !data || data.state !== 'ready') return;
    if (!data.synced) { // plain lyrics have no times: just show them from the top
      if (active !== -1) { active = -1; for (const e of els) e.classList.add('plain'); stage.style.transform = 'translateY(0)'; }
      return;
    }
    const p = position() + LEAD_MS;
    let i = -1;
    for (let j = 0; j < lines.length && lines[j][0] <= p; j++) i = j;
    if (i === active) return;
    active = i;
    els.forEach((e, j) => { e.classList.toggle('on', j === i); e.classList.toggle('past', j < i); e.classList.toggle('next', j === i + 1 || j === i + 2); });
    const cur = els[Math.max(0, i)];
    if (cur) stage.style.transform = `translateY(${Math.round(el.clientHeight / 2 - (cur.offsetTop + cur.offsetHeight / 2))}px)`;
  }

  return { el, update };
}

W.lyrics = {
  needs: ['state', 'fast'],
  create(box) {
    box.classList.add('w-lyrics');
    const view = lyricsView();
    box.append(view.el);
    return { update: () => view.update() };
  },
};
