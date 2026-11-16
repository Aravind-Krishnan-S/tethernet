// The desk's "Fans" card: this computer's fan speeds and the fan profile in one place.
// Speeds come from the local worker (the ASUS helper, LibreHardwareMonitor or hwmon); switching the profile goes
// through the same opt-in helper as Tethernet's Live page (server/power.js), so nothing new can change a fan.
import { audit } from '../security.js';
import * as hub from '../hub.js';
import * as power from '../power.js';
import { widgets } from './config.js';
import { httpError } from './util.js';

const ORDER = ['silent', 'balanced', 'turbo', 'manual']; // quiet to fast; the firmware calls the second one "Performance"; Manual is the profile set up in Armoury Crate

/** The card may switch the profile unless every Fans card on an enabled page turned that off. */
const switchAllowed = () => widgets(undefined, true).some((w) => w.type === 'fans' && w.options?.profile !== false);

function snapshot() {
  const dev = hub.fans().find((d) => d.local);
  const f = dev?.fans || null;
  const st = power.fanStatus();
  return {
    fans: (f?.list || []).map((x) => ({ name: x.name, rpm: x.rpm, percent: x.percent ?? null })),
    source: f?.source ?? null,
    hint: f?.hint ?? null,
    profile: {
      available: !!st.available,       // Windows
      installed: !!st.installed,       // the helper exists
      allowed: !!st.allowed,           // fan profile control was turned on by an administrator
      current: st.current?.key || null,
      error: st.lastRequest?.error || null,
      manualLearned: !!st.manual?.learned, // Manual needs setting up once in Tethernet › Live
      control: switchAllowed(),
      modes: ORDER.map((key) => ({ key, name: power.FAN_MODES[key] })),
    },
  };
}

export const routes = [
  ['GET', /^\/fans$/, async () => snapshot()],
  ['POST', /^\/fan$/, async (req, res, m, url, ctx) => {
    const key = String(url.searchParams.get('mode') || '');
    if (!ORDER.includes(key)) throw httpError(400, 'Unknown fan profile.');
    if (!switchAllowed()) throw httpError(403, 'Switching the fan profile is turned off in the Fans card’s settings.');
    const r = await power.setFan(key); // throws a clear message if the helper isn't allowed or doesn't answer
    audit(ctx?.client || 'session', 'desk.fan', r.fanMode, ctx?.ip);
    return { ok: true, fanMode: r.fanMode };
  }],
];
