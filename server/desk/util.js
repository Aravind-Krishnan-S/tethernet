// Small helpers shared by the desk modules.

/** An error server/index.js answers as { error } with this status. */
export const httpError = (status, message) => Object.assign(new Error(message), { status });

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const now = () => Date.now();
export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** An integer from a query or JSON value, or null. */
export function int(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

// PhoneBox's Slug: lower case, Turkish letters mapped by hand, anything else becomes '-'.
const TR = { 'İ': 'i', 'ı': 'i', 'ğ': 'g', 'ü': 'u', 'ş': 's', 'ö': 'o', 'ç': 'c' };
export function slug(s) {
  return String(s ?? '').replace(/[İ]/g, 'i').toLowerCase().replace(/[ıığüşöç]/g, (c) => TR[c] || c)
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** JSON with // and /* comments and trailing commas (PhoneBox's config.default.json), strings left alone. */
export function parseJsonc(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

/** Truthiness of a pushed value the way PhoneBox reads it ({"value": …} is judged by its value). */
export function truthy(d) {
  const v = isObj(d) && 'value' in d ? d.value : d;
  if (v === true) return true;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return v.length > 0 && !['0', 'false', 'off', 'no'].includes(v.toLowerCase());
  return v !== null && typeof v === 'object';
}

/** "21.5" becomes a number, "true"/"false" a boolean, anything else stays a string (PushStore.Parse). */
export function parseValue(text) {
  const t = String(text);
  if (t.trim() !== '' && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t.trim())) {
    const n = Number(t);
    if (Number.isFinite(n)) return n;
  }
  if (t === 'true' || t === 'false') return t === 'true';
  return t;
}
