// Live lyrics for the desk: the song playing now is looked up in LRCLIB (lrclib.net, a free open lyrics database that needs
// no account) by title, artist and length. Time-synced lyrics are used when there are any, so the panel can highlight the
// current line; otherwise plain lyrics. Only the song title, first artist and length leave this PC, and only while a
// song plays. Turn it off with TETHER_NO_LYRICS=1.
const SEARCH = 'https://lrclib.net/api/search';
const UA = 'Tethernet (desk panel lyrics)';
const norm = (s) => String(s || '').toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, '');

/** Apple Music reports the artist as "Artist — Album"; other players just the artist. */
export function splitTrack(m) {
  const title = String(m?.title || '').replace(/\s+/g, ' ').trim();
  const artists = String(m?.artist || '').split(' — ')[0].trim();
  const first = artists.split(/\s*(?:,|&| feat\.? | ft\.? | x )\s*/i)[0].trim();
  return { title, artists, first };
}

/** "[01:23.45] text" lines (a line may carry several stamps) -> [[ms, text], ...] sorted by time. */
export function parseLrc(lrc) {
  const out = [];
  for (const line of String(lrc || '').split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const text = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const s of stamps) {
      const frac = s[3] ? Number(s[3].padEnd(3, '0').slice(0, 3)) : 0;
      out.push([(Number(s[1]) * 60 + Number(s[2])) * 1000 + frac, text]);
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** The best search result for this song: the same title, the closest length, synced lyrics preferred. */
export function pick(results, track, durMs) {
  const t = norm(track.title), a = norm(track.first);
  const score = (r) => {
    if (r.instrumental) return -1;
    let s = 0;
    const rt = norm(r.trackName);
    s += rt === t ? 40 : rt.includes(t) || t.includes(rt) ? 20 : 0;
    const ra = norm(r.artistName);
    s += a && (ra.includes(a) || a.includes(ra)) ? 20 : 0;
    if (durMs > 0 && r.duration > 0) { const d = Math.abs(r.duration * 1000 - durMs); s += d < 2000 ? 25 : d < 5000 ? 15 : d < 10000 ? 5 : -10; }
    if (r.syncedLyrics) s += 15; else if (r.plainLyrics) s += 5;
    return s;
  };
  const best = (results || []).map((r) => [score(r), r]).sort((x, y) => y[0] - x[0])[0];
  return best && best[0] >= 40 ? best[1] : null; // at least the title must match
}

async function fetchLyrics(track, durMs) {
  const q = new URLSearchParams({ track_name: track.title, artist_name: track.first });
  const res = await fetch(`${SEARCH}?${q}`, { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json', 'User-Agent': UA } });
  if (!res.ok) throw new Error(`LRCLIB ${res.status}`);
  const hit = pick(await res.json(), track, durMs);
  if (!hit) return { state: 'none' };
  const lines = hit.syncedLyrics ? parseLrc(hit.syncedLyrics) : [];
  if (lines.length) return { state: 'ready', synced: true, lines };
  const plain = String(hit.plainLyrics || '').split(/\r?\n/).map((l) => l.trim());
  return plain.some(Boolean) ? { state: 'ready', synced: false, lines: plain.map((l) => [null, l]) } : { state: 'none' };
}

const cache = new Map(); // key -> { state, synced, lines } ('loading' while the request runs)

/**
 * What to show for this media snapshot: { state: 'off' | 'none' | 'loading' | 'ready', key, synced, lines }.
 * Never waits for the network: the first call starts the look-up and answers 'loading'.
 */
export function get(m) {
  if (process.env.TETHER_NO_LYRICS === '1') return { state: 'off' };
  if (!m?.title || m.app === 'Internet Radio') return { state: 'none' };
  const track = splitTrack(m);
  const key = `${norm(track.title)}|${norm(track.first)}|${Math.round((m.durMs || 0) / 3000)}`;
  let e = cache.get(key);
  if (!e) {
    e = { state: 'loading' };
    cache.set(key, e);
    if (cache.size > 30) cache.delete(cache.keys().next().value);
    fetchLyrics(track, m.durMs || 0).then((r) => Object.assign(e, r)).catch(() => cache.delete(key)); // a network hiccup: ask again next time
  }
  return { ...e, key };
}

/** For tests. */
export function resetForTest() { cache.clear(); }
