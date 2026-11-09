import { h, icon, clear, api, toast, busy, busyNow, ago, copyText } from '../lib.js';

// Friends: other people's Tethernet hubs. See docs/FRIENDS.md.
export function mount(main) {
  let alive = true;
  const meBox = h('div', { class: 'panel-body' });
  const friendsBox = h('div', { class: 'list' });
  const invitesBox = h('div', { class: 'list' });
  const linkBox = h('div');
  const requestsBox = h('div', { class: 'requests', hidden: true });

  const label = h('input', { class: 'input', placeholder: 'Who is it for? (for example: Sam’s PC)', maxlength: 60 });
  const hours = h('select', { class: 'input', 'aria-label': 'Link expires after', style: { width: 'auto' } },
    [['1', '1 hour'], ['24', '1 day'], ['72', '3 days'], ['168', '7 days']].map(([v, t]) => h('option', { value: v, selected: v === '24' }, t)));
  const code = h('textarea', { class: 'input mono', rows: 3, placeholder: 'Paste the invite link your friend sent you', spellcheck: false });

  // A link opened as #/friends?invite=… (from the join page) fills the box.
  const fromHash = new URLSearchParams(location.hash.split('?')[1] || '').get('invite');
  if (fromHash) { code.value = fromHash; history.replaceState(null, '', '#/friends'); }

  const state = (f) => [
    f.theyCanReachYou && f.youCanReachThem ? 'Connected both ways' : f.youCanReachThem ? 'You can reach them' : 'They can reach you',
    f.lastError ? `last check failed: ${f.lastError}` : f.lastCheck ? `checked ${ago(f.lastCheck)}` : f.lastSeen ? `seen ${ago(f.lastSeen)}` : null,
  ].filter(Boolean).join(' · ');

  async function load() {
    const d = await api('/api/friends');
    if (!alive) return;
    const name = h('input', { class: 'input', value: d.me.name, maxlength: 60, 'aria-label': 'Hub name' });
    clear(meBox,
      h('div', { class: 'field' }, h('label', null, 'Name your friends see'),
        h('div', { class: 'row', style: { display: 'flex', gap: '8px' } }, name,
          h('button', { class: 'btn', onclick: (e) => busyNow(e, async () => { await api('/api/friends/name', { name: name.value }); toast('Saved'); }) }, 'Save'))),
      h('p', { class: 'muted', style: { fontSize: '13px', marginTop: '10px' } }, 'Hub ID ', h('code', { class: 'mono' }, d.me.id),
        d.me.url ? [' · address ', h('code', { class: 'mono' }, d.me.url)] : ' · no Tailscale address yet'));

    renderRequests(d.requests);
    clear(friendsBox, ...(d.friends.length ? d.friends.map(friendRow) : [h('div', { class: 'empty' }, icon('users', 'lg'), h('strong', null, 'No friends yet'), h('p', null, 'Invite someone below, or paste a link a friend sent you.'))]));

    clear(invitesBox, ...d.invites.map((i) => h('div', { class: 'list-row' },
      h('div', { class: 'main-btn' }, icon('link'), h('span', { class: 'txt' }, h('strong', null, i.label), h('span', null, `unused · expires ${new Date(i.expires).toLocaleString()}`))),
      h('button', { class: 'btn sm', onclick: (e) => busyNow(e, async () => { await api('/api/friends/invite/cancel', { id: i.id }); await load(); }) }, 'Cancel'))));
  }

  function friendRow(f) {
    const viewer = h('div', { class: 'friend-devices' });
    const share = h('select', { class: 'input', 'aria-label': `What ${f.name} may see`, style: { width: 'auto' } },
      [['off', 'Off'], ['ask', 'Ask me each time'], ['always', 'Always allow']].map(([v, t]) => h('option', { value: v, selected: f.shareDevices === v }, t)));
    share.onchange = async () => {
      try { await api('/api/friends/permission', { id: f.id, devices: share.value }); toast(`${f.name}: devices ${share.options[share.selectedIndex].text.toLowerCase()}`); }
      catch (err) { toast(err.message, { error: true }); share.value = f.shareDevices; }
    };
    return h('div', { class: 'friend' },
      h('div', { class: 'list-row' },
        h('div', { class: 'main-btn' }, icon('users', 'lg'), h('span', { class: 'txt' }, h('strong', null, f.name), h('span', null, state(f)))),
        f.youCanReachThem && h('button', { class: 'btn sm', onclick: (e) => busyNow(e, () => viewDevices(f, viewer)) }, 'Their devices'),
        f.youCanReachThem && h('button', { class: 'btn sm', onclick: (e) => busyNow(e, async () => {
          try { await api('/api/friends/check', { id: f.id }); toast(`${f.name} is reachable`); } catch (err) { toast(err.message, { error: true }); }
          await load();
        }) }, 'Check'),
        h('button', { class: 'btn sm danger', onclick: (e) => busyNow(e, async () => {
          if (!confirm(`Remove ${f.name}? Their hub will no longer be able to reach yours.`)) return;
          await api('/api/friends/remove', { id: f.id }); toast(`Removed ${f.name}`); await load();
        }) }, 'Remove')),
      f.theyCanReachYou && h('div', { class: 'friend-perm' }, h('span', { class: 'muted' }, `Let ${f.name} see your devices`), share,
        h('span', { class: 'muted', style: { fontSize: '12.5px' } }, 'Names, type and online status only. Every look is logged in Security.')),
      viewer);
  }

  // Asks the friend's hub; if they chose "ask me each time", keeps asking until they answer (while this page is open).
  async function viewDevices(f, box) {
    let request = null;
    for (let i = 0; alive && i < 300; i++) {
      const r = await api('/api/friends/view-devices', { id: f.id, request });
      if (r.status === 'ok') {
        clear(box, h('div', { class: 'list' }, r.devices.length ? r.devices.map((d) => h('div', { class: 'list-row' },
          h('div', { class: 'main-btn' }, icon(/android|ios/i.test(d.os) ? 'smartphone' : 'laptop'), h('span', { class: 'txt' },
            h('strong', null, d.name + (d.hub ? ' (hub)' : '')), h('span', null, [d.os, d.online ? 'online' : d.lastSeen ? `last seen ${ago(Date.parse(d.lastSeen))}` : 'offline'].filter(Boolean).join(' · ')))))) : h('p', { class: 'muted pad' }, 'No devices.')));
        return;
      }
      if (r.status === 'denied') { clear(box, h('p', { class: 'muted pad' }, `${f.name} said no.`)); return; }
      request = r.request;
      clear(box, h('p', { class: 'muted pad' }, `Waiting for ${f.name} to allow it…`));
      await new Promise((res) => setTimeout(res, 3000));
    }
    clear(box);
  }

  function renderRequests(list) {
    const key = JSON.stringify(list.map((r) => r.id));
    if (key === renderRequests.key) return;
    renderRequests.key = key;
    clear(requestsBox, ...list.map((r) => h('div', { class: 'notice' }, icon('shield-check'), h('div', { class: 'grow' },
      h('span', null, h('strong', null, r.name), ` wants to see your ${r.what}.`),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        ...[['once', 'Allow once (10 min)'], ['always', 'Always allow'], ['deny', 'Deny']].map(([decision, text]) =>
          h('button', { class: `btn sm${decision === 'deny' ? ' danger' : ''}`, onclick: (e) => busyNow(e, async () => { await api('/api/friends/requests/decide', { id: r.id, decision }); await load(); }) }, text)))))));
    requestsBox.hidden = !list.length;
  }

  const invite = h('button', { class: 'btn primary' }, icon('user-plus', 'sm'), 'Create invite link');
  invite.onclick = busy(invite, async () => {
    const r = await api('/api/friends/invite', { label: label.value, hours: Number(hours.value) });
    clear(linkBox, h('div', { class: 'notice', style: { marginTop: '12px' } }, icon('link'), h('div', { class: 'grow' },
      h('strong', null, 'Send this link to your friend privately. It works once.'),
      h('code', { class: 'mono', style: { wordBreak: 'break-all' } }, r.link),
      h('div', null, h('button', { class: 'btn sm', onclick: async () => { await copyText(r.link); toast('Link copied'); } }, icon('copy', 'sm'), 'Copy link')))));
    label.value = '';
    await load();
  });

  const accept = h('button', { class: 'btn primary' }, icon('plug', 'sm'), 'Connect');
  accept.onclick = busy(accept, async () => {
    const f = await api('/api/friends/accept', { code: code.value });
    toast(`Connected to ${f.name}`);
    code.value = '';
    await load();
  });

  load().catch((e) => toast(e.message, { error: true }));
  // Requests from friends ("ask me each time") show up without reloading the page.
  const poll = setInterval(async () => {
    if (document.hidden) return;
    try { renderRequests((await api('/api/friends')).requests); } catch { /* next time */ }
  }, 5000);

  main.append(h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'Friends'), h('p', { class: 'muted' }, 'Connect your hub to friends’ hubs. Friends see nothing unless you allow it, and every look is logged.'))),
    requestsBox,
    h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'Your friends')), friendsBox),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Invite a friend')),
      h('div', { class: 'panel-body' },
        h('ol', { class: 'steps' },
          h('li', null, 'In Tailscale, share this computer with your friend: admin console › Machines › this computer › Share.'),
          h('li', null, 'Create a link here and send it to them. It expires, and only works once.'),
          h('li', null, 'They paste it into their own Tethernet. For both directions, they send you a link too.')),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, h('div', { style: { flex: '1 1 220px' } }, label), hours, invite),
        linkBox),
      invitesBox),
    h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Accept an invite')),
      h('div', { class: 'panel-body' }, code, h('div', { style: { marginTop: '8px' } }, accept))),
    h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'This hub')), meBox)));

  return () => { alive = false; clearInterval(poll); };
}
