// Quick actions: a flyout (a card under the button on a computer, a bottom sheet on a phone) with the controls you reach for most.
// Lock, Screen off, Send clipboard, Fan profile and Power mode. Built fresh every time it opens, so it always shows the laptop's
// current state.
import { h, icon, clear, api, toast, busy, busyNow } from './lib.js';
import { live } from './state.js';
import { lockLaptop, screenOff, sendClipboardText, signOut } from './actions.js';

let open = null; // { close }

export function closeQuickActions() { open?.close(); }

export function quickActionsOpen() { return !!open; }

/** Opens (or, if already open, closes) the flyout under `anchor`. */
export function toggleQuickActions(anchor) {
  if (open) return closeQuickActions();
  const narrow = document.documentElement.dataset.narrow === 'true';
  const returnFocus = anchor || document.activeElement;
  const body = h('div', { class: 'qa-body' });
  const sheet = h('div', { class: 'flyout qa', role: 'dialog', 'aria-modal': narrow ? 'true' : 'false', 'aria-label': 'Quick actions', tabindex: '-1' },
    narrow && h('div', { class: 'sheet-handle', 'aria-hidden': 'true' }),
    h('div', { class: 'qa-head' },
      h('div', null, h('strong', null, 'Quick actions'), h('span', { class: 'muted' }, live.system?.hostname ? ` · ${live.system.hostname}` : '')),
      h('button', { class: 'btn ghost icon-only sm', type: 'button', 'aria-label': 'Close', onclick: () => closeQuickActions() }, icon('x'))),
    body);
  const scrim = h('div', { class: 'flyout-scrim', onclick: () => closeQuickActions() });
  document.body.append(scrim, sheet);

  if (!narrow && anchor) {
    const r = anchor.getBoundingClientRect();
    sheet.style.top = `${Math.round(r.bottom + 8)}px`;
    sheet.style.right = `${Math.max(12, Math.round(innerWidth - r.right))}px`;
  }
  anchor?.setAttribute('aria-expanded', 'true');

  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeQuickActions(); return; }
    if (e.key === 'Tab') { // keep focus inside the flyout
      const f = [...sheet.querySelectorAll('button:not([disabled]), a[href], textarea, select, input')].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener('keydown', onKey);
  const onRoute = () => closeQuickActions();
  window.addEventListener('hashchange', onRoute);

  open = {
    close() {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('hashchange', onRoute);
      sheet.classList.add('leaving'); scrim.classList.add('leaving');
      const gone = () => { sheet.remove(); scrim.remove(); };
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) gone(); else setTimeout(gone, 140);
      anchor?.setAttribute('aria-expanded', 'false');
      open = null;
      try { returnFocus?.focus?.(); } catch { /* the button may be gone */ }
    },
  };
  build(body);
  sheet.focus();
  return open;
}

function tile(ic, label, onClick) {
  const b = h('button', { class: 'qa-tile', type: 'button' }, h('span', { class: 'qa-ic' }, icon(ic)), h('span', { class: 'qa-lb' }, label));
  b.onclick = busy(b, onClick);
  return b;
}

function build(body) {
  // ---- three action tiles ----
  const pasteBox = h('textarea', { class: 'input', id: 'qa-clip', rows: 3, placeholder: 'Paste here', spellcheck: 'false' });
  const sendPasted = h('button', { class: 'btn primary sm', type: 'button' }, icon('send', 'sm'), 'Send');
  const paste = h('div', { class: 'qa-paste', hidden: true },
    h('label', { for: 'qa-clip' }, 'This browser won’t let Tethernet read the clipboard. Paste the text here to send it.'),
    pasteBox,
    h('div', { class: 'qa-row' }, sendPasted));
  sendPasted.onclick = busy(sendPasted, async () => {
    if (!pasteBox.value.trim()) { pasteBox.focus(); throw new Error('Paste some text first.'); }
    await sendClipboardText(pasteBox.value);
    closeQuickActions();
  });
  const clipTile = tile('clipboard-paste', 'Send clipboard', async () => {
    let text = '';
    try { text = await navigator.clipboard.readText(); }
    catch { paste.hidden = false; pasteBox.focus(); return; }
    if (!text.trim()) throw new Error('Your clipboard is empty. Copy some text first.');
    await sendClipboardText(text);
    closeQuickActions();
  });

  const tiles = h('div', { class: 'qa-tiles' },
    tile('lock', 'Lock', async () => { await lockLaptop(); closeQuickActions(); }),
    tile('monitor-off', 'Screen off', async () => { await screenOff(); closeQuickActions(); }),
    clipTile);

  // ---- fan profile and power mode (filled in once the laptop answers) ----
  const fanBox = h('div', { class: 'qa-section' }, h('div', { class: 'qa-label' }, icon('fan', 'sm'), 'Fan profile'), h('p', { class: 'muted qa-note' }, 'Loading…'));
  const powerBox = h('div', { class: 'qa-section' }, h('div', { class: 'qa-label' }, icon('gauge', 'sm'), 'Power mode'), h('p', { class: 'muted qa-note' }, 'Loading…'));

  const out = h('button', { class: 'btn ghost sm', type: 'button' }, icon('log-out', 'sm'), 'Sign out');
  out.onclick = busy(out, async () => { closeQuickActions(); await signOut(); });
  const foot = h('div', { class: 'qa-foot' },
    h('a', { class: 'btn ghost sm', href: '#/settings' }, icon('settings', 'sm'), 'Settings'), out);

  clear(body, tiles, paste, fanBox, powerBox, foot);
  load(fanBox, powerBox);
}

function segment(items, current, onPick) {
  const seg = h('div', { class: 'seg', role: 'group' });
  const paint = (name) => { for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.name === name)); };
  for (const it of items) {
    const b = h('button', { type: 'button', 'data-name': it.name, 'aria-pressed': String(it.name === current) }, it.name);
    b.onclick = (e) => busyNow(e, async () => { await onPick(it); paint(it.name); });
    seg.append(b);
  }
  return seg;
}

async function load(fanBox, powerBox) {
  let d;
  try { d = await api('/api/power'); }
  catch (e) {
    for (const box of [fanBox, powerBox]) box.querySelector('.qa-note').textContent = e.message;
    return;
  }
  const p = live.latest?.power || {};

  // Power mode: the same list the Live page offers.
  const modes = d.modes || [];
  const powerNote = powerBox.querySelector('.qa-note');
  if (modes.length) powerNote.replaceWith(segment(modes, p.mode, async (m) => { await api('/api/power/mode', { mode: m.key }); toast(`Power mode: ${m.name}`); }));
  else powerNote.textContent = 'This computer doesn’t offer power modes.';

  // Fan profile: only when fan control is installed and allowed; otherwise a way to get there.
  const fan = d.fan || {};
  const note = fanBox.querySelector('.qa-note');
  if (!fan.available) { note.textContent = 'Not available on this computer.'; return; }
  if (!fan.allowed) {
    clear(note, 'Fan control is off. ', h('a', { href: '#/live' }, 'Turn it on in Live'), '.');
    return;
  }
  const order = ['silent', 'balanced', 'turbo', 'manual'];
  const list = Object.entries(fan.modes || {}).map(([key, name]) => ({ key, name })).sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  const current = fan.current?.key ? fan.modes[fan.current.key] : p.fanMode?.name;
  note.replaceWith(segment(list, current, async (m) => {
    if (m.key === 'manual' && !fan.manual?.learned) throw new Error('Manual isn’t set up yet. Open Live and choose Learn Manual.');
    await api('/api/power/fan', { mode: m.key });
    toast(`Fan profile: ${m.name}`);
  }));
}
