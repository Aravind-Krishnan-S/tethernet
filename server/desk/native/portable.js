// Linux / macOS side of the desk helper, with the shell tools PhoneBox's Unix code used when they are installed:
// playerctl (media), wpctl / pactl / osascript (master volume), xdotool / wtype / osascript (keys), ffplay / mpv /
// vlc / afplay (soundboard and radio), upower (batteries), /proc (microphone and camera use). Anything else throws,
// so callers fall back to PhoneBox's "unavailable" states (ControlDeck.Portable.cs).
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MAC = process.platform === 'darwin';
const which = (name) => {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const f = path.join(dir, name);
    try { if (fs.statSync(f).isFile()) return f; } catch { /* not here */ }
  }
  return null;
};
const has = {};
for (const t of ['playerctl', 'wpctl', 'pactl', 'xdotool', 'wtype', 'ffplay', 'mpv', 'cvlc', 'vlc', 'afplay', 'upower', 'osascript']) has[t] = which(t);

export const available = process.platform !== 'win32' && Object.values(has).some(Boolean);

const run = (cmd, args, timeoutMs = 4000) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
    if (err) reject(new Error((stderr || err.message).toString().trim().split('\n')[0] || 'command failed')); else resolve(stdout.toString());
  });
});
const unsupported = (method) => { throw new Error(`${method} is only available on Windows`); };

// ---------------------------------------------------------------- media (playerctl, MPRIS)
async function mediaSnapshot() {
  if (!has.playerctl) return null;
  let out;
  try { out = await run(has.playerctl, ['metadata', '--format', '{{playerName}}\t{{status}}\t{{title}}\t{{artist}}\t{{album}}\t{{position}}\t{{mpris:length}}']); } catch { return null; }
  const [app, status, title, artist, album, pos, len] = out.replace(/\n$/, '').split('\t');
  if (!app) return null;
  return { app, title: title || '', artist: artist || '', album: album || '', playing: status === 'Playing', posMs: Math.round((+pos || 0) / 1000), durMs: Math.round((+len || 0) / 1000), artId: 0, canSeek: +len > 0 };
}
async function mediaAction(action, ms) {
  if (!has.playerctl) unsupported('media.action');
  const map = { play: ['play'], pause: ['pause'], toggle: ['play-pause'], playpause: ['play-pause'], next: ['next'], prev: ['previous'] };
  if (action === 'seek') { if (!(ms >= 0)) return false; await run(has.playerctl, ['position', String(ms / 1000)]); return true; }
  if (!map[action]) return false;
  await run(has.playerctl, map[action]);
  return true;
}
async function mediaArt() {
  if (!has.playerctl) return null;
  try {
    const url = (await run(has.playerctl, ['metadata', 'mpris:artUrl'])).trim();
    if (!url.startsWith('file://')) return null;
    const file = decodeURIComponent(new URL(url).pathname);
    const st = fs.statSync(file);
    if (st.size > 8 * 1024 * 1024) return null;
    const mime = /\.png$/i.test(file) ? 'image/png' : 'image/jpeg';
    return { mime, base64: fs.readFileSync(file).toString('base64') };
  } catch { return null; }
}

// ---------------------------------------------------------------- master volume
async function audioSnapshot() {
  if (MAC && has.osascript) {
    const v = (await run(has.osascript, ['-e', 'output volume of (get volume settings)'])).trim();
    const m = (await run(has.osascript, ['-e', 'output muted of (get volume settings)'])).trim();
    return { volume: Math.round(+v || 0), muted: m === 'true', canControl: v !== 'missing value' };
  }
  if (has.wpctl) {
    const out = await run(has.wpctl, ['get-volume', '@DEFAULT_AUDIO_SINK@']);
    const m = /Volume:\s*([\d.]+)/.exec(out);
    if (m) return { volume: Math.round(+m[1] * 100), muted: /MUTED/.test(out), canControl: true };
  }
  if (has.pactl) {
    const v = await run(has.pactl, ['get-sink-volume', '@DEFAULT_SINK@']);
    const m = await run(has.pactl, ['get-sink-mute', '@DEFAULT_SINK@']);
    return { volume: +(/(\d+)%/.exec(v)?.[1] || 0), muted: /yes/.test(m), canControl: true };
  }
  unsupported('audio.snapshot');
}
async function audioSet({ level, op }) {
  const cur = await audioSnapshot();
  let target = null;
  let mute = null;
  if (op === 'mute') mute = true; else if (op === 'unmute') mute = false; else if (op === 'toggle') mute = !cur.muted;
  else if (op === 'up') target = cur.volume + 5; else if (op === 'down') target = cur.volume - 5;
  else if (level != null) target = +level; else throw new Error('give a level or an op');
  if (target != null) target = Math.max(0, Math.min(100, Math.round(target)));
  if (MAC && has.osascript) {
    if (target != null) await run(has.osascript, ['-e', `set volume output volume ${target}`]);
    if (mute != null) await run(has.osascript, ['-e', `set volume output muted ${mute}`]);
  } else if (has.wpctl) {
    if (target != null) await run(has.wpctl, ['set-volume', '@DEFAULT_AUDIO_SINK@', `${target}%`]);
    if (mute != null) await run(has.wpctl, ['set-mute', '@DEFAULT_AUDIO_SINK@', mute ? '1' : '0']);
  } else if (has.pactl) {
    if (target != null) await run(has.pactl, ['set-sink-volume', '@DEFAULT_SINK@', `${target}%`]);
    if (mute != null) await run(has.pactl, ['set-sink-mute', '@DEFAULT_SINK@', mute ? '1' : '0']);
  } else unsupported('audio.set');
  return audioSnapshot();
}
// The Control Deck sees one "System output" device, as ControlDeck.Portable.cs reports it.
async function audioMixer() {
  try {
    const a = await audioSnapshot();
    return { available: true, error: null, devices: [{ id: 'default', name: 'System output', direction: 'output', default: true, volume: a.volume, muted: a.muted, peak: 0, channels: 1, canControl: a.canControl }], sessions: [] };
  } catch { return { available: false, error: 'Audio backend is unavailable', devices: [], sessions: [] }; }
}

// ---------------------------------------------------------------- keys
const MODS = ['ctrl', 'shift', 'alt', 'win'];
const ALIAS = { control: 'ctrl', ctl: 'ctrl', cmd: 'win', command: 'win', super: 'win', meta: 'win', windows: 'win', option: 'alt', opt: 'alt', return: 'enter', escape: 'esc', del: 'delete', pgup: 'pageup', pgdn: 'pagedown', play: 'playpause', pause: 'playpause', next: 'nexttrack', prev: 'prevtrack', volup: 'volumeup', voldown: 'volumedown' };
const XNAME = { enter: 'Return', tab: 'Tab', esc: 'Escape', space: 'space', backspace: 'BackSpace', delete: 'Delete', insert: 'Insert', home: 'Home', end: 'End', pageup: 'Prior', pagedown: 'Next', up: 'Up', down: 'Down', left: 'Left', right: 'Right', printscreen: 'Print', minus: 'minus', equals: 'equal', comma: 'comma', period: 'period', slash: 'slash', semicolon: 'semicolon', playpause: 'XF86AudioPlay', nexttrack: 'XF86AudioNext', prevtrack: 'XF86AudioPrev', mute: 'XF86AudioMute', volumeup: 'XF86AudioRaiseVolume', volumedown: 'XF86AudioLowerVolume' };
const MACCODE = { enter: 36, tab: 48, esc: 53, space: 49, backspace: 51, delete: 117, home: 115, end: 119, pageup: 116, pagedown: 121, up: 126, down: 125, left: 123, right: 124 };
function parseKeys(spec) {
  const combos = String(spec).split(',').map((p) => p.trim()).filter(Boolean).map((part) => {
    const keys = part.split('+').map((k) => k.trim().toLowerCase()).filter(Boolean).map((k) => ALIAS[k] || k);
    if (keys.filter((k) => !MODS.includes(k)).length > 1) throw new Error(`"${part}" has more than one key besides Ctrl / Shift / Alt / Win`);
    for (const k of keys) if (!MODS.includes(k) && !(XNAME[k] || /^[a-z0-9]$/.test(k) || /^f([1-9]|1\d|2[0-4])$/.test(k))) throw new Error(`unknown key "${k}"`);
    return keys;
  });
  if (!combos.length) throw new Error('no keys given');
  return combos;
}
async function keysSend(spec) {
  for (const combo of parseKeys(spec)) {
    if (MAC && has.osascript) {
      const key = combo.find((k) => !MODS.includes(k));
      if (!key) throw new Error('only modifier keys given');
      const mods = combo.filter((k) => MODS.includes(k)).map((m) => ({ win: 'command down', ctrl: 'control down', alt: 'option down', shift: 'shift down' })[m]);
      const using = mods.length ? ` using {${mods.join(', ')}}` : '';
      const action = MACCODE[key] != null ? `key code ${MACCODE[key]}` : /^[a-z0-9]$/.test(key) ? `keystroke "${key}"` : null;
      if (!action) throw new Error(`${key} cannot be sent on macOS`);
      await run(has.osascript, ['-e', `tell application "System Events" to ${action}${using}`], 5000);
    } else if (has.xdotool && !process.env.WAYLAND_DISPLAY) {
      await run(has.xdotool, ['key', '--clearmodifiers', combo.map((k) => (k === 'win' ? 'super' : MODS.includes(k) ? k : XNAME[k] || (/^f\d+$/.test(k) ? k.toUpperCase() : k))).join('+')]);
    } else if (has.wtype) {
      const mods = combo.filter((k) => MODS.includes(k)).map((m) => (m === 'win' ? 'logo' : m));
      const key = combo.find((k) => !MODS.includes(k));
      const args = [];
      for (const m of mods) args.push('-M', m);
      if (key) args.push('-k', XNAME[key] || key);
      for (const m of [...mods].reverse()) args.push('-m', m);
      await run(has.wtype, args);
    } else if (has.xdotool) {
      await run(has.xdotool, ['key', '--clearmodifiers', combo.join('+')]);
    } else throw new Error('sending keys needs xdotool (X11) or wtype (Wayland)');
  }
  return true;
}
async function keysType(text) {
  if (MAC && has.osascript) { await run(has.osascript, ['-e', `tell application "System Events" to keystroke "${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`], 5000); return true; }
  if (has.xdotool && !process.env.WAYLAND_DISPLAY) { await run(has.xdotool, ['type', '--delay', '8', '--', String(text)], 15000); return true; }
  if (has.wtype) { await run(has.wtype, ['--', String(text)], 15000); return true; }
  throw new Error('typing needs xdotool (X11) or wtype (Wayland)');
}

// ---------------------------------------------------------------- privacy (PrivacyMonitor.cs, Linux)
function privacySnapshot() {
  if (MAC) return { mic: null, camera: null, micApps: [], cameraApps: [] };
  const mic = new Set(), cam = new Set();
  const comm = (pid) => { try { return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch { return null; } };
  try {
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, e.name);
        if (e.isDirectory()) walk(f);
        else if (e.name === 'status' && /c\/sub/.test(f)) {
          const t = fs.readFileSync(f, 'utf8');
          if (!t.includes('state: RUNNING')) continue;
          const pid = /owner_pid\s*:\s*(\d+)/.exec(t)?.[1];
          mic.add((pid && comm(pid)) || 'microphone');
        }
      }
    };
    if (fs.existsSync('/proc/asound')) walk('/proc/asound');
  } catch { /* no ALSA */ }
  try {
    if (fs.readdirSync('/dev').some((n) => n.startsWith('video'))) {
      for (const pid of fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
        try {
          for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
            if (fs.readlinkSync(`/proc/${pid}/fd/${fd}`).startsWith('/dev/video')) { cam.add(comm(pid) || pid); break; }
          }
        } catch { /* another user's process */ }
      }
    }
  } catch { /* no /proc */ }
  return { mic: mic.size > 0, camera: cam.size > 0, micApps: [...mic], cameraApps: [...cam] };
}

// ---------------------------------------------------------------- soundboard and radio (CLI players)
const sounds = new Map();
function player(stream) {
  for (const t of ['ffplay', 'mpv', 'cvlc', 'vlc']) if (has[t]) return t;
  if (!stream && MAC && has.afplay) return 'afplay';
  return null;
}
function soundPlay({ id, target, volume = 100 }) {
  if (!id || !target) throw new Error('Nothing to play');
  const stream = /^https?:\/\//i.test(target);
  if (!stream && !fs.existsSync(target)) throw new Error('Sound file not found');
  const kind = player(stream);
  if (!kind) throw new Error('Install ffplay, mpv, or vlc for audio playback');
  const v = Math.max(0, Math.min(100, Math.round(+volume || 0)));
  const args = {
    ffplay: ['-nodisp', '-autoexit', '-vn', '-sn', '-loglevel', 'error', '-volume', String(v), '-i', target],
    mpv: ['--no-config', '--no-terminal', '--no-video', '--really-quiet', `--volume=${v}`, '--', target],
    afplay: ['-v', String(v / 100), target],
  }[kind] || ['--intf', 'dummy', '--no-one-instance', '--play-and-exit', '--no-video', '--quiet', `--gain=${v / 100}`, '--', target];
  soundStop(id);
  const p = spawn(has[kind], args, { stdio: 'ignore' });
  p.unref();
  sounds.set(id, p);
  p.on('exit', () => { if (sounds.get(id) === p) sounds.delete(id); });
  p.on('error', () => { if (sounds.get(id) === p) sounds.delete(id); });
  return true;
}
function soundStop(id) {
  for (const [k, p] of sounds) if (!id || k === id) { sounds.delete(k); try { p.kill(); } catch { /* gone */ } }
  return true;
}

// ---------------------------------------------------------------- batteries (BatteryMonitor.cs, upower)
async function batteries() {
  if (!has.upower) return [];
  const list = [];
  for (const dev of (await run(has.upower, ['-e'])).split('\n').map((s) => s.trim()).filter(Boolean)) {
    if (dev.endsWith('DisplayDevice') || dev.includes('line_power')) continue;
    const info = await run(has.upower, ['-i', dev]).catch(() => '');
    const field = (k) => info.split('\n').map((l) => l.trim()).find((l) => l.startsWith(k + ':'))?.slice(k.length + 1).trim();
    const level = parseInt(field('percentage') || '', 10);
    if (!Number.isFinite(level) || field('present') === 'no') continue;
    const file = path.basename(dev);
    const kind = file.startsWith('battery_') ? 'laptop' : file.startsWith('mouse_') ? 'mouse' : file.startsWith('keyboard_') ? 'keyboard'
      : /^(headset|headphones)_/.test(file) ? 'headphones' : file.startsWith('gaming_input_') ? 'controller' : null;
    const state = field('state');
    list.push({ name: kind === 'laptop' ? 'This laptop' : field('model') || file, level: Math.max(0, Math.min(100, level)), kind, charging: state == null ? null : /^(charging|fully-charged)$/.test(state) });
  }
  return list;
}

export async function call(method, args = {}) {
  if (!available) throw new Error(`${method}: the desk helper isn't available on this computer.`);
  switch (method) {
    case 'ping': return 'pong';
    case 'media.snapshot': return mediaSnapshot();
    case 'media.action': return mediaAction(args.action, args.ms);
    case 'media.art': return mediaArt();
    case 'media.sessions': {
      const m = await mediaSnapshot();
      return m ? [{ id: 'current', name: m.app, title: m.title, playing: m.playing, position: m.posMs, duration: m.durMs, canSeek: m.canSeek, canShuffle: false, canRepeat: false, shuffle: false, repeat: 'None' }] : [];
    }
    case 'media.control': {
      if (args.id !== 'current') return { ok: false, wasPlaying: false };
      const before = await mediaSnapshot();
      const op = args.op === 'playpause' ? 'toggle' : args.op;
      return { ok: await mediaAction(op, args.value).catch(() => false), wasPlaying: !!before?.playing };
    }
    case 'audio.snapshot': return audioSnapshot();
    case 'audio.set': return audioSet(args);
    case 'audio.mixer': return audioMixer();
    case 'audio.device': {
      if (args.id !== 'default' || args.channel != null) return false;
      if (args.volume != null) await audioSet({ level: args.volume });
      if (args.muted != null) await audioSet({ op: args.muted ? 'mute' : 'unmute' });
      return true;
    }
    case 'keys.send': return keysSend(args.combo ?? '');
    case 'keys.type': return keysType(args.text ?? '');
    case 'privacy.snapshot': return privacySnapshot();
    case 'sound.play': return soundPlay(args);
    case 'sound.stop': return soundStop(args.id);
    case 'sound.state': return [...sounds.keys()];
    case 'sound.available': return { file: !!player(false), stream: !!player(true) };
    case 'battery.list': return batteries();
    case 'midi.ports': case 'display.list': return [];
    default: return unsupported(method);
  }
}

export function stop() { soundStop(null); }
