// Fans card (Tethernet): this computer's fan speeds and the fan profile switch, together in one card.
import { api, h, haptic, toast } from '../main.js';
import { W } from '../registry.js';
import { every } from './helpers.js';
import { ringList } from './rings.js';

W.fans = {
  needs: ['tick'],
  create(box, { o }) {
    box.classList.add('w-fans');
    const list = h('div', 'fan-list');
    const profile = h('div', 'fan-profile');
    list.classList.add('rg-grid');
    box.append(h('div', 'w-title', o.title || 'Fans'), list, profile);
    let data = null, busy = false, pending = null, lastKey = '';

    // While a switch is in flight the card keeps showing the chosen profile, so a refresh can't flip it back early.
    const load = async () => {
      try { data = await api('/fans'); } catch (_) { /* keep the last reading */ }
      if (pending && data?.profile) data.profile.current = pending;
    };

    const sync = ringList(list);
    const speeds = () => {
      const fans = data?.fans || [];
      if (!data) { list.replaceChildren(h('div', 'empty', 'Loading…')); return; }
      if (!fans.length) { list.replaceChildren(h('div', 'fan-note', data.hint || 'This computer doesn’t report fan speeds.')); return; }
      const top = Math.max(8000, ...fans.map((f) => f.rpm)); // the ring is full at 8 000 RPM or the fastest fan seen
      if (!list.querySelector('.rg-cell')) list.replaceChildren();
      sync(fans.map((f) => ({
        key: f.name, label: f.name, icon: 'fan', pct: (f.rpm / top) * 100, text: f.rpm.toLocaleString(), unit: '',
        detail: `${f.rpm.toLocaleString()} RPM`,
      })));
    };

    const modes = () => {
      const p = data?.profile;
      if (o.profile === false || !p?.available) return [];
      if (!p.allowed) {
        return [h('div', 'fan-note', p.installed
          ? 'Fan profile control is off. Turn it on in Tethernet › Live, on the computer.'
          : 'Fan profile control needs Tethernet’s fan helper. Set it up in Tethernet › Live, on the computer.')];
      }
      profile.style.setProperty('--n', String(p.modes.length));
      const short = { silent: 'Silent', balanced: 'Perf', turbo: 'Turbo', manual: 'Manual' }; // four buttons share a narrow card
      return p.modes.map((m) => {
        const needsSetup = m.key === 'manual' && p.manualLearned === false; // Manual is learned once in Tethernet › Live
        const b = h('button', 'fan-mode' + (p.current === m.key ? ' on' : '') + (needsSetup ? ' setup' : ''), short[m.key] || m.name);
        b.type = 'button';
        b.title = needsSetup ? 'Manual isn’t set up yet: do it in Tethernet › Live, on the computer.' : m.name;
        b.setAttribute('aria-pressed', String(p.current === m.key));
        b.disabled = busy || !p.control;
        b.onclick = async () => {
          if (needsSetup) { toast('Manual isn’t set up yet. Do it once in Tethernet › Live, on the computer.', 'err'); return; }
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
      speeds();
      profile.replaceChildren(...modes());
      profile.hidden = !profile.children.length;
    }

    const tick = every(3000, async () => { await load(); render(); });
    return { update() { tick(); render(); } };
  },
};
