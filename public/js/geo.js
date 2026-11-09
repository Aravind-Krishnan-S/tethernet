// Sends this device's GPS position to the laptop. Browsers only allow this on HTTPS (or localhost).
import { api, store } from './lib.js';

const EVERY_MS = 5 * 60_000;
let timer = null;

export const geoAvailable = () => 'geolocation' in navigator && window.isSecureContext;

export function shareOnce({ prompt = false } = {}) {
  return new Promise((resolve, reject) => {
    if (!geoAvailable()) return reject(new Error('Location needs a secure (HTTPS) connection. Open Tethernet through its tailscale serve address.'));
    navigator.geolocation.getCurrentPosition(async (pos) => {
      try {
        const { latitude: lat, longitude: lon, accuracy } = pos.coords;
        resolve(await api('/api/location', { lat, lon, accuracy }));
      } catch (e) { reject(e); }
    }, (err) => {
      const msg = err.code === err.PERMISSION_DENIED
        ? 'Location permission is off for this site. Turn it on in the browser’s site settings, then try again.'
        : 'Couldn’t get a location fix. Try again near a window or with Wi-Fi on.';
      if (!prompt && err.code === err.PERMISSION_DENIED) store.set('autoShare', false);
      reject(new Error(msg));
    }, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 });
  });
}

export function autoShareEnabled() {
  return store.get('autoShare', false);
}

export function setAutoShare(on) {
  store.set('autoShare', on);
  on ? startAutoShare() : stopAutoShare();
}

export function startAutoShare() {
  if (!autoShareEnabled() || !geoAvailable() || timer) return;
  const tick = () => { if (document.visibilityState === 'visible') shareOnce().catch(() => {}); };
  tick();
  timer = setInterval(tick, EVERY_MS);
}

export function stopAutoShare() {
  clearInterval(timer);
  timer = null;
}
