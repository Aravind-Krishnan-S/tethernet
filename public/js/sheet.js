// A bottom sheet on phones and a centred card on computers, built on the native <dialog> (focus trap, Esc and inert page for free).
import { h, icon, clear } from './lib.js';

let openCount = 0;

/**
 * openSheet({ title, sub, body, wide }) -> { el, body, setBody(node), setTitle(text), close() }
 * `body` is a node or an array of nodes. Clicking outside the sheet or pressing Esc closes it.
 */
export function openSheet({ title, sub, body, wide = false, onClose } = {}) {
  const titleEl = h('h2', { id: `sheet-t-${++openCount}` }, title || '');
  const subEl = h('p', { class: 'sheet-sub' }, sub || '');
  subEl.hidden = !sub;
  const bodyEl = h('div', { class: 'sheet-body' });
  const closeBtn = h('button', { class: 'btn ghost icon-only', type: 'button', 'aria-label': 'Close', title: 'Close' }, icon('x'));
  const dlg = h('dialog', { class: `sheet${wide ? ' wide' : ''}`, 'aria-labelledby': titleEl.id },
    h('div', { class: 'sheet-grab', 'aria-hidden': 'true' }),
    h('header', { class: 'sheet-head' }, h('div', { class: 'sheet-titles' }, titleEl, subEl), closeBtn),
    bodyEl);
  let closed = false;
  const api = {
    el: dlg, body: bodyEl,
    setBody(node) { clear(bodyEl, node); },
    setTitle(t, s) { titleEl.textContent = t; if (s !== undefined) { subEl.textContent = s; subEl.hidden = !s; } },
    close() { if (dlg.open) dlg.close(); },
  };
  api.setBody(body);
  closeBtn.onclick = () => api.close();
  // A click on the backdrop lands on the <dialog> element itself (its own box is the whole sheet, so inside clicks target children).
  dlg.addEventListener('click', (e) => { if (e.target === dlg) api.close(); });
  dlg.addEventListener('close', () => { if (closed) return; closed = true; dlg.remove(); onClose?.(); });
  document.body.append(dlg);
  dlg.showModal();
  return api;
}
