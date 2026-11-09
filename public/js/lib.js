// Small DOM, formatting and network helpers shared by every view.

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

const SVGNS = 'http://www.w3.org/2000/svg';

// The icon sprite is put into the page once, and icons point at it by local id. Pointing every icon at /icons.svg made
// browsers re-check the file whenever a view redrew, so icons blinked on each refresh.
fetch('/icons.svg').then((r) => (r.ok ? r.text() : '')).then((text) => {
  if (!text) return;
  const holder = document.createElement('div');
  holder.hidden = true;
  holder.setAttribute('aria-hidden', 'true');
  holder.innerHTML = text; // our own same-origin sprite: <symbol> elements only
  document.body.prepend(holder);
}).catch(() => {});
export function icon(name, cls = '') {
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', `icon ${cls}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVGNS, 'use');
  use.setAttribute('href', `#${name}`);
  svg.append(use);
  return svg;
}

export function mark() {
  // Two nodes joined by a line: one device holding another on a tether.
  const wrap = document.createElement('span');
  wrap.innerHTML = `<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="currentColor"/><path d="M10.5 21.5 21.5 10.5" stroke="var(--panel)" stroke-width="2.4" stroke-linecap="round"/><circle cx="10" cy="22" r="3.6" fill="var(--panel)"/><circle cx="22" cy="10" r="3.6" fill="none" stroke="var(--panel)" stroke-width="2.4"/></svg>`;
  return wrap.firstChild;
}

export function clear(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

// ---------- formatting ----------

export function bytes(n, digits = 1) {
  if (!Number.isFinite(n)) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (Math.abs(n) >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i === 0 || n >= 100 ? 0 : digits)} ${u[i]}`;
}

export const rate = (n) => `${bytes(n)}/s`;
export const pct = (n, digits = 0) => (Number.isFinite(n) ? `${n.toFixed(digits)}%` : '–');

export function duration(sec) {
  sec = Math.max(0, Math.floor(sec));
  const d = Math.floor(sec / 86400), hh = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d) return `${d} d ${hh} h`;
  if (hh) return `${hh} h ${m} min`;
  return `${m} min`;
}

export function ago(ts) {
  if (!ts) return 'never';
  const s = (Date.now() - new Date(ts).getTime()) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

export function clock(ts, withDate = false) {
  const opts = { hour: 'numeric', minute: '2-digit' };
  if (withDate) Object.assign(opts, { month: 'short', day: 'numeric' });
  return new Date(ts).toLocaleString(undefined, opts);
}

export function distance(m) {
  if (!Number.isFinite(m)) return '';
  return m >= 1000 ? `±${Math.round(m / 1000)} km` : `±${Math.round(m)} m`;
}

export function initials(name) {
  const w = String(name).replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/);
  return ((w[0]?.[0] || '?') + (w[1]?.[0] || '')).toUpperCase();
}

// ---------- network ----------

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Can’t reach the laptop. Check that Tailscale is connected on this device.', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/auth')) window.dispatchEvent(new Event('tether:signedout'));
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
  return data;
}

export function socketUrl(path) {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
}

// ---------- feedback ----------

export function toast(message, { error = false, ms = 3200 } = {}) {
  const box = document.getElementById('toasts');
  const t = h('div', { class: `toast${error ? ' err' : ''}` }, icon(error ? 'circle-alert' : 'check', 'sm'), message);
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast(`Copied ${text}`); }
  catch { toast('Copy isn’t allowed here. Select the text instead.', { error: true }); }
}

export const store = {
  get(key, fallback) { try { const v = localStorage.getItem(`tether.${key}`); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`tether.${key}`, JSON.stringify(value)); } catch {} },
};

/** Runs fn on click, disabling the button and showing a spinner until it settles. */
export function busy(button, fn) {
  return async (e) => {
    if (button.disabled) return;
    const original = [...button.childNodes];
    button.disabled = true;
    const ic = button.querySelector('.icon');
    if (ic) ic.replaceWith(icon('loader-circle', `${ic.getAttribute('class').replace('icon', '')} spin`.trim()));
    try { await fn(e); }
    catch (err) { toast(err.message, { error: true }); }
    finally { button.disabled = false; button.replaceChildren(...original); }
  };
}

/** For handlers built inline: runs fn right away with the clicked button shown as busy. */
export const busyNow = (e, fn) => busy(e.currentTarget, fn)(e);

export function osIcon(os) {
  const o = String(os).toLowerCase();
  if (o === 'ios' || o === 'android') return 'smartphone';
  if (o.includes('ipad')) return 'tablet';
  if (o === 'windows' || o === 'macos' || o === 'linux') return 'laptop';
  return 'monitor';
}

export function osName(os) {
  return { windows: 'Windows', macos: 'macOS', ios: 'iOS', android: 'Android', linux: 'Linux' }[String(os).toLowerCase()] || os;
}
