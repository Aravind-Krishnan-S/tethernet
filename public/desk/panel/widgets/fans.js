// Fans card (Tethernet): this computer's fan speeds and the fan profile switch, together in one card.
import { api, h, haptic, toast } from '../main.js';
import { W } from '../registry.js';
import { every } from './helpers.js';

W.fans = {
  needs: ['tick'],
  create(box, { o }) {
    box.classList.add('w-fans');
    const list = h('div', 'fan-list');
    const profile = h('div', 'fan-profile');
    box.append(h('div', 'w-title', o.title || 'Fans'), list, profile);
    let data = null, busy = false, pending = null, lastKey = '';

    // While a switch is in flight the card keeps showing the chosen profile, so a refresh can't flip it back early.
    const load = async () => {
      try { data = await api('/fans'); } catch (_) { /* keep the last reading */ }
      if (pending && data?.profile) data.profile.current = pending;
    };

    const speeds = () => {
      const fans = data?.fans || [];
      if (!data) return [h('div', 'empty', 'Loading…')];
      if (!fans.length) return [h('div', 'fan-note', data.hint || 'This computer doesn’t report fan speeds.')];
      const top = Math.max(8000, ...fans.map((f) => f.rpm));
      return fans.map((f) => {
        const row = h('div', 'meter', h('div', 'm-row', h('span', null, f.name), h('span', null, `${f.rpm.toLocaleString()} RPM`)), h('div', 'track', h('i')));
        row.querySelector('i').style.width = Math.min(100, (f.rpm / top) * 100) + '%';
        return row;
      });
    };

    const modes = () => {
      const p = data?.profile;
      if (o.profile === false || !p?.available) return [];
      if (!p.allowed) {
        return [h('div', 'fan-note', p.installed
          ? 'Fan profile control is off. Turn it on in Tethernet › Live, on the computer.'
          : 'Fan profile control needs Tethernet’s fan helper. Set it up in Tethernet › Live, on the computer.')];
      }
      return p.modes.map((m) => {
        const b = h('button', 'fan-mode' + (p.current === m.key ? ' on' : ''), m.name);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(p.current === m.key));
        b.disabled = busy || !p.control;
        b.onclick = async () => {
          if (busy || p.current === m.key) return;
          haptic(); busy = true; pending = m.key; p.current = m.key; render(true); // show the choice at once; the laptop confirms below
          try { await api(`/fan?mode=${encodeURIComponent(m.key)}`, 'POST', 20000); }
          catch (e) { toast(e.message || 'The laptop didn’t accept that fan profile', 'err'); }
          finally { pending = null; busy = false; await load(); render(true); }
        };
        return b;
      });
    };

    function render(force) {
      const key = JSON.stringify([data, busy, box.clientHeight]);
      if (!force && key === lastKey) return;
      lastKey = key;
      list.replaceChildren(...speeds());
      profile.replaceChildren(...modes());
      profile.hidden = !profile.children.length;
    }

    const tick = every(3000, async () => { await load(); render(); });
    return { update() { tick(); render(); } };
  },
};
