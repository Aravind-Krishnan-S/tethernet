// Battery levels of wireless devices (headphones, mice, keyboards, controllers) for the Device batteries widget, as
// PhoneBox's BatteryMonitor.cs: the Bluetooth battery property on Windows (native helper, SetupAPI), UPower on
// Linux; read at most once a minute. macOS reports none here.
import * as native from '../native/index.js';

let devices = [];
let readAt = 0;
let reading = null;

/** Guesses the kind of device from its name (for the icon). */
export function kindOf(name) {
  const n = String(name).toLowerCase();
  if (/buds|airpods|headphone|headset|earbud|earphone|\bwh-|\bwf-|jabra|bose|beats|sennheiser|soundcore|\bqc\d|xm\d|arctis|hyperx cloud/.test(n)) return 'headphones';
  if (/mouse|mx master|mx anywhere|pebble|trackball|trackpad|\bm\d{3}\b|g\d{3} /.test(n)) return 'mouse';
  if (/keyboard|keys|\bk\d{3}\b|slim|craft|magic keyboard/.test(n)) return 'keyboard';
  if (/controller|gamepad|xbox|dualsense|dualshock|joy-con|8bitdo/.test(n)) return 'controller';
  if (/pencil|stylus|pen\b/.test(n)) return 'pen';
  return 'other';
}

async function read() {
  if (!native.available || process.platform === 'darwin') { devices = []; return; }
  const list = await native.call('battery.list', {}, 15_000).catch(() => null);
  if (!Array.isArray(list)) return;
  devices = list.map((d) => ({ name: d.name, level: d.level, kind: d.kind || kindOf(d.name), charging: d.charging ?? null }))
    .sort((a, b) => (a.kind === 'laptop' ? 1 : 0) - (b.kind === 'laptop' ? 1 : 0) || a.name.localeCompare(b.name));
}

export async function snapshot() {
  if (Date.now() - readAt > 60_000) {
    readAt = Date.now();
    reading ??= read().finally(() => { reading = null; });
  }
  // the first answer waits a little for the first read; later ones never wait
  if (reading && !devices.length) await Promise.race([reading, new Promise((r) => setTimeout(r, 3000))]);
  return devices;
}

export const routes = [
  ['GET', /^\/batteries$/, async () => ({ devices: await snapshot() })],
];
