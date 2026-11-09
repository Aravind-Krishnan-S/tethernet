// Invite landing page. The invite lives in the URL fragment, which browsers never send to a server.
// This page only hands it to the visitor's own Tethernet; it calls no API.
(() => {
  const code = location.hash.slice(1);
  const $ = (id) => document.getElementById(id);
  let from = '';
  try { from = JSON.parse(atob(code.replace(/-/g, '+').replace(/_/g, '/'))).n || ''; } catch { /* shown as generic */ }
  if (!code) {
    $('title').textContent = 'This invite link is incomplete';
    $('lead').textContent = 'Ask your friend to copy the whole link again.';
    $('go').hidden = true; $('copy').disabled = true;
    return;
  }
  if (from) $('lead').textContent = `${from} wants to connect their Tethernet hub to yours.`;
  // Clear the fragment from the address bar so the secret isn't left in history if the tab is shared.
  history.replaceState(null, '', location.pathname);

  const mine = $('mine');
  try { mine.value = localStorage.getItem('tether.myHub') || ''; } catch { /* storage blocked */ }
  $('go').addEventListener('submit', (e) => {
    e.preventDefault();
    let u;
    try { u = new URL(mine.value.trim()); } catch { mine.setCustomValidity('Enter an address like https://your-pc.tailxxxx.ts.net'); mine.reportValidity(); return; }
    if (!/^https?:$/.test(u.protocol)) return;
    try { localStorage.setItem('tether.myHub', u.origin); } catch { /* fine */ }
    location.href = `${u.origin}/#/friends?invite=${code}`;
  });
  mine.addEventListener('input', () => mine.setCustomValidity(''));
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(code); $('copy').textContent = 'Copied'; } catch { prompt('Copy this invite:', code); }
  });
})();
