// The [ + ] sheet: the things you start from anywhere. Each one opens the real feature; two (send a file, run a job) are small forms right here.
import { h, icon, clear, api, toast, busy, bytes, store } from './lib.js';
import { openSheet } from './sheet.js';
import { putFile, pool } from './transfer.js';
import { fleet } from './fleet.js';
import { openSceneEditor } from './scenes.js';

const enc = encodeURIComponent;

const go = (hash) => (sheet) => { sheet.close(); location.hash = hash; };

const ACTIONS = [
  { icon: 'file-up', title: 'Send a file', sub: 'Upload to this PC from this device', step: sendFileStep },
  { icon: 'play', title: 'Run a job', sub: 'Run a command on any device that can take jobs', step: (sheet) => runJobStep(sheet) },
  { icon: 'brain-circuit', title: 'Start a training run', sub: 'Train across devices, try settings, or split a job', run: go('/hub?train') },
  { icon: 'share-2', title: 'Share a model', sub: 'Let your other devices use an AI model on this PC', run: (sheet) => { store.set('aiTab', 'sharing'); go('/ai')(sheet); } },
  { icon: 'monitor', title: 'Open remote desktop', sub: 'See and control this PC’s screen', run: go('/device/self/remote') },
  { icon: 'square-terminal', title: 'Open the terminal', sub: 'A shell on this PC', run: go('/device/self/terminal') },
];

export function openPlus() {
  const sheet = openSheet({ title: 'New', sub: 'Start something', body: h('div') });
  const home = () => {
    sheet.setTitle('New', 'Start something');
    sheet.setBody(h('div', { class: 'plus-list' },
      ACTIONS.map((a) => h('button', {
        class: 'plus-item', type: 'button',
        onclick: () => (a.step ? a.step(sheet, home) : a.run(sheet)),
      }, h('span', { class: 'plus-icon' }, icon(a.icon, 'lg')), h('span', { class: 'plus-txt' }, h('strong', null, a.title), h('span', null, a.sub)), icon('chevron-right', 'sm muted'))),
      h('button', { class: 'plus-item minor', type: 'button', onclick: () => { sheet.close(); openSceneEditor(); } },
        h('span', { class: 'plus-icon' }, icon('sparkles', 'lg')), h('span', { class: 'plus-txt' }, h('strong', null, 'Make a scene'), h('span', null, 'One button that does several things at once')), icon('chevron-right', 'sm muted'))));
  };
  home();
  return sheet;
}

function backRow(sheet, back) {
  return h('button', { class: 'btn ghost sm sheet-back', type: 'button', onclick: back }, icon('arrow-left', 'sm'), 'Back');
}

function sendFileStep(sheet, back) {
  sheet.setTitle('Send a file', 'Goes to this PC’s Files folder.');
  const list = h('div', { class: 'queue send-queue', hidden: true });
  const picker = h('input', { type: 'file', multiple: true, hidden: true });
  const pick = h('button', { class: 'btn primary block', type: 'button', onclick: () => picker.click() }, icon('upload'), 'Choose files');
  const done = h('div', { class: 'send-done', hidden: true }, h('a', { class: 'btn', href: '#/files', onclick: () => sheet.close() }, icon('folder', 'sm'), 'Open Files'));
  const uploads = [];
  const draw = () => {
    list.hidden = !uploads.length;
    clear(list, uploads.map((u) => h('div', { class: 'queue-row' },
      h('span', { class: 'qn' }, u.name),
      h('span', { class: `qs ${u.state}` }, u.state === 'done' ? 'Done' : u.state === 'error' ? u.error : u.state === 'sending' ? `${Math.round((u.sent / (u.total || 1)) * 100)}%` : 'Waiting'),
      h('div', { class: 'meter' }, h('i', { style: { width: `${u.total ? (u.sent / u.total) * 100 : 0}%` } })))));
  };
  picker.onchange = async () => {
    const files = [...picker.files]; picker.value = '';
    if (!files.length) return;
    let root = 'files';
    try { const r = (await api('/api/files/roots')).roots; root = (r.find((x) => !x.readonly) || r[0] || { id: 'files' }).id; } catch { /* default */ }
    const items = files.map((f) => ({ file: f, name: f.name, sent: 0, total: f.size, state: 'waiting' }));
    uploads.push(...items); draw();
    await pool(items, 2, async (u) => {
      u.state = 'sending'; draw();
      try { await putFile(`/api/files/upload?root=${enc(root)}&path=&name=${enc(u.name)}`, u.file, { onProgress: (s, t) => { u.sent = s; u.total = t; draw(); } }); u.state = 'done'; u.sent = u.total; }
      catch (e) { u.state = 'error'; u.error = e.message; }
      draw();
    });
    const ok = items.filter((u) => u.state === 'done').length;
    toast(ok === items.length ? `Sent ${ok} file${ok === 1 ? '' : 's'}` : `${ok} of ${items.length} sent`, { error: ok !== items.length });
    done.hidden = false;
  };
  sheet.setBody(h('div', { class: 'plus-step' }, backRow(sheet, back), picker, pick, list, done,
    h('p', { class: 'muted' }, `Files up to ${bytes(2 * 1024 ** 3, 0)} usually work fine over Tailscale. To pick a folder first, open Files.`)));
}

export function runJobStep(sheet, back, preset) {
  sheet.setTitle('Run a job', 'Runs a command on a device and shows the output in Activity.');
  const cmd = h('textarea', { class: 'input mono', rows: 3, placeholder: 'Command to run, e.g.  python train.py', 'aria-label': 'Command', spellcheck: 'false', autocapitalize: 'off' });
  const workers = fleet.hub?.workers || [];
  const target = h('select', { class: 'input', 'aria-label': 'Run on' }, h('option', { value: '' }, 'Any available device'),
    workers.map((w) => h('option', { value: w.id, selected: w.id === preset }, `${w.name}${w.online ? '' : ' (offline)'}`)));
  const run = h('button', { class: 'btn primary block', type: 'button' }, icon('play'), 'Run');
  run.onclick = busy(run, async () => {
    if (!cmd.value.trim()) { cmd.focus(); throw new Error('Enter a command to run.'); }
    await api('/api/hub/jobs', { command: cmd.value, target: target.value || null, shell: 'auto', timeout_s: Number(store.get('jobTimeout', 600)) || 600 });
    toast('Job queued');
    fleet.refresh();
    sheet.close();
    location.hash = '/activity';
  });
  cmd.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') run.click(); });
  sheet.setBody(h('div', { class: 'plus-step' }, back && backRow(sheet, back), h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Command'), cmd), h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Run on'), target), run));
  setTimeout(() => cmd.focus(), 60);
}

/** A tile's "Run" button: the job sheet with that device already chosen. */
export function openRunJob(workerId) {
  const sheet = openSheet({ title: 'Run a job', body: h('div') });
  runJobStep(sheet, null, workerId);
}
