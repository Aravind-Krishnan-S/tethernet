import { execFile } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { db, getSetting, setSetting } from './db.js';
import { PS_DIR } from './config.js';
import { status } from './tailscale.js';

// Most precise first. A device's best location is the most precise source it has.
export const SOURCES = {
  gps: { label: 'GPS from browser', precision: 0 },
  windows: { label: 'Windows Location', precision: 1 },
  ip: { label: 'Approximate, by IP', precision: 2 },
  relay: { label: 'Nearest Tailscale relay', precision: 3 },
};

// Tailscale DERP relay regions, for devices with no better signal. City-level guess at best.
const DERP = {
  ams: ['Amsterdam', 52.37, 4.9], blr: ['Bengaluru', 12.97, 77.59], dbi: ['Dubai', 25.2, 55.27], den: ['Denver', 39.74, -104.99],
  dfw: ['Dallas', 32.78, -96.8], fra: ['Frankfurt', 50.11, 8.68], hkg: ['Hong Kong', 22.32, 114.17], hnl: ['Honolulu', 21.31, -157.86],
  jnb: ['Johannesburg', -26.2, 28.05], lax: ['Los Angeles', 34.05, -118.24], lhr: ['London', 51.51, -0.13], mad: ['Madrid', 40.42, -3.7],
  mia: ['Miami', 25.76, -80.19], nai: ['Nairobi', -1.29, 36.82], nue: ['Nuremberg', 49.45, 11.08], nyc: ['New York', 40.71, -74.01],
  ord: ['Chicago', 41.88, -87.63], par: ['Paris', 48.86, 2.35], sao: ['São Paulo', -23.55, -46.63], sea: ['Seattle', 47.61, -122.33],
  sfo: ['San Francisco', 37.77, -122.42], sin: ['Singapore', 1.35, 103.82], syd: ['Sydney', -33.87, 151.21], tok: ['Tokyo', 35.68, 139.69],
  tor: ['Toronto', 43.65, -79.38], waw: ['Warsaw', 52.23, 21.01], hel: ['Helsinki', 60.17, 24.94], ash: ['Ashburn', 39.04, -77.49],
};

const insert = db.prepare('INSERT INTO locations VALUES (?, ?, ?, ?, ?, ?, ?)');
const latestBySource = db.prepare(`
  SELECT l.* FROM locations l
  JOIN (SELECT device, source, MAX(ts) ts FROM locations GROUP BY device, source) m
    ON m.device = l.device AND m.source = l.source AND m.ts = l.ts
`);

export function report(deviceId, { lat, lon, accuracy = null, label = null }, source) {
  lat = Number(lat); lon = Number(lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw Object.assign(new Error('Location coordinates are out of range.'), { status: 400 });
  }
  insert.run(deviceId, Date.now(), lat, lon, Number.isFinite(Number(accuracy)) ? Number(accuracy) : null, source, label);
}

export async function devicesWithLocations() {
  const st = await status();
  const rows = latestBySource.all();
  const byDevice = new Map();
  for (const r of rows) {
    if (!byDevice.has(r.device)) byDevice.set(r.device, []);
    byDevice.get(r.device).push({ source: r.source, ts: r.ts, lat: r.lat, lon: r.lon, accuracy: r.accuracy, label: r.label });
  }
  const devices = st.devices.map((d) => {
    const locs = byDevice.get(d.id) || [];
    const relay = d.relay && DERP[d.relay];
    if (relay) locs.push({ source: 'relay', ts: null, lat: relay[1], lon: relay[2], accuracy: 300_000, label: `${relay[0]} relay` });
    locs.sort((a, b) => SOURCES[a.source].precision - SOURCES[b.source].precision);
    return { ...d, locations: locs, location: locs[0] || null };
  });
  return { ...st, devices, windowsLocation: getSetting('windowsLocationStatus', null) };
}

// --- Laptop's own location via Windows Location Services ---

export function refreshWindowsLocation(selfId) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(PS_DIR, 'location.ps1')],
      { windowsHide: true, timeout: 45_000 }, (err, stdout) => {
        let res = { status: 'Error', permission: 'Unknown' };
        if (!err) { try { res = JSON.parse(stdout.trim()); } catch {} }
        setSetting('windowsLocationStatus', { status: res.status, permission: res.permission, ts: Date.now() });
        if (selfId && Number.isFinite(res.lat)) report(selfId, res, 'windows');
        resolve(res);
      });
  });
}

// --- Approximate location by public IP (ip-api.com, free tier, HTTP only) ---

const IP_CACHE_MS = 12 * 3_600_000;
const geoGet = db.prepare('SELECT * FROM ipgeo WHERE ip = ?');
const geoSet = db.prepare('INSERT OR REPLACE INTO ipgeo VALUES (?, ?, ?)');

function isPublic(ip) {
  if (!net.isIP(ip)) return false;
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return !(a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254));
  }
  return !/^(fe80|fc|fd|::1)/i.test(ip);
}

function hostOf(addr) {
  const m = /^\[?([^\]]+?)\]?:\d+$/.exec(addr || '');
  return m ? m[1] : null;
}

async function geolocate(ip) {
  const cached = geoGet.get(ip ?? 'self');
  if (cached && Date.now() - cached.ts < IP_CACHE_MS) return JSON.parse(cached.data);
  const url = `http://ip-api.com/json/${ip ? encodeURIComponent(ip) : ''}?fields=status,lat,lon,city,regionName,country,query`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const data = await res.json();
  if (data.status !== 'success') return null;
  geoSet.run(ip ?? 'self', Date.now(), JSON.stringify(data));
  return data;
}

export async function refreshIpLocations() {
  if (!getSetting('ipGeo', false)) return; // off unless the owner turns it on: it sends public IPs to ip-api.com over plain HTTP
  const st = await status({ fresh: true });
  for (const d of st.devices) {
    try {
      let ip;
      if (d.self) ip = null; // ip-api geolocates the caller: that's this laptop's public IP
      else {
        // Only known while there is a direct connection to the peer.
        ip = [d.curAddr, ...d.addrs].map(hostOf).find((h) => h && isPublic(h));
        if (!ip) continue;
      }
      const g = await geolocate(ip);
      if (!g) continue;
      const label = [g.city, g.regionName, g.country].filter(Boolean).join(', ');
      const last = db.prepare("SELECT lat, lon, ts FROM locations WHERE device = ? AND source = 'ip' ORDER BY ts DESC LIMIT 1").get(d.id);
      if (last && last.lat === g.lat && last.lon === g.lon && Date.now() - last.ts < IP_CACHE_MS) continue;
      report(d.id, { lat: g.lat, lon: g.lon, accuracy: 25_000, label }, 'ip');
    } catch (e) {
      console.error('ip geolocation failed for', d.name, e.message);
    }
  }
}
