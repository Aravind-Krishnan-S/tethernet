// Scenes: named buttons that run a list of actions at once. Every action goes through a route that already exists.
import { h, icon, clear, api, toast, store, busyNow } from './lib.js';
import { fleet } from './fleet.js';
import { openSheet } from './sheet.js';

const FAN = [['silent', 'Silent'], ['balanced', 'Balanced'], ['turbo', 'Turbo'], ['manual', 'Manual']];
const POWER = [['efficiency', 'Best power efficiency'], ['balanced', 'Balanced'], ['performance', 'Best performance']];
const SHELLS = [['auto', 'Default'], ['powershell', 'PowerShell'], ['cmd', 'Command Prompt']];

// Windows holds the PC awake for as long as this process runs; stopping the job (Activity) lets it sleep again, and nothing in the settings changes.
const keepAwakeCommand = (hours) => `Add-Type -Namespace W -Name P -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'; [W.P]::SetThreadExecutionState(0x80000001) | Out-Null; Start-Sleep -Seconds ${Math.round(hours * 3600)}`;

/** Each action type: how it is labelled, its settings, and what it calls. `run(params)` throws with a plain message on failure. */
export const ACTIONS = {
  fan: {
    label: 'Set the fan profile', icon: 'fan', defaults: { mode: 'silent' },
    fields: [{ key: 'mode', label: 'Profile', options: FAN }],
    text: (p) => `Fan profile: ${FAN.find((x) => x[0] === p.mode)?.[1] || p.mode}`,
    run: (p) => api('/api/power/fan', { mode: p.mode }),
  },
  powermode: {
    label: 'Set the power mode', icon: 'gauge', defaults: { mode: 'balanced' },
    fields: [{ key: 'mode', label: 'Mode', options: POWER }],
    text: (p) => `Power mode: ${POWER.find((x) => x[0] === p.mode)?.[1] || p.mode}`,
    run: (p) => api('/api/power/mode', { mode: p.mode }),
  },
  lock: { label: 'Lock the PC', icon: 'lock', defaults: {}, fields: [], text: () => 'Lock the PC', run: () => api('/api/lock', {}) },
  screenoff: { label: 'Turn the screen off', icon: 'monitor-off', defaults: {}, fields: [], text: () => 'Screen off', run: () => api('/api/screen-off', {}) },
  keepawake: {
    label: 'Keep the PC awake', icon: 'coffee', defaults: { hours: 4 },
    fields: [{ key: 'hours', label: 'For', options: [[1, '1 hour'], [2, '2 hours'], [4, '4 hours'], [8, '8 hours'], [12, '12 hours']], number: true }],
    text: (p) => `Keep awake for ${p.hours} h`,
    async run(p) {
      const target = fleet.localWorkerId();
      if (!target) throw new Error('Keeping the PC awake needs this PC’s worker running (Hub › Devices that can run jobs).');
      const hours = Number(p.hours) || 4;
      await api('/api/hub/jobs', { title: `Keep awake for ${hours} h`, command: keepAwakeCommand(hours), shell: 'powershell', target, timeout_s: Math.round(hours * 3600) + 60 });
    },
  },
  command: {
    label: 'Run a saved command', icon: 'square-terminal', defaults: { command: '', shell: 'auto', target: 'local', title: '' },
    fields: [
      { key: 'command', label: 'Command', text: true, placeholder: 'e.g. python backup.py' },
      { key: 'target', label: 'Run on', devices: true },
      { key: 'shell', label: 'Shell', options: SHELLS },
    ],
    text: (p) => `Run: ${String(p.command || '(empty)').slice(0, 40)}`,
    async run(p) {
      if (!String(p.command || '').trim()) throw new Error('The saved command is empty.');
      const target = p.target === 'local' ? fleet.localWorkerId() : p.target || null;
      if (p.target === 'local' && !target) throw new Error('This PC’s worker isn’t running, so the command can’t start.');
      await api('/api/hub/jobs', { title: p.title || String(p.command).split('\n')[0].slice(0, 80), command: p.command, shell: p.shell || 'auto', target, timeout_s: 600 });
    },
  },
};

const ICONS = ['target', 'rocket', 'door-open', 'moon', 'coffee', 'sparkles', 'zap', 'flame', 'sun', 'leaf', 'bot', 'house'];

const EXAMPLES = () => [
  { id: 'focus', name: 'Focus', icon: 'target', actions: [{ type: 'powermode', mode: 'balanced' }, { type: 'fan', mode: 'silent' }] },
  { id: 'train', name: 'Train', icon: 'rocket', actions: [{ type: 'powermode', mode: 'performance' }, { type: 'fan', mode: 'turbo' }, { type: 'keepawake', hours: 8 }] },
  { id: 'leaving', name: 'Leaving', icon: 'door-open', actions: [{ type: 'powermode', mode: 'efficiency' }, { type: 'fan', mode: 'silent' }, { type: 'lock' }, { type: 'screenoff' }] },
];

export const loadScenes = () => { const s = store.get('scenes', null); return Array.isArray(s) ? s : EXAMPLES(); };
const saveScenes = (list) => store.set('scenes', list);

/** Runs a scene's actions in order. Keeps going when one fails and says which did. Returns { ok, failed: [text] }. */
export async function runScene(scene) {
  const failed = [];
  for (const a of scene.actions) {
    const def = ACTIONS[a.type];
    if (!def) { failed.push(`Unknown action ${a.type}`); continue; }
    try { await def.run(a); } catch (e) { failed.push(`${def.text(a)}: ${e.message}`); }
  }
  fleet.refresh();
  return { ok: scene.actions.length - failed.length, failed };
}

export async function runSceneWithToast(scene) {
  if (!scene.actions.length) { toast(`${scene.name} has no actions yet. Edit it to add some.`, { error: true }); return; }
  const r = await runScene(scene);
  if (!r.failed.length) toast(`${scene.name}: done`);
  else toast(`${scene.name}: ${r.ok} of ${scene.actions.length} done. ${r.failed[0]}${r.failed.length > 1 ? ` (+${r.failed.length - 1} more)` : ''}`, { error: true, ms: 7000 });
}

/** The row of scene chips on Home. { el, destroy } */
export function createSceneBar() {
  const row = h('div', { class: 'scene-row', role: 'group', 'aria-label': 'Scenes' });
  const redraw = () => {
    const scenes = loadScenes();
    clear(row,
      scenes.map((s) => {
        const b = h('button', { class: 'scene-chip', type: 'button', title: s.actions.map((a) => ACTIONS[a.type]?.text(a)).filter(Boolean).join(' · ') || 'No actions yet' }, icon(s.icon || 'sparkles', 'sm'), s.name);
        b.onclick = (e) => busyNow(e, () => runSceneWithToast(s));
        return b;
      }),
      h('button', { class: 'scene-chip ghost', type: 'button', onclick: () => openSceneEditor(redraw) }, icon('pencil', 'sm'), scenes.length ? 'Edit scenes' : 'Add a scene'));
  };
  redraw();
  const onChange = () => redraw();
  window.addEventListener('tether:scenes', onChange);
  return { el: row, destroy: () => window.removeEventListener('tether:scenes', onChange) };
}

function select(options, value, onChange, label) {
  const s = h('select', { class: 'input', 'aria-label': label }, options.map(([v, t]) => h('option', { value: String(v), selected: String(v) === String(value) }, t)));
  s.onchange = () => onChange(s.value);
  return s;
}

/** The editor sheet: rename, reorder, add and remove actions, delete scenes, start over from the examples. */
export function openSceneEditor(after) {
  let scenes = loadScenes().map((s) => ({ ...s, actions: s.actions.map((a) => ({ ...a })) }));
  const sheet = openSheet({ title: 'Scenes', sub: 'A scene is a button that does several things at once. Changes save as you make them.', wide: true, body: h('div'), onClose: () => { window.dispatchEvent(new Event('tether:scenes')); after?.(); } });
  const save = () => saveScenes(scenes);

  function draw() {
    const list = scenes.map((s, si) => {
      const name = h('input', { class: 'input', value: s.name, maxlength: 24, 'aria-label': `Name of scene ${si + 1}` });
      name.onchange = () => { s.name = name.value.trim() || s.name; save(); };
      const icons = select(ICONS.map((i) => [i, i.replace('-', ' ')]), s.icon || 'sparkles', (v) => { s.icon = v; save(); }, `Icon for ${s.name}`);
      const actions = s.actions.map((a, ai) => {
        const def = ACTIONS[a.type];
        if (!def) return null;
        const fields = def.fields.map((f) => {
          if (f.text) { const i = h('input', { class: 'input mono', value: a[f.key] || '', placeholder: f.placeholder, 'aria-label': f.label, spellcheck: 'false' }); i.onchange = () => { a[f.key] = i.value; save(); }; return i; }
          if (f.devices) {
            const opts = [['local', 'This PC'], ...(fleet.hub?.workers || []).filter((w) => !w.local).map((w) => [w.id, w.name])];
            return select(opts, a[f.key], (v) => { a[f.key] = v; save(); }, f.label);
          }
          return select(f.options, a[f.key], (v) => { a[f.key] = f.number ? Number(v) : v; save(); }, f.label);
        });
        const move = (d) => () => { const j = ai + d; if (j < 0 || j >= s.actions.length) return; [s.actions[ai], s.actions[j]] = [s.actions[j], s.actions[ai]]; save(); draw(); };
        return h('li', { class: 'scene-action' },
          h('span', { class: 'sa-name' }, icon(def.icon, 'sm'), def.label),
          h('span', { class: 'sa-fields' }, fields),
          h('span', { class: 'sa-btns' },
            h('button', { class: 'btn ghost icon-only sm', type: 'button', 'aria-label': 'Move up', title: 'Move up', disabled: ai === 0, onclick: move(-1) }, icon('arrow-up', 'sm')),
            h('button', { class: 'btn ghost icon-only sm', type: 'button', 'aria-label': 'Move down', title: 'Move down', disabled: ai === s.actions.length - 1, onclick: move(1) }, icon('arrow-down', 'sm')),
            h('button', { class: 'btn ghost icon-only sm', type: 'button', 'aria-label': `Remove ${def.label}`, title: 'Remove', onclick: () => { s.actions.splice(ai, 1); save(); draw(); } }, icon('x', 'sm'))));
      });
      const adder = h('select', { class: 'input', 'aria-label': `Add an action to ${s.name}` }, h('option', { value: '' }, 'Add an action…'),
        Object.entries(ACTIONS).map(([k, d]) => h('option', { value: k }, d.label)));
      adder.onchange = () => { if (!adder.value) return; s.actions.push({ type: adder.value, ...structuredClone(ACTIONS[adder.value].defaults) }); save(); draw(); };
      const del = h('button', { class: 'btn sm danger', type: 'button', onclick: () => { if (!confirm(`Delete the scene “${s.name}”?`)) return; scenes.splice(si, 1); save(); draw(); } }, icon('trash-2', 'sm'), 'Delete');
      const run = h('button', { class: 'btn sm', type: 'button', onclick: (e) => busyNow(e, () => runSceneWithToast(s)) }, icon('play', 'sm'), 'Run now');
      return h('section', { class: 'scene-card' },
        h('div', { class: 'scene-head' }, icons, name, run, del),
        actions.length ? h('ol', { class: 'scene-actions' }, actions) : h('p', { class: 'muted' }, 'No actions yet.'),
        adder);
    });
    const add = h('button', { class: 'btn', type: 'button', onclick: () => { scenes.push({ id: `s${Date.now()}`, name: 'New scene', icon: 'sparkles', actions: [] }); save(); draw(); } }, icon('plus', 'sm'), 'New scene');
    const reset = h('button', { class: 'btn ghost', type: 'button', onclick: () => { if (!confirm('Bring back Focus, Train and Leaving and remove your own scenes?')) return; scenes = EXAMPLES(); store.set('scenes', null); draw(); } }, icon('rotate-ccw', 'sm'), 'Start over with the examples');
    sheet.setBody(h('div', { class: 'scene-editor' }, list.length ? list : h('p', { class: 'muted' }, 'No scenes. Add one below.'), h('div', { class: 'scene-foot' }, add, reset),
      h('p', { class: 'muted scene-note' }, 'Fan profiles need fan control turned on (Power tab of this PC). Keep awake and saved commands run as jobs, so they show up in Activity and can be stopped there.')));
  }
  draw();
}
