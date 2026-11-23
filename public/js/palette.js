// The command bar: Ctrl+K (or /) opens a fuzzy search over destinations, actions and devices.
//   Arrow keys move, Enter runs, Esc closes. Recent commands come first; every row shows its shortcut when it has one.
import { h, icon, clear, store } from './lib.js';
import { ALL_PLACES, tabHash } from './places.js';
import { fleet } from './fleet.js';
import { DESIGNS, currentDesign, setDesign } from './design.js';

function subsequence(q, text) {
  let i = 0, gaps = 0, last = -1;
  for (const ch of q) {
    const at = text.indexOf(ch, i);
    if (at < 0) return 0;
    if (last >= 0) gaps += at - last - 1;
    last = at; i = at + 1;
  }
  return Math.max(1, 25 - gaps);
}

export function scoreItem(query, item) {
  const title = item.title.toLowerCase();
  const text = `${title} ${(item.keywords || '').toLowerCase()}`;
  let total = 0;
  for (const tok of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    const i = title.indexOf(tok);
    let s;
    if (i >= 0) s = 100 - Math.min(i, 40) + (i === 0 || title[i - 1] === ' ' ? 30 : 0);
    else if (text.includes(tok)) s = 55;
    else { s = subsequence(tok, title); if (!s) return 0; }
    total += s;
  }
  return total;
}

/** ctx: { go(hash), actions: { lock, screenOff, signOut, setTheme(t), openPhone, deskPanel, refresh }, openDevice(rowId) } */
export function createPalette(ctx) {
  let root = null, input, list, items = [], shown = [], active = 0, opener = null;
  const recentIds = () => store.get('cmdRecent', []);

  function build() {
    const out = [];
    const goTo = (hash) => () => { ctx.go(hash); };
    for (const p of ALL_PLACES) {
      out.push({ id: `go:${p.id}`, group: 'Go to', icon: p.icon, title: `Open ${p.title}`, keywords: `${p.blurb} go ${p.tabs.map((t) => t.label).join(' ')}`, hint: p.blurb, keys: ['G', p.key.toUpperCase()], run: goTo(tabHash(p.tabs[0])) });
      for (const t of p.tabs.slice(1)) out.push({ id: `go:${t.view}${t.sub ? `/${t.sub}` : ''}`, group: 'Go to', icon: p.icon, title: `Open ${p.title} › ${t.label}`, keywords: `${t.blurb || ''} ${t.view} go`, hint: t.blurb || '', run: goTo(tabHash(t)) });
    }
    const A = ctx.actions;
    out.push(
      { id: 'act:lock', group: 'Actions', icon: 'lock', title: 'Lock this computer', keywords: 'lock secure windows', hint: 'Locks the screen now', run: A.lock },
      { id: 'act:screen-off', group: 'Actions', icon: 'monitor-off', title: 'Turn the screen off', keywords: 'screen off display monitor sleep dark', hint: 'Move the mouse to wake it', run: A.screenOff },
      { id: 'act:job', group: 'Actions', icon: 'play', title: 'Run a job', keywords: 'job command run script', hint: 'Send a command to any device', run: () => { sessionStorage.setItem('tether.focusJob', '1'); ctx.go('#/hub'); } },
      { id: 'act:split', group: 'Actions', icon: 'workflow', title: 'Split a task across devices', keywords: 'split task share work shards', hint: 'One big task, many devices', run: () => ctx.go('#/hub/split') },
      { id: 'act:train', group: 'Actions', icon: 'workflow', title: 'Start a training run', keywords: 'train training model ddp sweep', hint: 'Train a model across devices', run: () => ctx.go('#/hub/training') },
      { id: 'act:send', group: 'Actions', icon: 'upload', title: 'Send a file', keywords: 'send upload file transfer backup', hint: 'Files', run: () => ctx.go('#/files') },
      { id: 'act:remote', group: 'Actions', icon: 'monitor', title: 'Start remote desktop', keywords: 'remote desktop screen control', run: () => ctx.go('#/remote') },
      { id: 'act:terminal', group: 'Actions', icon: 'square-terminal', title: 'Open the terminal', keywords: 'terminal shell powershell console command line', run: () => ctx.go('#/terminal') },
      { id: 'act:desk', group: 'Actions', icon: 'layout-dashboard', title: 'Switch to the Desk panel', keywords: 'desk panel widgets dashboard full screen', hint: 'Full-screen widgets and touch controls', run: A.deskPanel },
      { id: 'act:phone', group: 'Actions', icon: 'smartphone', title: 'Open on phone', keywords: 'phone qr code connect mobile', hint: 'Shows a QR code', run: A.openPhone },
      { id: 'act:refresh', group: 'Actions', icon: 'refresh-cw', title: 'Refresh devices', keywords: 'refresh reload devices update', run: A.refresh },
      { id: 'act:theme-dark', group: 'Actions', icon: 'moon', title: 'Theme: dark', keywords: 'theme dark night appearance', run: () => A.setTheme('dark') },
      { id: 'act:theme-light', group: 'Actions', icon: 'sun', title: 'Theme: light', keywords: 'theme light day appearance', run: () => A.setTheme('light') },
      { id: 'act:theme-auto', group: 'Actions', icon: 'sun-moon', title: 'Theme: match this device', keywords: 'theme auto system appearance', run: () => A.setTheme('auto') },
      { id: 'act:theme', group: 'Actions', icon: 'sun-moon', title: 'Toggle theme', keywords: 'theme switch appearance', run: () => A.setTheme('next') },
      ...DESIGNS.map((d) => ({ id: `act:design-${d.id}`, group: 'Actions', icon: 'layout-dashboard', title: `Switch design: ${d.name}`, keywords: `design look theme style appearance ${d.id}`, hint: d.id === currentDesign() ? 'In use now' : d.blurb, run: () => setDesign(d.id) })),
      { id: 'act:signout', group: 'Actions', icon: 'log-out', title: 'Sign out', keywords: 'sign out logout leave', hint: 'Ends this browser’s sign-in', run: A.signOut },
    );
    for (const r of fleet.rows()) {
      out.push({ id: `dev:${r.id}`, group: 'Devices', icon: r.kind, title: `Open ${r.name}`, keywords: `device ${r.os} ${r.ip} ${r.self ? 'this computer hub' : ''}`, hint: r.online ? 'Online' : 'Offline', dot: r.online ? 'on' : 'off', run: () => ctx.openDevice(r.id) });
    }
    return out;
  }

  function filter(q) {
    q = q.trim();
    if (!q) {
      const rec = recentIds().map((id) => items.find((i) => i.id === id)).filter(Boolean).slice(0, 5).map((i) => ({ ...i, group: 'Recent' }));
      return [...rec, ...['Actions', 'Devices', 'Go to'].flatMap((g) => items.filter((i) => i.group === g))];
    }
    const scored = items.map((i) => [i, scoreItem(q, i)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
    // Groups ordered by their best match, so "lock" shows Actions first and "ak" shows the device first.
    const order = [];
    for (const [i] of scored) if (!order.includes(i.group)) order.push(i.group);
    return order.flatMap((g) => scored.filter(([i]) => i.group === g).map(([i]) => i)).slice(0, 40);
  }

  function render() {
    shown = filter(input.value);
    if (active >= shown.length) active = Math.max(0, shown.length - 1);
    const q = input.value.trim().toLowerCase().split(/\s+/)[0] || '';
    const nodes = [];
    let lastGroup = null;
    shown.forEach((it, idx) => {
      if (it.group !== lastGroup) { nodes.push(h('div', { class: 'pal-group', role: 'presentation' }, it.group)); lastGroup = it.group; }
      const title = highlight(it.title, q);
      nodes.push(h('div', { class: 'pal-item', role: 'option', id: `pal-${idx}`, 'aria-selected': String(idx === active), onclick: () => run(it), onmousemove: () => { if (active !== idx) { active = idx; mark(); } } },
        it.dot ? h('span', { class: `dot ${it.dot}` }) : icon(it.icon || 'chevron-right', 'sm'),
        h('span', { class: 'pal-t' }, title),
        it.hint && h('span', { class: 'pal-hint' }, it.hint),
        it.keys && h('span', { class: 'pal-keys' }, it.keys.map((k) => h('kbd', null, k)))));
    });
    if (!shown.length) nodes.push(h('div', { class: 'pal-empty' }, `Nothing matches “${input.value.trim()}”. Try “lock”, “files”, or a device name.`));
    clear(list, ...nodes);
    input.setAttribute('aria-activedescendant', shown.length ? `pal-${active}` : '');
    keepVisible();
  }
  function mark() {
    list.querySelectorAll('.pal-item').forEach((n, i) => n.setAttribute('aria-selected', String(i === active)));
    input.setAttribute('aria-activedescendant', `pal-${active}`);
    keepVisible();
  }
  function keepVisible() { list.querySelector(`#pal-${active}`)?.scrollIntoView({ block: 'nearest' }); }
  function highlight(text, q) {
    const i = q ? text.toLowerCase().indexOf(q) : -1;
    return i < 0 ? text : [text.slice(0, i), h('mark', null, text.slice(i, i + q.length)), text.slice(i + q.length)];
  }

  function run(it) {
    close();
    const recent = [it.id, ...recentIds().filter((x) => x !== it.id)].slice(0, 8);
    store.set('cmdRecent', recent);
    setTimeout(() => { try { const r = it.run(); if (r?.catch) r.catch((e) => ctx.error(e)); } catch (e) { ctx.error(e); } }, 0);
  }

  function open() {
    if (root) return;
    opener = document.activeElement;
    items = build();
    active = 0;
    input = h('input', { class: 'pal-input', type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list', 'aria-autocomplete': 'list', placeholder: 'Search destinations, devices and actions…', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', 'aria-label': 'Command bar' });
    list = h('div', { class: 'pal-list', id: 'pal-list', role: 'listbox', 'aria-label': 'Results' });
    root = h('div', { class: 'pal-scrim', onmousedown: (e) => { if (e.target === root) close(); } },
      h('div', { class: 'pal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Command bar' },
        h('div', { class: 'pal-top' }, icon('search', 'sm'), input, h('kbd', { class: 'pal-esc' }, 'Esc')),
        list,
        h('div', { class: 'pal-foot' }, h('span', null, h('kbd', null, '↑'), h('kbd', null, '↓'), ' move'), h('span', null, h('kbd', null, '↵'), ' run'), h('span', null, h('kbd', null, 'Esc'), ' close'), h('span', { class: 'pal-grow' }), h('span', null, 'Go to: ', h('kbd', null, 'G'), ' then a letter'))));
    input.addEventListener('input', () => { active = 0; render(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % Math.max(1, shown.length); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + shown.length) % Math.max(1, shown.length); mark(); }
      else if (e.key === 'Home') { e.preventDefault(); active = 0; mark(); }
      else if (e.key === 'End') { e.preventDefault(); active = Math.max(0, shown.length - 1); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) run(shown[active]); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Tab') { e.preventDefault(); active = (active + (e.shiftKey ? -1 : 1) + shown.length) % Math.max(1, shown.length); mark(); }
    });
    document.body.append(root);
    document.body.classList.add('pal-open');
    render();
    input.focus();
    fleet.refresh().then(() => { if (root) { items = build(); render(); } }).catch(() => {});
  }

  function close() {
    if (!root) return;
    root.remove(); root = null;
    document.body.classList.remove('pal-open');
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }

  return { open, close, toggle: () => (root ? close() : open()), isOpen: () => !!root };
}
