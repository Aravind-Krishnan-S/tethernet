// "Tailscale account" panel (Devices page): see which account this computer is signed in to, switch to another one that was
// used before, add a new one, or sign out. Talks to /api/net/accounts (server/netaccounts.js).
import { h, icon, clear, api, toast, busy, copyText } from '../lib.js';

const CSS_HREF = '/css/tsaccount.css';
function loadCss() {
  if (document.querySelector(`link[href="${CSS_HREF}"]`)) return;
  document.head.append(h('link', { rel: 'stylesheet', href: CSS_HREF }));
}

/** { el, destroy() }. The panel hides itself when there is no Tailscale to ask. */
export function createAccountPanel() {
  loadCss();
  let data = null, alive = true, fastUntil = 0, timer = 0, loading = false;
  const body = h('div', { class: 'tsa-body' });
  const el = h('section', { class: 'panel tsa', 'aria-labelledby': 'tsa-h', hidden: true },
    h('div', { class: 'panel-head' }, h('div', null, h('h2', { id: 'tsa-h' }, 'Tailscale account'),
      h('p', { class: 'muted tsa-sub' }, 'The account this computer uses to reach your devices. Switch between accounts you have used before, or add another.'))),
    body);

  const label = (a) => a.login || 'Waiting for sign-in';
  // In the Tethernet app (this page is open on the computer itself) the hub opens the page in the default browser; from a
  // phone or another computer an ordinary link opens it right there.
  const onThisComputer = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  function openLink(url) {
    const a = h('a', { class: 'btn sm primary', href: url, target: '_blank', rel: 'noopener noreferrer' }, icon('external-link', 'sm'), 'Open sign-in page');
    if (onThisComputer) a.addEventListener('click', async (e) => { e.preventDefault(); try { await api('/api/net/accounts/open-login', {}); } catch (err) { toast(err.message); } });
    return a;
  }

  async function act(path, payload, doneText) {
    const r = await api(path, payload || {});
    data = r;
    fastUntil = Date.now() + 90_000; // check often for a while: a sign-in or a switch takes a moment to settle
    if (doneText) toast(doneText);
    render();
  }

  function row(a) {
    const sw = h('button', { class: 'btn sm', type: 'button' }, 'Switch');
    sw.onclick = busy(sw, async () => {
      const cur = data.accounts.find((x) => x.current);
      if (!confirm(`Switch to ${label(a)}?\n\nThis computer will leave ${cur?.tailnet || 'its current network'} and join ${a.tailnet || 'that account’s network'}. Phones and other devices that reach Tethernet through the current account must be signed in to the new one to keep reaching it.`)) return;
      await act('/api/net/accounts/switch', { id: a.id }, `Switched to ${label(a)}`);
    });
    const rm = h('button', { class: 'btn sm ghost', type: 'button', 'aria-label': `Remove ${label(a)}` }, icon('trash-2', 'sm'));
    rm.onclick = busy(rm, async () => {
      if (!confirm(`Remove ${label(a)} from this list?\n\nThis computer forgets that sign-in. You can add the account again later.`)) return;
      await act('/api/net/accounts/remove', { id: a.id, confirm: true }, 'Account removed');
    });
    return h('div', { class: 'tsa-row' },
      h('div', { class: 'tsa-who' }, h('strong', null, label(a)), h('span', { class: 'muted' }, a.tailnet || a.dnsName || '')),
      h('div', { class: 'tsa-actions' }, sw, data.mode === 'builtin' ? rm : null));
  }

  function render() {
    if (!data || data.mode === 'none') { el.hidden = true; return; }
    el.hidden = false;
    const cur = data.accounts.find((a) => a.current) || null;
    const others = data.accounts.filter((a) => !a.current && a.id);
    const waiting = data.state === 'NeedsLogin' || (cur && cur.signedOut);
    const kids = [];

    kids.push(h('div', { class: 'tsa-current' },
      h('span', { class: `dot ${data.state === 'Running' ? 'on' : ''}`, 'aria-hidden': 'true' }),
      h('div', { class: 'tsa-who' },
        h('strong', null, cur ? label(cur) : 'Not signed in'),
        h('span', { class: 'muted' }, [cur?.tailnet, cur?.dnsName, data.state && data.state !== 'Running' && !cur?.signedOut ? ({ NeedsLogin: 'Waiting for sign-in', Starting: 'Starting…', Stopped: 'Stopped' }[data.state] || data.state) : ''].filter(Boolean).join(' · ') || 'This computer')),
      cur && !cur.signedOut && data.mode === 'builtin' ? (() => {
        const out = h('button', { class: 'btn sm ghost', type: 'button' }, 'Sign out');
        out.onclick = busy(out, async () => {
          if (!confirm(`Sign out of ${label(cur)}?\n\nThis computer leaves its network until you sign in again.`)) return;
          await act('/api/net/accounts/signout', { confirm: true }, 'Signed out');
        });
        return out;
      })() : null));

    if (waiting && data.authURL) {
      const copy = h('button', { class: 'btn sm', type: 'button', onclick: () => copyText(data.authURL) }, icon('copy', 'sm'), 'Copy link');
      kids.push(h('div', { class: 'notice tsa-signin' }, icon('key-round'), h('div', { class: 'grow' },
        h('strong', null, 'Finish signing in. '), 'Open this link in a browser, sign in with the account you want, and come back. This page updates by itself.',
        h('div', { class: 'tsa-link' }, openLink(data.authURL), copy))));
    } else if (waiting && data.mode === 'builtin') {
      const again = h('button', { class: 'btn sm', type: 'button' }, 'Get a sign-in link');
      again.onclick = busy(again, () => act('/api/net/accounts/login', {}));
      kids.push(h('div', { class: 'notice tsa-signin' }, icon('key-round'), h('div', { class: 'grow' }, 'This computer isn’t signed in yet. ', again)));
    }

    if (others.length) kids.push(h('div', { class: 'tsa-list', role: 'list', 'aria-label': 'Other accounts' }, ...others.map(row)));

    if (data.canAdd) {
      const add = h('button', { class: 'btn', type: 'button' }, icon('plus'), 'Add another account');
      add.onclick = busy(add, async () => {
        if (!confirm('Add another Tailscale account?\n\nThis computer will leave its current network while you sign in to the new account. You can switch back afterwards.')) return;
        await act('/api/net/accounts/add', {}, 'Open the sign-in link to finish');
      });
      kids.push(h('div', { class: 'tsa-foot' }, add));
    } else if (data.mode === 'cli') {
      kids.push(h('p', { class: 'muted tsa-note' }, 'This computer uses the Tailscale app. To add or remove an account, use the Tailscale icon in the taskbar; switching works here.'));
    }
    clear(body, ...kids);
  }

  async function load() {
    if (loading || !alive) return;
    loading = true;
    try { data = await api('/api/net/accounts'); } catch { /* keep what we had; the page shows its own connection problems */ }
    loading = false;
    if (alive) render();
  }

  function tick() {
    if (!alive) return;
    if (!document.hidden) load();
    const fast = Date.now() < fastUntil || (data && data.state && data.state !== 'Running');
    timer = setTimeout(tick, fast ? 2000 : 15000);
  }
  load();
  timer = setTimeout(tick, 2000);

  return { el, destroy() { alive = false; clearTimeout(timer); } };
}
