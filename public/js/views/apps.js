import { h, icon, clear, api, toast, busy } from '../lib.js';
import { live } from '../state.js';
import { appIcon } from '../appicons.js';

export function mount(main) {
  let apps = [];
  let favorites = new Set();
  let query = '';
  let alive = true;

  const search = h('input', {
    class: 'input', type: 'search', placeholder: 'Search apps', 'aria-label': 'Search apps', autocomplete: 'off', enterkeyhint: 'go',
    oninput: () => { query = search.value.trim().toLowerCase(); render(); },
    onkeydown: (e) => { if (e.key === 'Enter') { const first = filtered()[0]; if (first) launch(first); } },
  });
  const refresh = h('button', { class: 'btn' }, icon('refresh-cw'), 'Refresh list');
  refresh.onclick = busy(refresh, async () => { await load(true); toast(`Found ${apps.length} apps`); });

  const favBody = h('div');
  const allBody = h('div', { class: 'list' });
  const allCount = h('p');
  const runningBody = h('div', { class: 'list' });

  const view = h('div', { class: 'view' },
    h('div', { class: 'view-head' },
      h('div', null, h('h1', null, 'Apps'), h('div', { class: 'sub' }, h('span', null, `Open anything from the Start menu on ${live.system?.hostname || 'the laptop'}.`))),
      h('div', { class: 'actions' }, refresh)),
    h('div', { class: 'search' }, icon('search'), search),
    h('div', { class: 'apps-layout' },
      h('div', { class: 'stack' },
        h('section', { class: 'panel', 'aria-labelledby': 'fav-h' },
          h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'fav-h' }, 'Favorites'), h('p', null, 'Star an app below to keep it here.'))),
          favBody),
        h('section', { class: 'panel all-apps', 'aria-labelledby': 'all-h' },
          h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'all-h' }, 'All apps'), allCount)),
          allBody)),
      h('section', { class: 'panel', 'aria-labelledby': 'run-h' },
        h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'run-h' }, 'Open windows'), h('p', null, 'What’s on the laptop’s screen right now.'))),
        runningBody)),
  );
  main.append(view);

  clear(allBody, h('div', { class: 'empty' }, icon('loader-circle', 'lg spin'), h('p', null, 'Reading the Start menu…')));

  async function load(fresh = false) {
    const d = await api(`/api/apps${fresh ? '?refresh=1' : ''}`);
    if (!alive) return;
    apps = d.apps;
    favorites = new Set(d.favorites);
    render();
  }

  function filtered() {
    return query ? apps.filter((a) => a.name.toLowerCase().includes(query)) : apps;
  }

  async function launch(a) {
    try {
      await api('/api/apps/launch', { id: a.id });
      toast(`Opening ${a.name}`);
    } catch (e) { toast(e.message, { error: true }); }
  }

  async function toggleFav(a) {
    const on = !favorites.has(a.id);
    try {
      const d = await api('/api/apps/favorite', { id: a.id, on });
      favorites = new Set(d.favorites);
      render();
    } catch (e) { toast(e.message, { error: true }); }
  }

  function render() {
    const favs = apps.filter((a) => favorites.has(a.id) && (!query || a.name.toLowerCase().includes(query)));
    clear(favBody, favs.length
      ? h('div', { class: 'fav-grid' }, favs.map((a) => h('button', { class: 'fav', onclick: () => launch(a), title: `Open ${a.name}` }, appIcon(a.name, a.icon), h('span', null, a.name))))
      : h('div', { class: 'empty', style: { paddingTop: '8px' } }, h('p', null, query ? 'No favorites match.' : 'No favorites yet. Tap the star next to an app you open often.')));

    const list = filtered();
    allCount.textContent = query ? `${list.length} of ${apps.length} match “${search.value.trim()}”` : `${apps.length} installed`;
    if (!list.length) {
      clear(allBody, h('div', { class: 'empty' }, h('strong', null, 'No apps match'), h('p', null, 'Try a shorter search, or refresh the list if you just installed it.')));
      return;
    }
    let letter = null;
    const rows = [];
    for (const a of list) {
      const L = /^[a-z]/i.test(a.name) ? a.name[0].toUpperCase() : '#';
      if (!query && L !== letter) { letter = L; rows.push(h('div', { class: 'letter', 'aria-hidden': 'true' }, L)); }
      const fav = favorites.has(a.id);
      rows.push(h('div', { class: 'list-row' },
        h('button', { class: 'main-btn', onclick: () => launch(a), title: `Open ${a.name}` }, appIcon(a.name, a.icon), h('span', { class: 'txt' }, h('strong', null, a.name))),
        h('button', { class: 'btn ghost sm icon-only star', 'aria-pressed': String(fav), 'aria-label': fav ? `Remove ${a.name} from favorites` : `Add ${a.name} to favorites`, onclick: () => toggleFav(a) }, icon('star'))));
    }
    clear(allBody, rows);
  }

  let runningKey = '';
  function renderRunning(s) {
    if (!s) return;
    const wins = s.apps.flatMap((a) => a.windows.map((w) => ({ ...w, app: a.name })))
      .filter((w) => w.app !== 'Windows Explorer' || w.title !== 'Program Manager');
    const key = wins.map((w) => `${w.pid}:${w.title}`).join('|');
    if (key === runningKey) return; // avoid re-rendering under the finger every tick
    runningKey = key;
    if (!wins.length) { clear(runningBody, h('div', { class: 'empty' }, h('p', null, 'No windows are open.'))); return; }
    clear(runningBody, wins.map((w) => {
      const close = h('button', { class: 'btn sm', 'aria-label': `Close ${w.title}` }, 'Close');
      close.onclick = busy(close, async () => {
        const r = await api('/api/processes/close', { pid: w.pid, force: false });
        toast(r.closed ? `Closed ${w.app}` : r.state === 'pending' ? `${w.app} may be asking to save — check the laptop.` : `${w.app} didn’t close.`, { error: !r.closed && r.state !== 'pending' });
      });
      return h('div', { class: 'list-row' },
        h('div', { class: 'main-btn', style: { cursor: 'default' } }, appIcon(w.app), h('span', { class: 'txt' }, h('strong', null, w.title), h('span', null, w.app))),
        close);
    }));
  }

  const off = live.on('tick', renderRunning);
  renderRunning(live.latest);
  load().catch((e) => clear(allBody, h('div', { class: 'empty' }, icon('circle-alert', 'lg'), h('strong', null, 'Couldn’t read the app list'), h('p', null, e.message))));

  return () => { alive = false; off(); };
}
