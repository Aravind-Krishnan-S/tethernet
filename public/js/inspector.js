// The inspector: one panel (a right-hand column on computers, a bottom sheet on phones) that every list opens into.
// Whatever you pick (process, job, device, training run) is shown in the same layout: title, status, key numbers, actions.
//
//   inspect({ key, load, interval })   key: identifies the thing (same key = refresh in place)
//                                      load(): returns a descriptor (or null when the thing is gone), may be async
//   descriptor: { kind, icon, title, subtitle, status: { tone: good|warn|bad|idle|busy, label }, stats: [[label, value]],
//                 actions: [{ label, icon, tone, run, disabled }], body: Node }
import { h, icon, clear, busy } from './lib.js';

let aside = null, scrim = null, shell = null;
let parts = null;
let current = null; // { key, load, timer, last: { sig, bodyNode }, opener }
let actionsNow = [];
let onChange = () => {};

export function mountInspector(shellEl, { onToggle } = {}) {
  shell = shellEl;
  onChange = onToggle || (() => {});
  const close = h('button', { class: 'btn ghost icon-only sm insp-close', 'aria-label': 'Close inspector', title: 'Close (Esc)', onclick: () => closeInspector() }, icon('x'));
  parts = {
    kind: h('span', { class: 'insp-kind' }),
    title: h('h2', { class: 'insp-title', tabindex: '-1' }),
    sub: h('p', { class: 'insp-sub' }),
    status: h('span', { class: 'pill' }),
    stats: h('dl', { class: 'insp-stats' }),
    actions: h('div', { class: 'insp-actions' }),
    body: h('div', { class: 'insp-body' }),
  };
  const handle = h('div', { class: 'insp-handle', 'aria-hidden': 'true' }, h('span'));
  dragToClose(handle);
  aside = h('aside', { class: 'inspector', 'aria-label': 'Inspector', hidden: true },
    handle,
    h('div', { class: 'insp-head' }, parts.kind, close),
    h('div', { class: 'insp-id' }, parts.title, parts.sub, parts.status),
    parts.stats, parts.actions, parts.body);
  scrim = h('div', { class: 'insp-scrim', hidden: true, onclick: () => closeInspector() });
  shellEl.append(scrim, aside);
  return aside;
}

export const inspecting = () => current?.key || null;
export const isOpen = () => !!current;

export async function inspect(spec) {
  if (!aside) return;
  const same = current?.key === spec.key;
  if (!same) {
    clearInterval(current?.timer);
    current = { key: spec.key, load: spec.load, last: {}, opener: document.activeElement, timer: null };
    clear(parts.body); parts.stats.replaceChildren(); parts.actions.replaceChildren();
    parts.title.textContent = spec.title || 'Loading…';
    parts.sub.textContent = ''; parts.status.hidden = true; parts.kind.textContent = '';
    aside.hidden = false; scrim.hidden = false;
    shell.classList.add('insp-open');
    onChange(true);
  } else current.load = spec.load;
  const me = current;
  me.timer = me.timer || setInterval(() => { if (!document.hidden && current === me) refresh(); }, spec.interval || 2000);
  await refresh();
  if (!same && current === me) parts.title.focus({ preventScroll: true });
}

export function closeInspector({ restoreFocus = true } = {}) {
  if (!current) return;
  clearInterval(current.timer);
  const opener = current.opener;
  current = null;
  aside.hidden = true; scrim.hidden = true;
  shell.classList.remove('insp-open');
  onChange(false);
  if (restoreFocus && opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
}

export async function refresh() {
  const me = current;
  if (!me) return;
  let d;
  try { d = await me.load(); } catch (e) { if (current === me) paintError(e); return; }
  if (current !== me) return;
  paint(me, d);
}

function paintError(e) {
  if (current.last.sig === 'error') return;
  current.last.sig = 'error';
  parts.sub.textContent = e?.message || 'Could not load this.';
}

function paint(me, d) {
  if (!d) {
    d = { kind: parts.kind.textContent, title: parts.title.textContent, subtitle: 'This is no longer available.', status: { tone: 'idle', label: 'Gone' }, stats: [], actions: [] };
  }
  const sig = JSON.stringify([d.kind, d.icon, d.title, d.subtitle, d.status, d.stats, (d.actions || []).map((a) => [a.label, a.icon, a.tone, !!a.disabled])]);
  actionsNow = d.actions || [];
  if (sig !== me.last.sig) {
    me.last.sig = sig;
    clear(parts.kind, d.icon && icon(d.icon, 'sm'), d.kind || '');
    parts.title.textContent = d.title || '';
    parts.sub.textContent = d.subtitle || '';
    parts.sub.hidden = !d.subtitle;
    parts.status.hidden = !d.status;
    if (d.status) { parts.status.className = `pill ${d.status.tone || 'idle'}`; clear(parts.status, h('span', { class: 'pdot' }), d.status.label); }
    clear(parts.stats, ...(d.stats || []).filter((s) => s && s[1] != null && s[1] !== '').flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)]));
    parts.stats.hidden = !parts.stats.childElementCount;
    // The buttons are rebuilt only when their labels change; a click always runs the newest handler.
    const focusedIdx = [...parts.actions.children].indexOf(document.activeElement);
    clear(parts.actions, ...actionsNow.map((a, i) => {
      const b = h('button', { class: `btn sm${a.tone === 'primary' ? ' primary' : a.tone === 'danger' ? ' danger' : ''}`, type: 'button', disabled: !!a.disabled }, a.icon && icon(a.icon, 'sm'), a.label);
      b.onclick = busy(b, async (e) => { await actionsNow[i]?.run?.(e); refresh(); });
      return b;
    }));
    if (focusedIdx >= 0) parts.actions.children[focusedIdx]?.focus({ preventScroll: true });
    parts.actions.hidden = !actionsNow.length;
  }
  const node = d.body || null;
  if (node !== me.last.body) {
    me.last.body = node;
    clear(parts.body, node);
  }
  parts.body.hidden = !node;
}

function dragToClose(handle) {
  let y0 = null;
  handle.addEventListener('pointerdown', (e) => { y0 = e.clientY; handle.setPointerCapture(e.pointerId); aside.style.transition = 'none'; });
  handle.addEventListener('pointermove', (e) => { if (y0 != null) aside.style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`; });
  const end = (e) => {
    if (y0 == null) return;
    const dy = e.clientY - y0;
    y0 = null; aside.style.transition = ''; aside.style.transform = '';
    if (dy > 80) closeInspector();
  };
  handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
}

