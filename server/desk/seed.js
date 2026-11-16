// Tethernet adaptation: until the desk is customised, its weather follows where this computer is (Tethernet's own
// location data) instead of PhoneBox's default city.
import { getSetting } from '../db.js';
import { selfDevice } from '../tailscale.js';
import { devicesWithLocations } from '../location.js';
import * as config from './config.js';

const DEFAULT_CITY = 'Tallinn';

export async function seedWeather() {
  if (getSetting('desk.config', null) != null) return; // the user (or an earlier seed) has saved a config: leave it
  const c = config.get();
  if (c.weather?.city !== DEFAULT_CITY) return;
  const self = await selfDevice().catch(() => null);
  if (!self) return;
  const dev = (await devicesWithLocations().catch(() => null))?.devices?.find((d) => d.id === self.id);
  const loc = dev?.location;
  if (!loc || loc.source === 'relay') return; // a relay city is too far off to be the weather
  const city = loc.label && !/location|approximate|relay/i.test(loc.label) ? loc.label : 'Here';
  config.save({ ...c, weather: { city, lat: Math.round(loc.lat * 1000) / 1000, lon: Math.round(loc.lon * 1000) / 1000 } });
}
