// The power controls (power mode, power plan, fan profile and the fan helper permission). Shared by Live (opened with "Change")
// and the Power tab of a device sheet. Moved out of live.js unchanged in behaviour.
import { h, icon, clear, api, toast, busyNow, copyText } from '../lib.js';
import { live } from '../state.js';

export function createPowerControls() {
  const el = h('div', { class: 'power-box', hidden: true });
  let powerBusy = false;
  let fanPoll = 0; // re-checks while Windows is asking for permission or the installer is running
  async function load() {
    if (powerBusy) return;
    let d;
    try { d = await api('/api/power'); } catch (e) { clear(el, h('p', { class: 'muted' }, e.message)); return; }
    const p = live.latest?.power || {};
    const act = (fn, done) => (e) => {
      powerBusy = true;
      // busy() shows errors itself; the success toast only follows a call that worked.
      return busyNow(e, async () => { await fn(); toast(done()); }).finally(() => { powerBusy = false; load(); });
    };
    const seg = (items, current, onPick) => h('div', { class: 'seg', role: 'group' }, items.map((it) =>
      h('button', { type: 'button', 'aria-pressed': String(it.name === current), onclick: onPick(it) }, it.label || it.name)));

    const planSel = h('select', { class: 'input', 'aria-label': 'Power plan', style: { width: 'auto' } }, d.plans.map((pl) => h('option', { value: pl.guid, selected: pl.active }, pl.name)));
    planSel.onchange = async () => {
      try { const r = await api('/api/power/plan', { guid: planSel.value }); toast(`Power plan: ${r.plan}`); } catch (err) { toast(err.message, { error: true }); }
    };

    const fan = d.fan, rq = fan.request;
    const waiting = !!rq && ['asking', 'working'].includes(rq.state);
    const fanOrder = ['silent', 'balanced', 'turbo', 'manual']; // quiet to fast; Manual is the profile set up in Armoury Crate
    const fanModes = Object.entries(fan.modes || {}).map(([key, name]) => ({ key, name })).sort((a, b) => fanOrder.indexOf(a.key) - fanOrder.indexOf(b.key));

    // The same thing as a command, for when the Windows prompt doesn't show.
    const byHand = (command) => h('details', { class: 'fan-hand' }, h('summary', null, 'No prompt? Do it yourself'),
      h('p', { class: 'muted' }, 'Open PowerShell as administrator (Start menu › type PowerShell › Run as administrator) and paste:'),
      h('div', { class: 'codeblock' }, h('div', { class: 'cb-head' }, h('span', null, 'PowerShell (administrator)'),
        h('button', { class: 'copy', 'aria-label': 'Copy command', onclick: () => copyText(command) }, icon('copy', 'sm'))), h('pre', null, command)));

    // Starts the one Windows prompt, then keeps checking until it has been answered and the installer has finished.
    const ask = (action, confirmText, sent) => async (e) => {
      if (!confirm(confirmText)) return;
      await busyNow(e, async () => { await api(`/api/power/fan/${action}`, {}); toast(sent); });
      load();
    };

    let fanRow;
    if (!fan.available) fanRow = null;
    else if (waiting) {
      fanRow = h('div', { class: 'notice' }, icon('loader-circle', 'spin'), h('div', { class: 'grow' },
        h('span', null, h('strong', null, rq.state === 'asking' ? 'Waiting for your answer on the laptop… ' : 'Setting it up… '),
          rq.state === 'asking'
            ? 'A Windows permission prompt should be open now. If you don’t see it, look for a flashing shield in the taskbar.'
            : 'Windows said yes. This takes a few seconds.'),
        rq.state === 'asking' && byHand(rq.action === 'allow' ? fan.commands.allow : fan.commands.revoke)));
    } else if (fan.allowed) {
      const current = fan.current?.key ? fan.modes[fan.current.key] : p.fanMode?.name;
      fanRow = h('div', { class: 'grow fan-on' },
        // Installed and allowed, but nothing has been written for a minute: the helper has stopped. Starting it again is the
        // same one-prompt install, which now waits for the old copy to go and checks that the new one really runs.
        fan.running === false && h('div', { class: 'notice' }, icon('circle-alert'), h('div', { class: 'grow' },
          h('span', null, h('strong', null, 'The fan helper isn’t running. '), 'Profiles can’t be changed until it is.'),
          h('div', null, h('button', { class: 'btn sm', onclick: ask('enable', 'Windows will ask for administrator permission once to start the fan helper again. Continue?', 'Approve the Windows prompt on the laptop') }, 'Restart helper')))),
        seg(fanModes, current, (it) => (it.key === 'manual' && !fan.manual?.learned
          ? () => toast('Manual isn’t set up yet. Use “Learn Manual” just below.', { error: true })
          : act(() => api('/api/power/fan', { mode: it.key }), () => `Fan profile: ${it.name}`))),
        // Manual is the mode the laptop's fan key selects after Turbo, using the profile set up in Armoury Crate. Its firmware
        // value differs between models, so Tethernet asks the laptop once instead of guessing.
        !fan.manual?.learned && h('div', { class: 'muted fan-state' }, icon('circle-help', 'sm'),
          ' Manual isn’t set up yet. Press your laptop’s fan key until Manual is selected, then ',
          h('button', { class: 'link-btn', type: 'button', onclick: async (e) => {
            if (!confirm('Is your laptop set to Manual right now? (Press its fan key until Manual is selected.) Tethernet will remember the mode the laptop reports as Manual, and use it when you choose Manual here.')) return;
            await busyNow(e, async () => { const r = await api('/api/power/fan/manual/learn', {}); toast(`Manual is set up (mode ${r.value})`); });
            load();
          } }, 'Learn Manual')),
        h('div', { class: 'muted fan-state' }, icon('shield-check', 'sm'), ' Fan control is on. It stays on, also after a restart, until you turn it off. ',
          h('button', { class: 'link-btn', type: 'button', onclick: ask('disable', 'Windows will ask for administrator permission once more to turn fan control off. Fan speeds will keep showing. Continue?', 'Approve the Windows prompt on the laptop.') }, 'Turn off…')),
        rq && ['cancelled', 'failed'].includes(rq.state) && rq.action === 'revoke' && h('div', { class: 'error-text' }, icon('circle-alert', 'sm'), rq.message || 'That didn’t work.'),
        fan.lastRequest?.error && h('div', { class: 'error-text' }, icon('circle-alert', 'sm'), `The laptop said: ${fan.lastRequest.error}`));
    } else {
      const failed = rq && ['cancelled', 'failed'].includes(rq.state) && rq.action === 'allow';
      fanRow = h('div', { class: 'notice' }, icon('shield-check'), h('div', { class: 'grow' },
        h('span', null, h('strong', null, 'Fan profile control is off. '), 'ASUS only lets administrators change the fan profile, so Tethernet needs a small helper that runs with administrator rights. It accepts only three words (Silent, Performance, Turbo) and nothing else. You give permission once, and it stays on until you turn it off here. This is optional: you can leave it off and use Armoury Crate instead.'),
        failed && h('div', { class: 'error-text' }, icon('circle-alert', 'sm'), (rq.message || 'That didn’t work.') + ' Nothing was changed.'),
        h('div', null, h('button', { class: 'btn sm', onclick: ask('enable', 'Windows will ask for administrator permission on the laptop, once. After that Tethernet can switch the fan profile until you turn it off here. Continue?', 'Look for the Windows permission prompt on the laptop.') }, failed ? 'Try again' : 'Allow fan control…')),
        failed && byHand(fan.commands.allow)));
    }

    clearTimeout(fanPoll);
    if (waiting) fanPoll = setTimeout(load, 1500);

    clear(el,
      h('div', { class: 'power-row' }, h('span', { class: 'k' }, 'Power mode'),
        seg(d.modes, p.mode, (m) => act(() => api('/api/power/mode', { mode: m.key }), () => `Power mode: ${m.name}`))),
      d.plans.length > 0 && h('div', { class: 'power-row' }, h('span', { class: 'k' }, 'Power plan'), planSel),
      fanRow && h('div', { class: 'power-row' }, h('span', { class: 'k' }, 'Fan profile'), fanRow));
  }

  return { el, load, destroy() { clearTimeout(fanPoll); } };
}
