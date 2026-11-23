// Which kind of device this is, so the app can dress like it belongs there.
//
//   data-platform = windows | android | other      (from the user agent; never changes while the page is open)
//   data-skin     = fluent | material | neutral    (what the page actually wears: a phone-sized window is Material wherever it
//                                                   runs, a wide Windows window is Fluent, a wide Android tablet is Material)
//   data-narrow   = true | false                   (phone-sized layout: top app bar and navigation bar instead of the side pane)
//
// Settings > Appearance can force a style (store "skin": auto | windows | material | neutral); "?platform=android" in the address
// does the same for one visit, which is handy for looking at the other skins on a computer.
import { store } from './lib.js';

export const NARROW_QUERY = '(max-width: 860px)';

export function detectPlatform(ua = navigator.userAgent || '') {
  if (/Android/i.test(ua)) return 'android';
  if (/Windows NT/i.test(ua)) return 'windows';
  return 'other';
}

let forced = null;
try { forced = new URLSearchParams(location.search).get('platform'); } catch { /* no address bar */ }

export function chosenSkin() {
  const pick = forced || store.get('skin', 'auto');
  return ['windows', 'android', 'material', 'neutral', 'other'].includes(pick) ? pick : 'auto';
}

export function currentSkin() {
  const platform = detectPlatform();
  const pick = chosenSkin();
  const narrow = matchMedia(NARROW_QUERY).matches;
  let wear = pick === 'auto' ? platform : pick === 'material' ? 'android' : pick === 'other' ? 'other' : pick;
  if (wear !== 'windows' && wear !== 'android') wear = 'other';
  const skin = narrow ? 'material' : wear === 'windows' ? 'fluent' : wear === 'android' ? 'material' : 'neutral';
  return { platform, skin, narrow };
}

export function applyPlatform() {
  const root = document.documentElement;
  const { platform, skin, narrow } = currentSkin();
  root.dataset.platform = platform;
  root.dataset.skin = skin;
  root.dataset.narrow = String(narrow);
  return { platform, skin, narrow };
}

/** Sets the attributes now and keeps them right when the window is resized across the phone breakpoint. */
export function watchPlatform(onChange) {
  applyPlatform();
  const mq = matchMedia(NARROW_QUERY);
  const again = () => { applyPlatform(); onChange?.(currentSkin()); };
  mq.addEventListener('change', again);
  window.addEventListener('tether:skin', again);
  return () => { mq.removeEventListener('change', again); window.removeEventListener('tether:skin', again); };
}
