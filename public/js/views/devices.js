/* global L */
import { h, icon, clear, api, toast, busy, ago, distance, bytes, copyText, osIcon, osName, initials, store } from '../lib.js';
import { createAccountPanel } from './tsaccount.js';
import { geoAvailable, shareOnce, autoShareEnabled, setAutoShare } from '../geo.js';

const SOURCE = {
  gps: 'GPS',
  windows: 'Windows Location',
  ip: 'Approximate (IP)',
  relay: 'Nearest relay',
};

let leafletLoaded = null;
function loadLeaflet() {
  if (!leafletLoaded) {
    document.head.append(h('link', { rel: 'stylesheet', href: '/vendor/leaflet.css' }));
    leafletLoaded = new Promise((resolve, reject) => {
      const s = h('script', { src: '/vendor/leaflet.js' });
      s.onload = resolve; s.onerror = () => reject(new Error('Map library failed to load'));
      document.head.append(s);
    });
  }
  return leafletLoaded;
}

// Two letters so "ak" and "ars" don't both become "A" on the map.
function pinLabel(name) {
  const words = String(name).trim().split(/[\s_-]+/).filter(Boolean);
  const raw = words.length > 1 ? initials(name) : String(name).replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2);
  return raw.toUpperCase().replace(/[<>&"]/g, '');
}

const isDark = () => document.documentElement.dataset.theme === 'dark'
  || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);

export function mount(main) {
  const account = createAccountPanel();
  let data = null;
  let alive = true;
  let map = null, tiles = null, layer = null;
  const open = new Set(store.get('devOpen', []));
  let mode = store.get('devMode', 'list'); // phone only

  const refreshBtn = h('button', { class: 'btn' }, icon('refresh-cw'), 'Refresh locations');
  refreshBtn.onclick = busy(refreshBtn, async () => {
    await api('/api/location/refresh', {});
    data = await api('/api/devices');
    render();
    toast('Locations updated');
  });

  const modeSeg = h('div', { class: 'seg dev-mode', role: 'group', 'aria-label': 'Show devices as' });
  const modeBtns = [['list', 'List', 'list'], ['map', 'Map', 'map']].map(([k, label, ic]) => h('button', {
    'aria-pressed': String(k === mode), onclick: () => { mode = k; store.set('devMode', k); applyMode(); },
  }, label));
  modeSeg.append(...modeBtns);

  const shareBox = h('div');
  const listEl = h('div');
  const listPanel = h('section', { class: 'panel dev-list', 'aria-label': 'Devices' }, listEl);
  const mapEl = h('div', { class: 'map', role: 'region', 'aria-label': 'Device map' });
  const mapPanel = h('section', { class: 'panel dev-map' }, mapEl);
  const sub = h('div', { class: 'sub' });

  const view = h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'Devices'), sub), h('div', { class: 'actions' }, modeSeg, refreshBtn)),
    account.el, shareBox,
    h('div', { class: 'dev-layout' }, listPanel, mapPanel));
  main.append(view);

  const mq = matchMedia('(max-width: 860px)');
  function applyMode() {
    const phone = mq.matches;
    modeSeg.hidden = !phone;
    modeBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['list', 'map'][i] === mode)));
    listPanel.hidden = phone && mode !== 'list';
    mapPanel.hidden = phone && mode !== 'map';
    if (!mapPanel.hidden) requestAnimationFrame(() => { map?.invalidateSize(); fitAll(); });
  }
  mq.addEventListener('change', applyMode);
  applyMode();

  async function load() {
    try { data = await api('/api/devices'); }
    catch (e) { clear(listEl, h('div', { class: 'empty' }, icon('circle-alert', 'lg'), h('strong', null, 'Couldn’t load devices'), h('p', null, e.message))); return; }
    if (alive) render();
  }

  function render() {
    const online = data.devices.filter((d) => d.online).length;
    clear(sub, h('span', null, data.ok ? `${data.devices.length} devices on ${data.tailnet || 'your tailnet'} · ${online} online` : (data.error || `Tailscale is ${data.state}`)));
    renderShare();
    renderList();
    renderMap();
  }

  let shareKey = null;
  function renderShare() {
    const you = data.devices.find((d) => d.id === data.you);
    const gps = you?.locations.find((l) => l.source === 'gps');
    // Re-render only when something shown here changed, so a tap on the switch isn't lost to a refresh.
    const key = JSON.stringify([you?.id, you?.name, gps?.ts, geoAvailable()]);
    if (key === shareKey) return;
    shareKey = key;
    if (!you) { shareBox.replaceChildren(); return; }
    if (!geoAvailable()) {
      clear(shareBox, h('div', { class: 'notice' }, icon('navigation'), h('div', { class: 'grow' },
        h('span', null, h('strong', null, `Share ${you.name}’s GPS location? `), 'Browsers only allow location over HTTPS. Open Tethernet at its ',
          h('code', { class: 'mono' }, `https://${data.devices.find((d) => d.self)?.dnsName || 'laptop.ts.net'}`), ' address (set up with tailscale serve) and try again here. ', h('a', { href: '#/setup' }, 'Show me how')))));
      return;
    }
    const auto = h('input', { type: 'checkbox', checked: autoShareEnabled(), onchange: () => setAutoShare(auto.checked) });
    const btn = h('button', { class: 'btn sm primary' }, icon('locate-fixed', 'sm'), gps ? 'Update now' : 'Share location');
    btn.onclick = busy(btn, async () => { await shareOnce({ prompt: true }); toast(`${you.name}’s location shared`); await load(); });
    clear(shareBox, h('div', { class: 'notice' }, icon('navigation'), h('div', { class: 'grow' },
      h('span', null, h('strong', null, `You’re on ${you.name}. `),
        gps ? `Its GPS location was shared ${ago(gps.ts)}.` : 'Share its GPS location to put it on the map precisely.'),
      h('div', { style: { display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' } },
        btn,
        h('label', { class: 'switch' }, auto, 'Keep sharing while Tethernet is open')),
      String(you.os).toLowerCase() === 'ios' && h('span', { class: 'muted', style: { fontSize: '13px' } }, 'iPhone updates only while this page is open — iOS doesn’t let websites track in the background.'))));
  }

  function renderList() {
    const devices = [...data.devices].sort((a, b) => (b.self - a.self) || (b.online - a.online) || a.name.localeCompare(b.name));
    if (!devices.length) {
      clear(listEl, h('div', { class: 'empty' }, icon('radio-tower', 'lg'), h('strong', null, 'No devices found'), h('p', null, data.error || 'Sign this laptop in to Tailscale and its devices show up here.')));
      return;
    }
    clear(listEl, devices.map((d) => {
      const isOpen = open.has(d.id);
      const loc = d.location;
      const row = h('button', { class: 'device-row', 'aria-expanded': String(isOpen), onclick: () => toggle(d.id) },
        h('span', { class: 'dev-icon' }, icon(osIcon(d.os)), h('span', { class: `dot ${d.online ? 'on' : 'off'}` })),
        h('span', { class: 'dev-main' },
          h('span', { class: 'dev-title' }, d.name,
            // "Hub" is a fact about the device; "This device" depends on who is looking.
            d.self && h('span', { class: 'badge', title: 'This computer runs Tethernet and the hub' }, 'Hub'),
            d.id === data.you && h('span', { class: 'badge' }, 'This device')),
          h('span', { class: 'dev-meta' },
            h('span', null, d.online ? 'Online' : `Last seen ${ago(d.lastSeen)}`),
            h('span', { class: 'mono' }, d.ips.find((ip) => ip.includes('.'))),
            h('span', null, osName(d.os))),
          h('span', { class: 'dev-meta' }, icon('map-pin', 'sm'), loc ? locLine(loc) : 'Location unknown')),
        icon(isOpen ? 'chevron-up' : 'chevron-down', 'sm muted'));
      return h('div', { class: 'device' }, row, isOpen && detail(d));
    }));
  }

  // Directions only make sense when the position is precise AND recent: a phone that last reported
  // a rough or hours-old fix would send someone to the wrong place.
  const ACCURATE_M = 100;
  const FRESH_MS = 30 * 60_000;
  function accurate(l) {
    return !!l && (l.source === 'gps' || l.source === 'windows') && Number.isFinite(l.accuracy) && l.accuracy <= ACCURATE_M && l.ts && Date.now() - l.ts <= FRESH_MS;
  }
  function whyNoDirections(l) {
    if (!l) return 'No location yet.';
    if (l.source === 'ip' || l.source === 'relay') return 'Its location is only approximate (city level).';
    if (!Number.isFinite(l.accuracy) || l.accuracy > ACCURATE_M) return `Its location isn’t accurate enough (${distance(l.accuracy)}; directions need ${ACCURATE_M} m or better).`;
    return 'Its last location is more than 30 minutes old.';
  }
  const prefersApple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
  const mapLinks = (l) => {
    const ll = `${l.lat.toFixed(6)},${l.lon.toFixed(6)}`;
    const google = h('a', { class: 'btn sm', href: `https://www.google.com/maps/dir/?api=1&destination=${ll}&travelmode=driving`, target: '_blank', rel: 'noopener noreferrer' }, icon('navigation', 'sm'), 'Google Maps');
    const apple = h('a', { class: 'btn sm', href: `https://maps.apple.com/?daddr=${ll}&dirflg=d`, target: '_blank', rel: 'noopener noreferrer' }, icon('navigation', 'sm'), 'Apple Maps');
    return prefersApple ? [apple, google] : [google, apple];
  };

  function locLine(l) {
    const parts = [l.label, SOURCE[l.source]];
    if (!l.label && l.accuracy) parts.push(distance(l.accuracy));
    if (l.ts) parts.push(ago(l.ts));
    return parts.filter(Boolean).join(' · ');
  }

  function detail(d) {
    const ip4 = d.ips.find((ip) => ip.includes('.'));
    const copyBtn = (v) => h('button', { class: 'copy', 'aria-label': `Copy ${v}`, onclick: () => copyText(v) }, icon('copy', 'sm'));
    const acts = h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } });
    if (d.location) acts.append(h('button', { class: 'btn sm', onclick: () => focusOn(d) }, icon('map', 'sm'), 'Show on map'));
    if (accurate(d.location)) acts.append(h('span', { class: 'dir-group', role: 'group', 'aria-label': `Directions to ${d.name}` }, h('span', { class: 'dir-label' }, 'Directions in'), ...mapLinks(d.location)));
    else if (d.location) acts.append(h('span', { class: 'muted', style: { fontSize: '13px' } }, `No directions: ${whyNoDirections(d.location)}`));
    if (d.self) {
      const lock = h('button', { class: 'btn sm' }, icon('lock', 'sm'), 'Lock');
      lock.onclick = busy(lock, async () => { await api('/api/lock', {}); toast(`${d.name} is locked`); });
      acts.append(lock);
    }
    return h('div', { class: 'dev-detail' },
      h('dl', { class: 'kv' },
        h('dt', null, 'Tailscale IP'), h('dd', null, h('span', { class: 'mono' }, ip4), copyBtn(ip4)),
        d.ips[1] && [h('dt', null, 'IPv6'), h('dd', null, h('span', { class: 'mono' }, d.ips[1]), copyBtn(d.ips[1]))],
        h('dt', null, 'Name'), h('dd', null, h('span', { class: 'mono' }, d.dnsName), copyBtn(d.dnsName)),
        h('dt', null, 'System'), h('dd', null, osName(d.os)),
        !d.self && [h('dt', null, 'Connection'), h('dd', null, d.curAddr ? 'Direct' : d.relay ? `Through ${d.relay.toUpperCase()} relay` : '—')],
        !d.self && (d.rxBytes || d.txBytes) && [h('dt', null, 'Traffic'), h('dd', null, `${bytes(d.rxBytes)} in · ${bytes(d.txBytes)} out`)],
        d.keyExpiry && [h('dt', null, 'Key expires'), h('dd', null, new Date(d.keyExpiry).toLocaleDateString())],
      ),
      d.locations.length > 0 && h('div', { class: 'loc-src' },
        h('strong', { style: { fontSize: '13px' } }, 'Location sources'),
        d.locations.map((l) => h('div', null, h('b', null, SOURCE[l.source]),
          h('span', null, l.label || `${l.lat.toFixed(4)}, ${l.lon.toFixed(4)}`),
          h('span', { class: 'muted' }, [l.accuracy && distance(l.accuracy), l.ts && ago(l.ts)].filter(Boolean).join(' · '))))),
      d.self && data.windowsLocation && data.windowsLocation.status !== 'Ready' && h('div', { class: 'notice' }, icon('circle-alert', 'sm'),
        h('span', null, `Windows Location isn’t giving a fix (${data.windowsLocation.status}). Turn on Settings › Privacy & security › Location, including “Let desktop apps access your location”.`)),
      acts);
  }

  function toggle(id) {
    open.has(id) ? open.delete(id) : open.add(id);
    store.set('devOpen', [...open]);
    renderList();
  }

  // ---- map ----
  const markers = new Map();
  let mapKey = null;
  async function renderMap() {
    try { await loadLeaflet(); } catch (e) { clear(mapEl, h('div', { class: 'empty' }, h('p', null, e.message))); return; }
    if (!alive) return;
    if (!map) {
      map = L.map(mapEl, { zoomControl: true, attributionControl: true, worldCopyJump: true }).setView([20, 0], 2);
      setTiles();
    }
    // Rebuilding markers closes any open popup, so only do it when a pin would actually change.
    const key = JSON.stringify(data.devices.map((d) => [d.id, d.online, d.lastSeen, d.location && [d.location.lat, d.location.lon, d.location.source, d.location.ts]]));
    if (key === mapKey) return;
    mapKey = key;
    layer?.remove();
    layer = L.layerGroup().addTo(map);
    markers.clear();
    for (const d of data.devices) {
      const l = d.location;
      if (!l) continue;
      const precise = l.source === 'gps' || l.source === 'windows';
      if (l.accuracy && l.accuracy < 200_000) {
        L.circle([l.lat, l.lon], { radius: l.accuracy, color: precise ? '#2a78d6' : '#898781', weight: 1, opacity: 0.6, fillOpacity: precise ? 0.12 : 0.06, dashArray: precise ? null : '4 4', interactive: false }).addTo(layer);
      }
      const cls = `pin${d.online ? '' : ' off'}${d.id === data.you && !d.self ? ' you' : ''}`;
      const m = L.marker([l.lat, l.lon], {
        icon: L.divIcon({ className: '', html: `<div class="${cls}">${pinLabel(d.name)}</div>`, iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -18] }),
        title: d.name, keyboard: true, alt: d.name,
      }).addTo(layer);
      const pop = document.createElement('div');
      pop.append(h('strong', null, d.name), h('br'), h('span', null, d.online ? 'Online' : `Last seen ${ago(d.lastSeen)}`), h('br'), h('span', { class: 'muted' }, locLine(l)));
      if (accurate(l)) pop.append(h('div', { class: 'dir-pop' }, ...mapLinks(l)));
      m.bindPopup(pop);
      markers.set(d.id, m);
    }
    fitAll();
  }

  let fitted = false;
  function fitAll() {
    if (!map || mapPanel.hidden || fitted) return;
    const pts = data.devices.filter((d) => d.location).map((d) => [d.location.lat, d.location.lon]);
    if (!pts.length) return;
    fitted = true;
    if (pts.length === 1) map.setView(pts[0], 12);
    else map.fitBounds(pts, { padding: [48, 48], maxZoom: 13 });
  }

  function focusOn(d) {
    if (mq.matches) { mode = 'map'; store.set('devMode', 'map'); applyMode(); }
    requestAnimationFrame(() => {
      if (!map) { toast('The map is still loading. Try again in a moment.'); return; }
      map.invalidateSize();
      const zoom = d.location.source === 'gps' || d.location.source === 'windows' ? 15 : 10;
      map?.setView([d.location.lat, d.location.lon], zoom);
      markers.get(d.id)?.openPopup();
    });
  }

  function setTiles() {
    if (!tiles) {
      // Through the hub, which caches tiles and identifies itself as OpenStreetMap's tile policy requires.
      tiles = L.tileLayer('/tiles/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(map);
    }
    // OSM has no dark style; a tone-inverted map reads well at night.
    mapEl.classList.toggle('map-dark', isDark());
  }
  const onTheme = () => map && setTiles();
  window.addEventListener('tether:theme', onTheme);

  load();
  const timer = setInterval(load, 30_000);
  return () => { alive = false; account.destroy(); clearInterval(timer); mq.removeEventListener('change', applyMode); window.removeEventListener('tether:theme', onTheme); map?.remove(); };
}
