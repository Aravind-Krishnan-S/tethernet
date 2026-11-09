import { h, icon, clear, api, toast, ago, clock, busyNow } from '../lib.js';

export function mount(main) {
  const sessionsBox = h('div', { class: 'list' });
  const auditBox = h('div', { class: 'list' });
  const integrityEl = h('p', { class: 'muted', style: { fontSize: '13px', padding: '0 16px 12px' } });
  const geoToggle = h('input', { type: 'checkbox' });
  let alive = true;

  async function loadSessions() {
    const { sessions } = await api('/api/security/sessions');
    if (!alive) return;
    clear(sessionsBox, ...sessions.map((s) => h('div', { class: 'list-row' },
      h('div', { class: 'main-btn' }, icon(/iPhone|Android/.test(s.agent) ? 'smartphone' : 'laptop', 'lg'),
        h('span', { class: 'txt' }, h('strong', null, `${s.device}${s.current ? ' (this browser)' : ''}`), h('span', null, `${s.agent} · active ${ago(s.lastSeen)} · signed in ${clock(s.created, true)}`))),
      s.current ? null : h('button', { class: 'btn', onclick: (e) => busyNow(e, async () => { await api('/api/security/sessions/revoke', { id: s.id }); toast('Signed out'); await loadSessions(); }) }, 'Sign out'))));
  }
  async function loadAudit() {
    const { events, integrity } = await api('/api/security/audit?limit=100');
    if (integrity) clear(integrityEl, integrity.ok
      ? `Each entry is linked to the one before it; all ${integrity.checked} entries check out.`
      : h('strong', { style: { color: 'var(--bad)' } }, `Warning: the log was changed around ${clock(integrity.brokenAt, true)}. An entry was edited or removed outside Tethernet.`));
    if (!alive) return;
    clear(auditBox, ...(events.length ? events.map((e) => h('div', { class: 'list-row' },
      h('div', { class: 'main-btn' }, h('span', { class: 'txt' }, h('strong', null, e.action), h('span', null, [e.detail, e.ip && e.ip !== 'local' ? e.ip : e.ip ? 'this computer' : '', clock(e.ts, true)].filter(Boolean).join(' · ')))))) : [h('p', { class: 'muted pad' }, 'Nothing yet.')]));
  }

  geoToggle.addEventListener('change', async () => {
    try { await api('/api/security/settings', { ipGeo: geoToggle.checked }); toast(geoToggle.checked ? 'IP-based locations on' : 'IP-based locations off'); }
    catch (e) { geoToggle.checked = !geoToggle.checked; toast(e.message, { error: true }); }
  });
  api('/api/security/settings').then((s) => { geoToggle.checked = !!s.ipGeo; }).catch(() => {});
  loadSessions().catch((e) => toast(e.message, { error: true }));
  loadAudit().catch((e) => toast(e.message, { error: true }));

  main.append(h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'Security'), h('p', { class: 'muted' }, 'Who is signed in, what they did, and what Tethernet shares.'))),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Signed-in devices'),
        h('button', { class: 'btn', onclick: (e) => busyNow(e, async () => { const r = await api('/api/security/sessions/revoke', { all: true }); toast(`Signed out ${r.revoked} other ${r.revoked === 1 ? 'device' : 'devices'}`); await loadSessions(); }) }, 'Sign out all others')),
      sessionsBox),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Privacy')),
      h('label', { class: 'switch pad' }, geoToggle, h('span', null, 'Estimate device locations from public IP addresses (sends IPs to ip-api.com over plain HTTP; off by default)'))),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Activity log'), h('button', { class: 'btn', onclick: () => loadAudit() }, 'Refresh')),
      integrityEl, auditBox)));
  return () => { alive = false; };
}
