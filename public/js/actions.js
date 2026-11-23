// The things you can do to the laptop from anywhere in the app. Shared by the command bar, the Quick actions flyout and the menus.
import { api, toast } from './lib.js';
import { live } from './state.js';

const laptop = () => live.system?.hostname || 'Laptop';

export async function screenOff() {
  await api('/api/screen-off', {});
  toast(`${laptop()}'s screen is off. Move its mouse to wake it.`);
}

export async function lockLaptop() {
  await api('/api/lock', {});
  toast(`${laptop()} is locked`);
}

export async function signOut() {
  await api('/api/auth/logout', {});
  window.dispatchEvent(new Event('tether:signedout'));
}

/** Copies text to the laptop's clipboard. Returns the number of characters sent. */
export async function sendClipboardText(text) {
  const r = await api('/api/clipboard', { text });
  toast(`Sent ${r.length.toLocaleString()} character${r.length === 1 ? '' : 's'} to ${laptop()}. Paste with Ctrl+V.`);
  return r.length;
}
