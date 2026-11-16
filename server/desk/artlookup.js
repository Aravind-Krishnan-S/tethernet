// Album covers for players that give Windows none (Apple Music for Windows sends an empty thumbnail). The song and artist
// are looked up in Apple's public iTunes Search service and the cover is fetched from Apple's image host. Only the song
// title and artist leave this PC, nothing else, and only while a song plays with no cover of its own. Turn it off with
// TETHER_NO_ART_LOOKUP=1.
const SEARCH = 'https://itunes.apple.com/search';
const MAX_BYTES = 3 * 1024 * 1024;
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Apple Music reports the artist as "Artist — Album": split it. */
export function splitTrack(m) {
  const title = String(m?.title || '').replace(/\s+/g, ' ').trim();
  const [artists, ...rest] = String(m?.artist || '').split(' — ');
  return { title, artists: (artists || '').trim(), album: (m?.album || rest.join(' — ')).trim() };
}

const cache = new Map(); // key -> { id, mime, bytes } | { none: true } | { pending: true }
let nextId = 1_000_000;  // ids from here up are looked-up covers (a player's own cover ids are small)
let current = null;      // the entry for the song playing now

/** Picks the best search result for a song, or null. */
export function pick(results, { title, artists }) {
  const t = norm(title), a = norm(artists);
  const songs = (results || []).filter((r) => r?.artworkUrl100 && /^https:\/\/[a-z0-9.-]+\.mzstatic\.com\//i.test(r.artworkUrl100));
  const score = (r) => (norm(r.trackName) === t ? 4 : norm(r.trackName).includes(t) || t.includes(norm(r.trackName)) ? 2 : 0)
    + (a && (norm(r.artistName).includes(a.slice(0, 12)) || a.includes(norm(r.artistName).slice(0, 12))) ? 2 : 0);
  const best = songs.map((r) => [score(r), r]).sort((x, y) => y[0] - x[0])[0];
  return best && best[0] >= 6 ? best[1] : null; // the title must match exactly and the artist overlap: a remix or another edition has another cover
}

/** The country stores to try: Apple's catalogue differs per country, and a song may only be in the listener's own. */
export function storefronts() {
  const region = (() => { try { return new Intl.DateTimeFormat().resolvedOptions().locale.split('-')[1] || ''; } catch { return ''; } })();
  const list = [process.env.TETHER_STOREFRONT, region, process.env.TZ?.startsWith('Asia/Kolkata') ? 'IN' : '', 'US', 'IN', 'GB']
    .map((c) => String(c || '').toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c));
  return [...new Set(list)];
}

async function search(term, country) {
  const q = new URLSearchParams({ term, entity: 'song', limit: '10', media: 'music', country });
  const res = await fetch(`${SEARCH}?${q}`, { signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' } });
  return res.ok ? (await res.json()).results || [] : [];
}

async function fetchCover(track) {
  // A short query (title and the first artist) matches far more often than the full list of artists.
  const first = track.artists.split(/\s*(?:,|&| feat\.? | ft\.? | x )\s*/i)[0];
  const term = `${track.title} ${first}`.trim();
  let hit = null;
  for (const country of storefronts()) {
    hit = pick(await search(term, country).catch(() => []), track);
    if (hit) break;
  }
  if (!hit) return null;
  const url = hit.artworkUrl100.replace(/\/\d+x\d+(bb|-\d+)?\.(jpg|png|jpeg)$/i, '/600x600bb.jpg');
  const img = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!img.ok || !/^image\//i.test(img.headers.get('content-type') || '')) return null;
  const bytes = Buffer.from(await img.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_BYTES) return null;
  return { mime: img.headers.get('content-type').split(';')[0], bytes };
}

/**
 * The look-up cover id for this media snapshot, or 0 while there is none yet. Starts the look-up in the background the
 * first time a song is seen, so this never waits for the network.
 */
export function coverId(m) {
  if (process.env.TETHER_NO_ART_LOOKUP === '1' || !m?.playing || !m.title) { current = null; return 0; }
  const track = splitTrack(m);
  const key = norm(track.title) + '|' + norm(track.artists);
  let e = cache.get(key);
  if (!e) {
    e = { pending: true };
    cache.set(key, e);
    if (cache.size > 40) cache.delete(cache.keys().next().value);
    fetchCover(track).then((r) => { Object.assign(e, r ? { id: nextId++, ...r, pending: false } : { none: true, pending: false }); }).catch(() => {
      cache.delete(key); // a network hiccup: try again next time
    });
  }
  current = e;
  return e.id || 0;
}

/** The cover of the song playing now: { mime, bytes } or null. */
export function currentCover() { return current && current.bytes ? current : null; }

/** For tests. */
export function resetForTest() { cache.clear(); current = null; }
