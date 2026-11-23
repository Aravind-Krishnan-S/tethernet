// Home: a greeting, one line of status, scene chips, and your devices as tiles grouped like rooms.
import { h, icon, clear, api, toast, ago, busyNow, store } from './lib.js';
import { fleet, arrange, loadLayout, saveLayout, groupName, GROUPS } from './fleet.js';
import { createSceneBar } from './scenes.js';
import { enableTileDrag } from './tiledrag.js';

const greeting = () => {
  const hr = new Date().getHours();
  return hr < 5 ? 'Still up?' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
};

export const deviceLink = (d, tab) => `#/device/${encodeURIComponent(d.key)}${tab ? `/${tab}` : ''}`;

/** One sentence for the top of Home, e.g. "AK is charging, 2 jobs running." */
export function statusLine() {
  const me = fleet.self();
  if (!me) return 'Looking for your devices…';
  const bits = [];
  const b = me.battery;
  if (b) bits.push(`${me.name} is ${b.charging ? 'charging' : b.onAc ? 'plugged in' : `on battery (${b.percent}%)`}`);
  else bits.push(`${me.name} is online`);
  const c = fleet.hub?.counts || {};
  const running = (c.running || 0) + (c.cancelling || 0);
  const queued = c.queued || 0;
  bits.push(running ? `${running} job${running === 1 ? '' : 's'} running` : queued ? `${queued} job${queued === 1 ? '' : 's'} waiting` : 'nothing running');
  return `${bits.join(', ')}.`;
}

const kindLabel = { computer: 'computer', phone: 'phone', server: 'server', friend: 'friend' };

/** The little health chips: battery and temperature. */
function healthChips(d) {
  const chips = [];
  if (d.battery) {
    const low = d.battery.percent < 20 && !d.battery.onAc;
    chips.push(h('span', { class: `hchip${low ? ' warn' : ''}`, title: d.battery.charging ? 'Charging' : d.battery.onAc ? 'Plugged in' : 'On battery' },
      icon(d.battery.charging ? 'battery-charging' : low ? 'battery-low' : 'battery', 'sm'), `${Math.round(d.battery.percent)}%`));
  }
  if (d.tempC != null) {
    const hot = d.tempC >= 85;
    chips.push(h('span', { class: `hchip${hot ? ' warn' : ''}`, title: 'Processor temperature' }, icon('thermometer', 'sm'), `${Math.round(d.tempC)}°`));
  }
  return chips;
}

/** What the tile shows big: one live number. */
function liveNumber(d) {
  if (d.kind === 'friend' && d.friend?.hub && !d.os) return { big: d.online ? 'Connected' : 'Not reachable', label: d.friend.canLook ? 'Their hub' : 'They can reach you', small: true };
  if (!d.online) return { big: 'Offline', label: d.lastSeen ? `Seen ${ago(d.lastSeen)}` : 'Not connected', small: true, off: true };
  if (d.self || d.cpu != null) return { big: `${Math.round(d.cpu ?? 0)}%`, label: 'CPU' };
  if (d.battery) return { big: `${Math.round(d.battery.percent)}%`, label: d.battery.charging ? 'Charging' : 'Battery' };
  return { big: 'Online', label: d.connection || d.osName || '', small: true };
}

/** The one quick action on a tile. */
function quickAction(d) {
  if (d.self) return { icon: 'lock', label: 'Lock', run: async () => { await api('/api/lock', {}); toast(`${d.name} is locked`); } };
  if (d.kind === 'friend' && d.friend?.hub && !d.os) {
    if (!d.friend.canLook) return { icon: 'arrow-up-right', label: 'Open', href: '#/friends' };
    return { icon: 'eye', label: 'Look', run: async () => {
      const r = await fleet.askFriend(d.friend.id);
      if (r.status === 'denied') toast(`${d.friend.name} said no.`, { error: true });
      else if (r.status !== 'ok') toast(`Asked ${d.friend.name}. They need to allow it; tap Look again after.`);
    } };
  }
  if (d.workerId && d.online) return { icon: 'play', label: 'Run', run: async () => { const { openRunJob } = await import('./plus.js'); openRunJob(d.workerId); } };
  return { icon: 'arrow-up-right', label: 'Open', href: deviceLink(d) };
}

function makeTile(d) {
  const iconEl = h('span', { class: 'tile-icon' });
  const dot = h('span', { class: 'dot' });
  const nameEl = h('span', { class: 'tile-name' });
  const sub = h('span', { class: 'tile-sub' });
  const bigEl = h('span', { class: 'tile-big' });
  const labelEl = h('span', { class: 'tile-label' });
  const chips = h('span', { class: 'tile-chips' });
  const link = h('a', { class: 'tile-link', href: '#' }, h('span', { class: 'sr-only' }, 'Open '), nameEl);
  const actionSlot = h('span', { class: 'tile-action' });
  const el = h('article', { class: 'tile', 'data-key': d.key, tabindex: '-1' },
    h('div', { class: 'tile-top' }, iconEl, h('span', { class: 'tile-grip', 'aria-hidden': 'true' }, icon('grip-vertical', 'sm')), dot),
    h('div', { class: 'tile-id' }, link, sub),
    h('div', { class: 'tile-num' }, bigEl, labelEl),
    chips, actionSlot);

  let shown = '';
  function update(dev) {
    d = dev;
    el.className = `tile k-${dev.kind}${dev.online ? '' : ' is-off'}${dev.you ? ' is-you' : ''}`;
    el.dataset.key = dev.key;
    link.href = deviceLink(dev);
    clear(iconEl, icon(dev.icon, 'lg'));
    dot.className = `dot ${dev.online ? 'on' : 'off'}`;
    dot.title = dev.online ? 'Online' : 'Offline';
    nameEl.textContent = dev.name;
    sub.textContent = dev.you ? 'This device' : dev.self ? 'Runs Tethernet' : dev.friend && !dev.os ? `${dev.friend.name}’s hub` : dev.friend ? `${dev.friend.name}` : dev.osName || kindLabel[dev.kind];
    const n = liveNumber(dev);
    bigEl.textContent = n.big; bigEl.classList.toggle('small', !!n.small); bigEl.classList.toggle('off', !!n.off);
    labelEl.textContent = n.label;
    clear(chips, healthChips(dev));
    chips.hidden = !chips.childNodes.length;
    // The action button is only rebuilt when it changes, so a tap is never lost to a live refresh.
    const qa = quickAction(dev);
    const sig = `${qa.label}|${qa.href || ''}|${dev.workerId || ''}`;
    if (sig !== shown) {
      shown = sig;
      const btn = qa.href
        ? h('a', { class: 'btn sm tile-btn', href: qa.href }, icon(qa.icon, 'sm'), qa.label)
        : h('button', { class: 'btn sm tile-btn', type: 'button', 'aria-label': `${qa.label} ${dev.name}` }, icon(qa.icon, 'sm'), qa.label);
      if (!qa.href) btn.onclick = (e) => busyNow(e, async () => { try { await qa.run(); } finally { fleet.refresh(); } });
      clear(actionSlot, btn);
    }
  }
  update(d);
  return { el, update, get key() { return d.key; } };
}

export function mount(main) {
  const layout = loadLayout();
  const greet = h('h1', { class: 'greet' }, greeting());
  const statusEl = h('p', { class: 'home-status', 'aria-live': 'polite' });
  const alertEl = h('a', { class: 'home-alert', href: '#/activity', hidden: true });
  const scenes = createSceneBar();
  const live_ = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  const groupsEl = h('div', { class: 'groups' });
  const emptyEl = h('div', { class: 'notice', hidden: true }, icon('radio-tower'), h('div', { class: 'grow' }, h('strong', null, 'No devices yet'), h('span', null, 'Sign this PC in to Tailscale and your phones, tablets and servers show up here.')));
  main.append(h('div', { class: 'view home' },
    h('header', { class: 'home-head' }, greet, h('div', { class: 'home-line' }, statusEl, alertEl)),
    h('section', { class: 'home-scenes', 'aria-label': 'Scenes' }, scenes.el),
    emptyEl, groupsEl, live_));

  const tiles = new Map();
  const groupEls = new Map(); // group key -> { el, grid, nameEl, count }

  for (const g of GROUPS) {
    const nameEl = h('h2', { class: 'group-name' });
    const rename = h('button', { class: 'btn ghost icon-only sm group-edit', type: 'button', 'aria-label': `Rename ${g.name}`, title: 'Rename this group' }, icon('pencil', 'sm'));
    const count = h('span', { class: 'group-count' });
    const grid = h('div', { class: 'tile-grid', 'data-group': g.key });
    const el = h('section', { class: 'group', 'data-group': g.key, 'aria-label': g.name }, h('div', { class: 'group-head' }, nameEl, count, rename), grid);
    rename.onclick = () => {
      const input = h('input', { class: 'input group-input', value: groupName(layout, g.key), maxlength: 32, 'aria-label': 'Group name' });
      const finish = (keep) => {
        if (keep) { const v = input.value.trim(); if (v) layout.names[g.key] = v; else delete layout.names[g.key]; saveLayout(layout); }
        input.replaceWith(nameEl); nameEl.textContent = groupName(layout, g.key); rename.setAttribute('aria-label', `Rename ${nameEl.textContent}`); el.setAttribute('aria-label', nameEl.textContent); rename.focus();
      };
      input.onkeydown = (e) => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); };
      input.onblur = () => { if (input.isConnected) finish(true); };
      nameEl.replaceWith(input); input.focus(); input.select();
    };
    groupEls.set(g.key, { el, grid, nameEl, count });
    groupsEl.append(el);
  }

  const drag = enableTileDrag(groupsEl, {
    onStart: () => groupsEl.classList.add('dragging'),
    onEnd: () => groupsEl.classList.remove('dragging'),
    onDrop: () => {
      // Read the order straight from the page and remember it.
      for (const g of GROUPS) {
        const keys = [...groupEls.get(g.key).grid.querySelectorAll(':scope > .tile')].map((t) => t.dataset.key);
        layout.order[g.key] = keys;
        for (const k of keys) { const dev = fleet.find(k); if (dev && dev.group === g.key) delete layout.groupOf[k]; else layout.groupOf[k] = g.key; }
      }
      saveLayout(layout);
      render(true);
    },
    announce: (msg) => { live_.textContent = msg; },
  });

  let lastSig = '';
  function render(force) {
    statusEl.textContent = statusLine();
    const alerts = fleet.alerts();
    alertEl.hidden = !alerts.length;
    clear(alertEl, icon('bell', 'sm'), `${alerts.length} need${alerts.length === 1 ? 's' : ''} a look`);
    const groups = arrange(fleet.devices, layout);
    emptyEl.hidden = fleet.devices.length > 0;
    const present = new Set();
    for (const g of groups) {
      const ge = groupEls.get(g.key);
      ge.nameEl.textContent = groupName(layout, g.key);
      ge.count.textContent = g.devices.length ? String(g.devices.length) : '';
      ge.el.classList.toggle('empty-group', !g.devices.length);
      const want = [];
      for (const d of g.devices) {
        present.add(d.key);
        let t = tiles.get(d.key);
        if (!t) { t = makeTile(d); tiles.set(d.key, t); drag.watch(t.el); } else t.update(d);
        want.push(t.el);
      }
      // Touch the order only when it differs (moving a node drops focus and cancels a tap).
      if (!drag.active() && (force || want.some((e, i) => ge.grid.children[i] !== e) || ge.grid.children.length !== want.length)) ge.grid.replaceChildren(...want);
    }
    for (const [k, t] of tiles) if (!present.has(k)) { t.el.remove(); tiles.delete(k); }
    const sig = JSON.stringify(groups.map((g) => g.devices.length));
    if (sig !== lastSig) lastSig = sig;
  }

  const off = fleet.on(() => render(false));
  render(false);
  fleet.refresh();
  return () => { off(); scenes.destroy(); drag.destroy(); };
}
