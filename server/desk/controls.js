// The desk panel's Control Deck (PhoneBox's ControlDeck*.cs and its routes in Program.cs): one state answer for the
// 58 Control Deck widgets, and commands that only name things the signed-in user configured (bindings, shortcuts,
// profiles) or that exist on this computer right now (audio devices and sessions, media players, monitors, power
// plans). Executable paths, arguments and credentials stay on the hub. Power actions need the "allow power" opt-in
// and a hold-to-confirm nonce; listening to the PC's audio needs its own opt-in. Windows does the native work through
// native/ (helper.cs); Linux and macOS get what their shell tools allow, everything else reports "unavailable".
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import * as native from './native/index.js';
import * as tasks from './integrations/tasks.js';
import * as obs from './integrations/obs.js';
import * as docker from './integrations/docker.js';
import * as ha from './integrations/ha.js';
import * as batteries from './integrations/batteries.js';
import * as spotify from './integrations/spotify.js';
import * as radio from './integrations/radio.js';
import { actions, configEvents, controlsCfg, enabled, httpError, localOnly, profiles, sendJson, shortcuts } from './integrations/util.js';
import { coverId } from './artlookup.js';
import { audit } from '../security.js';
import { lockWorkstation } from '../apps.js';
import * as power from '../power.js';

const WIN = process.platform === 'win32';
const PLATFORM = WIN ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
const actionResults = new Map();
const ok = (extra = {}) => ({ ok: true, error: null, lease: null, ...extra });
const no = (error) => ({ ok: false, error, lease: null });

const call = (method, args, ms) => native.call(method, args, ms);

// ---------------------------------------------------------------- audio (cached briefly: every widget polls the same state)
let audioCache = null, audioAt = 0, audioReading = null;
const NO_AUDIO = { available: false, error: 'Audio is unavailable on this computer', devices: [], sessions: [] };
async function audio(fresh = false) {
  if (!fresh && audioCache && Date.now() - audioAt < 400) return audioCache;
  if (!native.available) return NO_AUDIO;
  audioReading ??= call('audio.mixer', {}, 6000)
    .then((a) => { audioCache = a; audioAt = Date.now(); return a; })
    .catch(() => ({ ...NO_AUDIO, error: 'Windows audio is unavailable' }))
    .finally(() => { audioReading = null; });
  return audioReading;
}
const invalidate = () => { audioCache = null; };

// ---------------------------------------------------------------- hardware discovery (monitors, power plans, MIDI): background, 30 s
let hardware = { monitors: [], powerPlans: [], midi: [] };
let hardwareAt = 0, hardwareJob = null;
function refreshHardware() {
  if (hardwareJob || Date.now() - hardwareAt < 30_000) return;
  hardwareAt = Date.now();
  hardwareJob = (async () => {
    const [monitors, plans, midi] = await Promise.all([
      WIN && native.available ? call('display.list', {}, 15_000).catch(() => null) : [],
      power.plans().catch(() => []),
      WIN && native.available ? call('midi.ports', {}, 15_000).catch(() => null) : [],
    ]);
    hardware = {
      monitors: monitors ?? hardware.monitors,
      powerPlans: plans.map((p) => ({ id: p.guid, name: p.name, kind: 'power-plan', state: p.active ? 'Active' : 'Available', available: true, rev: null })),
      midi: midi ?? hardware.midi,
    };
  })().finally(() => { hardwareJob = null; });
}

// ---------------------------------------------------------------- shortcuts
const isAddress = (cmd) => /^[a-z][a-z0-9+.-]+:/i.test(String(cmd || '')) && !/^[a-z]:[\\/]/i.test(String(cmd || ''));
let runningCache = { at: 0, map: {} };
async function runningMap() {
  if (Date.now() - runningCache.at < 2000) return runningCache.map;
  const names = shortcuts().map((s) => s.cmd).filter((c) => c && !String(c).startsWith('builtin:') && !isAddress(c) && path.parse(c).name);
  let map = {};
  if (WIN && native.available && names.length) map = await call('window.running', { names }, 4000).catch(() => ({}));
  runningCache = { at: Date.now(), map };
  return map;
}
const shortcutKind = (cmd) => (cmd === 'builtin:keys' ? 'keys' : cmd === 'builtin:text' ? 'text' : cmd === 'builtin:macro' ? 'macro' : String(cmd || '').startsWith('builtin:') ? 'shortcut' : 'app');

// The core worker may export its own shortcut runner (the desk's shortcut keys); the Control Deck uses it when there.
let coreRunner;
async function coreRun() {
  if (coreRunner === undefined) { try { coreRunner = (await import('./core.js')).runShortcut || null; } catch { coreRunner = null; } }
  return coreRunner;
}
const remembered = new Map();

/** Runs a configured shortcut (Shortcuts.cs Execute). Throws with a plain message on failure. */
async function execute(sc, depth = 0) {
  const args = sc.args ?? '';
  switch (sc.cmd) {
    case 'builtin:keys': await call('keys.send', { combo: args }, 5000); return;
    case 'builtin:text': await call('keys.type', { text: args }, 15_000); return;
    case 'builtin:macro':
      if (depth > 3) throw new Error('macros call each other too deeply');
      for (const step of sc.steps || []) {
        const i = step.indexOf(':');
        const [kind, value] = i > 0 ? [step.slice(0, i).trim().toLowerCase(), step.slice(i + 1).trim()] : ['keys', step.trim()];
        if (kind === 'keys') await call('keys.send', { combo: value }, 5000);
        else if (kind === 'text') await call('keys.type', { text: value }, 15_000);
        else if (kind === 'wait') await new Promise((r) => setTimeout(r, Math.max(0, Math.min(10_000, parseInt(value, 10) || 0))));
        else if (kind === 'shortcut') {
          const other = shortcuts().find((s) => s.id === value);
          if (!other) throw new Error(`no such shortcut: ${value}`);
          await execute(other, depth + 1);
        } else throw new Error(`unknown macro step "${step}" (use keys:, text:, wait: or shortcut:)`);
        await new Promise((r) => setTimeout(r, 40));
      }
      return;
    case 'builtin:lock':
      if (WIN) lockWorkstation(); else await sh(process.platform === 'darwin' ? 'pmset' : 'loginctl', process.platform === 'darwin' ? ['displaysleepnow'] : ['lock-session']);
      return;
    case 'builtin:monitor-off':
      if (WIN) await call('display.off', {}, 4000); else await sh(process.platform === 'darwin' ? 'pmset' : 'xset', process.platform === 'darwin' ? ['displaysleepnow'] : ['dpms', 'force', 'off']);
      return;
    case 'builtin:mute': await call('audio.set', { op: 'toggle' }, 4000); return;
    default:
      if (String(sc.cmd || '').startsWith('builtin:')) throw new Error(`unknown builtin ${sc.cmd}`);
      if (WIN) await call('shell.start', { file: sc.cmd, args, cwd: sc.cwd || '' }, 8000);
      else await sh(process.platform === 'darwin' ? 'open' : 'xdg-open', [sc.cmd]);
  }
}
const sh = (file, args) => new Promise((resolve, reject) => execFile(file, args, { timeout: 8000 }, (e) => (e ? reject(new Error(`${file} failed`)) : resolve())));

async function runShortcut(id) {
  const fn = await coreRun();
  if (fn) { await fn(id); return; }
  const sc = shortcuts().find((s) => s.id === id);
  if (!sc) throw new Error(`no such shortcut: ${id}`);
  if (!sc.toggle) { await execute(sc); return; }
  const on = remembered.get(sc.id) || false;
  await execute(on && sc.offCmd ? { label: sc.label, cmd: sc.offCmd, args: sc.offArgs, cwd: sc.cwd } : sc);
  if (!sc.stateKey && sc.cmd !== 'builtin:mute') remembered.set(sc.id, !on);
}

async function shortcutAction(id, op) {
  const sc = shortcuts().find((s) => s.id === id);
  if (!sc) return no('Configured shortcut is missing');
  if (op === 'focus' && WIN && (await runningMap())[sc.cmd]) {
    const focused = await call('window.focus', { process: sc.cmd }, 4000).catch(() => false);
    return focused ? ok() : no('Windows could not focus the running application');
  }
  try { await runShortcut(id); runningCache.at = 0; return ok(); } catch { return no('Configured shortcut failed'); }
}

// ---------------------------------------------------------------- services, workflows, OSC, routing
const serviceCache = new Map();
const SERVICE_STATES = { 1: 'Stopped', 2: 'Starting', 3: 'Stopping', 4: 'Running', 5: 'Resuming', 6: 'Pausing', 7: 'Paused' };
const run = (file, args, timeout = 10_000) => new Promise((resolve) => execFile(file, args, { timeout, windowsHide: true }, (e, out, err) => resolve({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: String(out || ''), err: String(err || '') })));
const sysExe = (name) => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);
async function serviceState(name, fresh = false) {
  if (!WIN || !name || name.length > 256 || /[\0"]/.test(name)) return 0;
  const hit = serviceCache.get(name);
  if (!fresh && hit && Date.now() - hit.at < 3000) return hit.state;
  const r = await run(sysExe('sc.exe'), ['query', name], 5000);
  const state = r.code === 0 ? +(/STATE\s*:\s*(\d+)/.exec(r.out)?.[1] || 0) : 0;
  serviceCache.set(name, { at: Date.now(), state });
  return state;
}
async function waitService(name, expected) {
  const end = Date.now() + 12_000;
  do { if (await serviceState(name, true) === expected) return true; await new Promise((r) => setTimeout(r, 250)); } while (Date.now() < end);
  return false;
}
async function serviceAction(name, op, ctx) {
  if (!WIN || !name || name.length > 256 || !['start', 'stop', 'restart'].includes(op)) return false;
  audit(ctx?.client || 'session', `desk.service.${op}`, name, ctx?.ip);
  if (op === 'stop' || op === 'restart') {
    if (await serviceState(name, true) !== 1 && (await run(sysExe('sc.exe'), ['stop', name])).code !== 0) return false;
    if (!await waitService(name, 1)) return false;
    if (op === 'stop') return true;
  }
  if (await serviceState(name, true) !== 4 && (await run(sysExe('sc.exe'), ['start', name])).code !== 0) return false;
  return waitService(name, 4);
}

let ghPath;
function findTool(name) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const ext of WIN ? ['.exe', '.cmd', ''] : ['']) {
      const f = path.join(dir, name + ext);
      try { if (fs.statSync(f).isFile()) return f; } catch { /* not here */ }
    }
  }
  return null;
}
const gh = () => (ghPath === undefined ? (ghPath = findTool('gh')) : ghPath);

async function workflow(a) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(a.target || '') || !/^[A-Za-z0-9_.-]+$/.test(a.argument || '')) return no('Configure a repository and workflow filename');
  const exe = gh();
  if (!exe) return no('Install and sign in to GitHub CLI on the computer');
  const args = ['workflow', 'run', a.argument, '--repo', a.target];
  if (a.device && /^[A-Za-z0-9_./-]+$/.test(a.device)) args.push('--ref', a.device);
  const r = await run(exe, args, 20_000);
  actionResults.set(a.id, r.code === 0 ? 'Workflow dispatched' : 'Dispatch failed');
  return r.code === 0 ? ok() : no("GitHub refused the workflow; check the computer's GitHub CLI account");
}

/** One OSC message: the address and one float argument, big-endian (ControlDeck.OscPacket). */
export function oscPacket(address, value) {
  if (!String(address).startsWith('/') || address.length > 256 || [...address].some((c) => c.charCodeAt(0) < 33 || c.charCodeAt(0) > 126)) throw new Error('Invalid OSC address');
  const text = (s) => { const raw = Buffer.from(s, 'utf8'); const out = Buffer.alloc(Math.floor((raw.length + 4) / 4) * 4); raw.copy(out); return out; };
  const num = Buffer.alloc(4); num.writeFloatBE(value);
  return Buffer.concat([text(address), text(',f'), num]);
}
async function sendOsc(endpoint, address, value) {
  let u; try { u = new URL(`udp://${endpoint}`); } catch { throw new Error('Configure an OSC host and port'); }
  const port = +u.port;
  if (!u.hostname || !(port > 0 && port <= 65535)) throw new Error('Configure an OSC host and port');
  const packet = oscPacket(address, value);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const sock = dgram.createSocket(host.includes(':') ? 'udp6' : 'udp4');
  await new Promise((resolve, reject) => sock.send(packet, port, host, (e) => { sock.close(); if (e) reject(e); else resolve(); }));
}

async function routeAudio(a) {
  const exe = controlsCfg().mixerExecutable;
  if (!WIN || !exe || !fs.existsSync(exe)) return no('Configure SoundVolumeView on the computer to use application routing');
  const au = await audio(true);
  if (!a.target || a.target.length > 256 || !a.device || !au.devices.some((d) => d.id === a.device && d.direction === 'output')) return no('Choose an application and an active output device');
  const r = await run(exe, ['/SetAppDefault', a.device, 'all', a.target], 10_000);
  actionResults.set(a.id, r.code === 0 ? 'Routing requested' : 'Routing request failed');
  return r.code === 0 ? ok() : no('The application routing request failed');
}

// ---------------------------------------------------------------- sounds and radio
let playing = { at: 0, ids: [] };
async function playingIds(fresh = false) {
  if (!native.available) return [];
  if (!fresh && Date.now() - playing.at < 500) return playing.ids;
  const ids = await call('sound.state', {}, 3000).catch(() => playing.ids);
  playing = { at: Date.now(), ids: Array.isArray(ids) ? ids : [] };
  return playing.ids;
}
let playerAvailable = { at: 0, value: WIN };
async function soundAvailable() {
  if (WIN) return native.available;
  if (Date.now() - playerAvailable.at > 15_000) {
    const r = native.available ? await call('sound.available', {}, 2000).catch(() => null) : null;
    playerAvailable = { at: Date.now(), value: !!(r?.file || r?.stream) };
  }
  return playerAvailable.value;
}
const radioState = { active: new Set(), last: null, startedAt: 0, elapsed: 0 };
async function stopSound(id) { await call('sound.stop', { id: id || null }, 4000).catch(() => {}); playing.at = 0; }
async function stopRadio(id, clearLast) {
  const was = radioState.active.delete(id);
  if (clearLast) { if (radioState.last === id || was) { radioState.last = null; radioState.startedAt = 0; radioState.elapsed = 0; } }
  else if (radioState.last === id || was) { radioState.last = id; if (radioState.startedAt) { radioState.elapsed = Date.now() - radioState.startedAt; radioState.startedAt = 0; } }
  await stopSound(id);
}
export async function stopAllRadios(exceptId = null) {
  for (const a of actions().filter((x) => x.kind === 'radio' && x.id !== exceptId)) { radioState.active.delete(a.id); await stopSound(a.id); }
  for (const id of [...radioState.active]) if (id !== exceptId) { radioState.active.delete(id); await stopSound(id); }
  if (!exceptId) { radioState.last = null; radioState.startedAt = 0; radioState.elapsed = 0; }
}
async function startRadio(a) {
  await stopAllRadios(a.id);
  try { await call('sound.play', { id: a.id, target: a.target, volume: Math.max(0, Math.min(100, +a.value || 100)) }, 8000); } catch { radioState.active.delete(a.id); return false; }
  radioState.active.add(a.id); radioState.last = a.id; radioState.startedAt = Date.now(); radioState.elapsed = 0;
  playing.at = 0;
  // the station plays now; pausing the other media is best effort
  if (native.available) call('media.action', { action: 'pause' }, 5000).catch(() => {});
  return true;
}
async function reconcileRadios() {
  if (!radioState.active.size) return;
  const ids = await playingIds();
  for (const id of [...radioState.active]) {
    if (!radio.radioEnabled(id)) { await stopRadio(id, true); continue; }
    if (!ids.includes(id)) { radioState.active.delete(id); if (radioState.last === id && radioState.startedAt) { radioState.elapsed = Date.now() - radioState.startedAt; radioState.startedAt = 0; } }
  }
}

/**
 * For the core worker's media state: a playing (or paused) Control Deck radio station shows as "Internet Radio",
 * as ControlDeck.EffectiveMedia does; otherwise the system's media snapshot unchanged.
 */
export function effectiveMedia(systemMedia) {
  const radios = actions().filter((a) => a.kind === 'radio');
  const playingRadio = radios.find((a) => a.id === radioState.last && radioState.active.has(a.id)) || radios.find((a) => radioState.active.has(a.id));
  if (playingRadio) {
    if (!radioState.startedAt) radioState.startedAt = Date.now();
    return { app: 'Internet Radio', title: playingRadio.label || playingRadio.id, artist: 'Live stream', album: '', playing: true, posMs: Date.now() - radioState.startedAt, durMs: 0, artId: 0, canSeek: false };
  }
  if (systemMedia?.playing) {
    radioState.last = null; radioState.startedAt = 0; radioState.elapsed = 0;
    // a player with no cover of its own (Apple Music for Windows): look the song up
    if (!systemMedia.artId) { const id = coverId(systemMedia); if (id) return { ...systemMedia, artId: id }; }
    return systemMedia;
  }
  const paused = radios.find((a) => a.id === radioState.last);
  if (paused) return { app: 'Internet Radio', title: paused.label || paused.id, artist: 'Paused', album: '', playing: false, posMs: radioState.elapsed, durMs: 0, artId: 0, canSeek: false };
  return systemMedia ?? null;
}

/** For the core worker's media buttons: next / prev / playpause step through radio stations when one is current. → true/false, or null when no radio is involved. */
export async function controlRadioMedia(action, systemMedia) {
  const radios = actions().filter((a) => a.kind === 'radio');
  if (!radios.length) return null;
  const playingRadio = radios.find((a) => radioState.active.has(a.id));
  const current = playingRadio || (radioState.last && !systemMedia?.playing ? radios.find((a) => a.id === radioState.last) : null);
  if (!current) return null;
  const idx = Math.max(0, radios.findIndex((a) => a.id === current.id));
  if (action === 'next' || action === 'prev') {
    for (let step = 1; step <= radios.length; step++) {
      const r = radios[(idx + (action === 'next' ? step : -step) + radios.length * step) % radios.length];
      if (enabled(r) && await startRadio(r)) return true;
    }
    return false;
  }
  if (action === 'playpause' || action === 'toggle') {
    if (playingRadio) { await stopRadio(playingRadio.id, false); return true; }
    return enabled(current) && startRadio(current);
  }
  return false;
}

// ---------------------------------------------------------------- push-to-talk, power, ducking, sleep timers
const ptt = tasks.microphoneLeases(
  async (id) => (await audio(true)).devices.find((d) => d.id === id && d.direction === 'input')?.muted ?? null,
  async (id, muted) => { try { const r = await call('audio.device', { id, muted }, 4000); invalidate(); return r === true; } catch { return false; } },
);
const powerHold = tasks.powerConfirmations();
let duckPercent = null;
const duck = new Map();      // session id -> { original, applied }
const sleepTimers = new Map(); // player id -> deadline
const fades = new Map();     // player id -> Map(session id -> { original, applied })

const playerMatches = (player, app) => {
  const clean = (t) => String(t).replace(/\.exe$/i, '').toLowerCase();
  const name = clean(app); const bang = player.indexOf('!');
  return name.length > 2 && (clean(player) === name || (bang >= 0 && clean(player.slice(bang + 1)) === name));
};

async function restoreDucking() {
  if (!duck.size) return;
  const a = await audio(true);
  for (const [id, saved] of duck) {
    const s = a.sessions.find((x) => x.id === id);
    if (s && s.volume === saved.applied) await call('audio.session', { id, volume: saved.original }, 3000).catch(() => {});
  }
  duck.clear(); invalidate();
}

async function restoreFade(player) {
  const saved = fades.get(player);
  if (!saved) return;
  fades.delete(player);
  const sessions = (await audio(true)).sessions;
  for (const [id, level] of saved) if (level.original >= 0 && sessions.find((s) => s.id === id)?.volume === level.applied) await call('audio.session', { id, volume: level.original }, 3000).catch(() => {});
  invalidate();
}

async function tickSleep() {
  for (const [player, deadline] of [...sleepTimers]) {
    const remaining = deadline - Date.now();
    if (remaining <= 30_000) {
      if (!fades.has(player)) fades.set(player, new Map());
      const saved = fades.get(player);
      for (const s of (await audio(true)).sessions.filter((x) => playerMatches(player, x.name))) {
        const ducked = duck.get(s.id);
        if (ducked && s.volume === ducked.applied) {
          duck.delete(s.id);
          if (await call('audio.session', { id: s.id, volume: ducked.original }, 3000).catch(() => false) && !saved.has(s.id)) saved.set(s.id, { original: ducked.original, applied: ducked.original });
          continue;
        }
        let level = saved.get(s.id);
        // a manual volume change takes ownership back from the timer
        if (level && s.volume !== level.applied) { saved.set(s.id, { original: -1, applied: s.volume }); continue; }
        if (!level) level = { original: s.volume, applied: s.volume };
        if (level.original < 0) continue;
        const volume = Math.round(level.original * Math.max(0, Math.min(1, remaining / 30_000)));
        if (await call('audio.session', { id: s.id, volume }, 3000).catch(() => false)) saved.set(s.id, { original: level.original, applied: volume });
      }
      invalidate();
    }
    if (remaining <= 0) {
      try { await call('media.control', { id: player, op: 'pause', value: 0 }, 5000); } catch { /* the player may have closed */ }
      if (sleepTimers.get(player) === deadline) { sleepTimers.delete(player); await restoreFade(player); }
    }
  }
}

async function tickDuck() {
  if (duckPercent == null) { await restoreDucking(); return; }
  const a = await audio(true);
  if (!a.devices.some((d) => d.direction === 'input' && !d.muted && d.peak > 0.035)) { await restoreDucking(); return; }
  for (const s of a.sessions) {
    if ([...fades.values()].some((m) => m.has(s.id)) || duck.has(s.id)) continue;
    const applied = Math.round(s.volume * duckPercent / 100);
    if (await call('audio.session', { id: s.id, volume: applied }, 3000).catch(() => false)) duck.set(s.id, { original: s.volume, applied });
  }
}

// One loop while something needs watching (PTT leases, ducking, sleep timers); none otherwise.
let ticker = null, ticking = false;
function ensureTicker() {
  if (ticker) return;
  ticker = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      await ptt.sweep();
      await reconcileRadios();
      await tickSleep();
      await tickDuck();
    } catch { /* retried on the next tick */ }
    finally { ticking = false; }
    if (!ptt.active && duckPercent == null && !duck.size && !sleepTimers.size && !fades.size && !radioState.active.size) { clearInterval(ticker); ticker = null; }
  }, 250);
  ticker.unref();
}

// ---------------------------------------------------------------- state
async function describe(a, ids, running) {
  let state = a.kind === 'task' || a.kind === 'server' ? tasks.state(a.id) : actionResults.get(a.id) ?? null;
  let available = true;
  if (a.kind === 'service') {
    const s = await serviceState(a.target);
    state = SERVICE_STATES[s] || 'Service unavailable'; available = state !== 'Service unavailable';
  }
  if (a.kind === 'sound' || a.kind === 'radio') {
    const can = await soundAvailable();
    state = can ? (ids.includes(a.id) ? 'Playing' : 'Stopped') : WIN ? 'Playback unavailable' : 'Install ffplay, mpv, or vlc';
    available = can;
    if (a.kind === 'radio' && !ids.includes(a.id) && radioState.active.has(a.id)) radioState.active.delete(a.id);
  }
  if (a.kind === 'workflow' && !gh()) { available = false; state = 'Install GitHub CLI'; }
  if (a.kind === 'playlist' && !String(controlsCfg().spotifyClientId || '').trim() && !controlsCfg().spotifyToken) { available = false; state = 'Connect Spotify in desktop settings'; }
  if (a.kind === 'midi' && !hardware.midi.some((p) => p.id === String(parseInt(a.device, 10)))) { available = false; state = 'MIDI port unavailable'; }
  if (['app', 'project', 'shortcut', 'focus'].includes(a.kind)) {
    const sc = shortcuts().find((s) => s.id === a.target);
    available = !!sc; state = !sc ? 'Shortcut is missing' : running[sc.cmd] ? 'Running' : 'Ready';
  }
  if (a.kind === 'mixer' || a.kind === 'mixer-mute') { available = false; state = 'Voicemeeter control is not available in Tethernet'; }
  if (a.kind === 'audio-route' && (!controlsCfg().mixerExecutable || !fs.existsSync(controlsCfg().mixerExecutable))) { available = false; state = 'Configure SoundVolumeView'; }
  if (a.kind === 'osc' && !a.device) { available = false; state = 'Configure an OSC host and port'; }
  const rev = a.kind === 'radio' ? radio.cacheKey(a, !!controlsCfg().allowOnlineRadioLogos).slice(0, 12) : null;
  return { id: a.id, name: a.label || a.id, kind: a.kind, state, available, rev };
}

export async function snapshot() {
  refreshHardware();
  let media = [], mediaError = null;
  if (native.available) {
    try { media = (await call('media.sessions', {}, 6000)) || []; } catch { mediaError = 'Media sessions are unavailable'; }
  } else mediaError = 'Media sessions are unavailable';
  const c = controlsCfg();
  const [au, ids, running] = await Promise.all([audio(), playingIds(), runningMap()]);
  const list = [];
  for (const a of actions().filter(enabled)) list.push(await describe(a, ids, running));
  return {
    platform: PLATFORM, audio: au, media, mediaError,
    monitors: hardware.monitors, powerPlans: hardware.powerPlans, midi: hardware.midi, hardwareLoading: !!hardwareJob,
    actions: list,
    shortcuts: shortcuts().map((s) => ({ id: s.id, name: s.label || s.id, kind: shortcutKind(s.cmd), state: running[s.cmd] ? 'Running' : null, available: true, rev: null })),
    profiles: profiles().map((p) => ({ id: p.id, name: p.label || p.id, kind: 'profile', state: null, available: true, rev: null })),
    allowListening: !!c.allowListening, allowPower: !!c.allowPower,
    ducking: duckPercent != null,
    sleep: [...sleepTimers].map(([id, at]) => ({ id, at })),
  };
}

/** A draft audio profile for the editor (ControlDeck.CaptureProfile); saving still goes through the config. */
export async function captureProfile() {
  const a = await audio(true);
  if (!a.available) throw httpError(400, 'Audio is unavailable');
  const apps = new Map();
  for (const s of a.sessions) if (!apps.has(s.name.toLowerCase())) apps.set(s.name.toLowerCase(), { kind: 'application', id: s.name, volume: s.volume, muted: s.muted });
  return {
    id: 'profile-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12), label: 'Audio profile', defaults: a.defaults || {},
    levels: [...a.devices.filter((d) => d.canControl).map((d) => ({ kind: 'device', id: d.id, volume: d.volume, muted: d.muted })), ...apps.values()],
    actions: [], output: null, input: null,
  };
}

// ---------------------------------------------------------------- commands (ControlDeck.Act)
async function applyProfile(id, ctx) {
  const p = profiles().find((x) => x.id === id);
  if (!p) return no('No such profile');
  const before = await audio(true);
  const roleOf = (key) => { const m = /^(input|output):([0-2])$/.exec(key); return m ? +m[2] : null; };
  for (const l of p.levels || []) {
    const bad = !['device', 'session', 'application'].includes(l.kind) || !(l.volume >= 0 && l.volume <= 100)
      || (l.kind === 'device' && !before.devices.some((d) => d.id === l.id && d.canControl)) || (l.kind === 'session' && !before.sessions.some((s) => s.id === l.id));
    if (bad) return no("A profile's audio target is unavailable; refresh the profile in desktop settings");
  }
  if ((p.output && !before.devices.some((d) => d.id === p.output && d.direction === 'output')) || (p.input && !before.devices.some((d) => d.id === p.input && d.direction === 'input'))) return no("A profile's selected device is unavailable");
  for (const [key, dev] of Object.entries(p.defaults || {})) if (roleOf(key) == null || !before.devices.some((d) => d.id === dev && key.startsWith(d.direction + ':'))) return no("A profile's default device is unavailable");
  for (const l of p.levels || []) {
    if (l.kind === 'application') {
      for (const s of before.sessions.filter((x) => x.name.toLowerCase() === String(l.id).toLowerCase())) {
        if (await call('audio.session', { id: s.id, volume: l.volume, muted: !!l.muted }, 3000).catch(() => false) !== true) return no('An application level could not be restored');
      }
      continue;
    }
    const r = await call(l.kind === 'device' ? 'audio.device' : 'audio.session', { id: l.id, volume: l.volume, muted: !!l.muted }, 3000).catch(() => false);
    if (r !== true) return no('Profile could not be applied completely');
  }
  for (const [key, dev] of Object.entries(p.defaults || {})) if (await call('audio.setDefault', { id: dev, role: roleOf(key) }, 5000).catch(() => false) !== true) return no("A profile's audio role could not be restored");
  if (p.output && await call('audio.setDefault', { id: p.output }, 5000).catch(() => false) !== true) return no('Profile output is unavailable');
  if (p.input && await call('audio.setDefault', { id: p.input }, 5000).catch(() => false) !== true) return no('Profile microphone is unavailable');
  for (const actionId of p.actions || []) {
    if (!String(actionId).startsWith('shortcut:') && actions().find((a) => a.id === actionId)?.enabled === false) continue;
    const r = await action(String(actionId), '', null, ctx);
    if (!r.ok) return r;
  }
  invalidate();
  return ok();
}

async function action(id, op, value, ctx) {
  if (id.startsWith('shortcut:')) return shortcutAction(id.slice(9), op);
  const a = actions().find((x) => x.id === id);
  if (!a) return no('Choose a configured control in desktop settings');
  if (!enabled(a) && !(op === 'stop' && ['task', 'server', 'sound', 'radio'].includes(a.kind))) return no('Control is disabled');
  switch (a.kind) {
    case 'task': case 'server': return tasks.start(a, op === 'stop', ctx);
    case 'shortcut': case 'macro': case 'snippet': case 'meeting': case 'discord': case 'project': case 'app': case 'focus':
      return shortcutAction(a.target, op);
    case 'keys': await call('keys.send', { combo: a.target }, 5000); return ok();
    case 'text': await call('keys.type', { text: a.target }, 15_000); return ok();
    case 'sound':
      if (op === 'stop') await stopSound(a.id);
      else await call('sound.play', { id: a.id, target: a.target, volume: Math.max(0, Math.min(100, +a.value || 0)) }, 8000);
      playing.at = 0;
      return ok();
    case 'radio': {
      // a tap on a playing station card stops it ("toggle"); a profile ("") always starts it
      if (op === 'stop' || (op === 'toggle' && (radioState.active.has(a.id) || (await playingIds(true)).includes(a.id)))) { await stopRadio(a.id, true); return ok(); }
      const started = await startRadio(a);
      ensureTicker();
      return started ? ok() : no('Radio stream is unavailable');
    }
    case 'midi': {
      const port = parseInt(a.device, 10);
      if (!Number.isInteger(port)) return no('Choose a MIDI output port');
      if (!WIN) return no('MIDI output needs Windows');
      await call('midi.send', { port, message: a.target, value: value ?? (+a.value || 0) }, 5000);
      return ok();
    }
    case 'osc': await sendOsc(a.device || '', a.target, value ?? (+a.value || 0)); return ok();
    case 'workflow': return workflow(a);
    case 'playlist': {
      const r = await spotify.act('playlist', a.id);
      if (r.ok) await stopAllRadios();
      return { ok: r.ok, error: r.error ?? null, lease: null };
    }
    case 'audio-route': return routeAudio(a);
    case 'mixer': case 'mixer-mute': return no('Voicemeeter control is not available in Tethernet');
    case 'service': {
      const done = await serviceAction(a.target, a.argument, ctx);
      serviceCache.delete(a.target);
      return done ? ok() : no('Integration is unavailable or requires setup on the computer');
    }
    case 'window-layout': {
      const done = WIN && await call('window.layout', { process: a.target, layout: a.argument || 'left' }, 4000).catch(() => false);
      return done ? ok() : no('Integration is unavailable or requires setup on the computer');
    }
    case 'display-profile': {
      let p; try { p = JSON.parse(a.argument || '{}'); } catch { p = null; }
      const done = WIN && p && await call('display.profile', { id: a.target, width: p.width, height: p.height, hz: p.hz || 0, x: p.x, y: p.y }, 8000).catch(() => false);
      hardwareAt = 0;
      return done ? ok() : no('Integration is unavailable or requires setup on the computer');
    }
    case 'presentation': {
      const key = { start: 'f5', next: 'right', prev: 'left', end: 'esc', blank: 'b' }[a.argument];
      if (!WIN || !['POWERPNT', 'soffice'].includes(a.target) || !key) return no('Integration is unavailable or requires setup on the computer');
      if (!await call('window.focus', { process: a.target }, 4000).catch(() => false)) return no('Integration is unavailable or requires setup on the computer');
      await call('keys.send', { combo: key }, 4000);
      return ok();
    }
    default: return no('Integration is unavailable or requires setup on the computer');
  }
}

const DEVICE_OPS = new Set(['', 'left', 'right']);
export async function act(kind, q, ctx) {
  const id = q.id ?? '', op = q.op ?? '', value = q.value, muted = q.muted, lease = q.lease;
  if (id.length > 2048 || op.length > 64 || (lease?.length ?? 0) > 64) return no('Invalid control request');
  try {
    let done;
    switch (kind) {
      case 'device': {
        if (value == null && muted == null) return no('Choose a volume or mute state');
        const a = await audio(true);
        if (!a.devices.some((d) => d.id === id && d.canControl) || (value != null && !(value >= 0 && value <= 100)) || !DEVICE_OPS.has(op)) return no('Audio device is unavailable');
        done = await call('audio.device', { id, volume: value, muted, channel: op === 'left' ? 0 : op === 'right' ? 1 : null }, 4000);
        break;
      }
      case 'session': {
        if (value == null && muted == null) return no('Choose a volume or mute state');
        const a = await audio(true);
        if (!a.sessions.some((s) => s.id === id) || (value != null && !(value >= 0 && value <= 100))) return no('Application audio session ended');
        done = await call('audio.session', { id, volume: value, muted }, 4000);
        break;
      }
      case 'default': {
        if (!['', 'all', 'media', 'communications', 'console'].includes(op)) return no('Unknown audio role');
        if (!(await audio(true)).devices.some((d) => d.id === id)) return no('Audio device is unavailable');
        done = await call('audio.setDefault', { id, role: { media: 1, communications: 2, console: 0 }[op] ?? null }, 6000);
        break;
      }
      case 'media': {
        const r = await call('media.control', { id, op, value: value ?? 0 }, 6000);
        done = !!r?.ok;
        if (done && (op === 'next' || op === 'prev' || (op === 'playpause' && !r.wasPlaying))) await stopAllRadios();
        break;
      }
      case 'ptt': {
        if (op === 'begin') {
          const a = await audio(true);
          if (!a.devices.some((d) => d.id === id && d.direction === 'input')) return no('Microphone is unavailable');
          const token = await ptt.begin(id);
          ensureTicker();
          return token ? ok({ lease: token }) : no('Microphone is unavailable');
        }
        done = !!lease && (op === 'renew' ? await ptt.renew(lease) : op === 'end' && await ptt.end(lease));
        break;
      }
      case 'profile': return await applyProfile(id, ctx);
      case 'duck':
        duckPercent = op === 'off' ? null : Math.max(0, Math.min(100, value ?? 25));
        ensureTicker();
        done = true; break;
      case 'sleep': {
        if (value > 0) {
          const media = native.available ? await call('media.sessions', {}, 6000).catch(() => []) : [];
          if (!media.some((p) => p.id === id)) return no('Select an active media player');
        }
        await restoreFade(id);
        if (!(value > 0)) sleepTimers.delete(id); else sleepTimers.set(id, Date.now() + Math.max(1, Math.min(360, value)) * 60_000);
        ensureTicker();
        done = true; break;
      }
      case 'panic': {
        const a = await audio(true);
        if (!a.available || !a.devices.length) return no('Audio is unavailable');
        done = true;
        for (const d of a.devices) done = (await call('audio.device', { id: d.id, muted: true }, 3000).catch(() => false)) === true && done;
        break;
      }
      case 'sound-stop':
        if (!id) { await stopAllRadios(); await stopSound(null); } else await stopRadio(id, true);
        done = true; break;
      case 'action': return await action(id, op, value, ctx);
      case 'brightness':
        done = WIN && value >= 0 && value <= 100 && hardware.monitors.some((m) => m.id === id) && await call('display.brightness', { id, value }, 8000) === true;
        if (done) { const m = hardware.monitors.find((x) => x.id === id); if (m) m.brightness = value; }
        break;
      case 'desktop':
        done = WIN && (value === -1 || value === 1) && await call('desktop.switch', { dir: value }, 4000) === true;
        break;
      case 'power-plan': {
        const plans = await power.plans().catch(() => []);
        if (!plans.some((p) => p.guid === String(id).toLowerCase())) return no('This control is unavailable on the selected device');
        await power.setPlan(id);
        hardwareAt = 0; refreshHardware();
        done = true; break;
      }
      case 'power-arm':
        if (!controlsCfg().allowPower || !['sleep', 'restart', 'shutdown'].includes(id)) return no('Enable power controls in desktop settings');
        return ok({ lease: powerHold.arm(id) });
      case 'power': {
        if (!controlsCfg().allowPower || !lease || !powerHold.consume(lease, id)) return no('Hold the power button to confirm');
        if (!WIN) return no('This control is unavailable on the selected device');
        audit(ctx?.client || 'session', `desk.power.${id}`, 'Control Deck', ctx?.ip);
        if (id === 'sleep') done = await call('power.sleep', {}, 4000) === true;
        else done = (await run(sysExe('shutdown.exe'), [id === 'restart' ? '/r' : '/s', '/t', '5'], 8000)).code === 0;
        break;
      }
      case 'lock':
        if (WIN) lockWorkstation(); else await execute({ cmd: 'builtin:lock' });
        done = true; break;
      case 'monitor-off':
        await execute({ cmd: 'builtin:monitor-off' });
        done = true; break;
      default: return no('Unknown control action');
    }
    invalidate();
    return done ? ok() : no('This control is unavailable on the selected device');
  } catch {
    return no("Control failed; check the computer's integration settings");
  }
}

// ---------------------------------------------------------------- PC-audio listening (separate opt-in, two listeners at most)
let listeners = 0;
async function listen(req, res) {
  if (!controlsCfg().allowListening) { sendJson(res, 403, { error: 'Enable listening in desktop settings' }); return; }
  if (!WIN || !native.available) { sendJson(res, 403, { error: 'Listening needs Windows' }); return; }
  if (listeners >= 2) { sendJson(res, 429, { error: 'Two devices are already listening' }); return; }
  listeners++;
  let session = null, closed = false;
  const end = () => { closed = true; };
  req.on('close', end); res.on('close', end);
  try {
    session = await call('listen.start', {}, 6000);
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    let quietSince = Date.now();
    while (!closed && controlsCfg().allowListening) {
      const r = await call('listen.read', { id: session.id }, 3000);
      for (const data of r.packets || []) res.write(JSON.stringify({ rate: r.rate, channels: r.channels, bits: r.bits, encoding: r.encoding, data }) + '\n');
      if ((r.packets || []).length) quietSince = Date.now();
      else if (Date.now() - quietSince > 500) { quietSince = Date.now(); res.write(JSON.stringify({ rate: r.rate, channels: r.channels, bits: r.bits, encoding: r.encoding, data: null }) + '\n'); }
      await new Promise((r2) => setTimeout(r2, 60));
    }
  } catch (e) {
    if (!res.headersSent) sendJson(res, 503, { error: 'Listening is unavailable' });
  } finally {
    listeners--;
    if (session) call('listen.stop', { id: session.id }, 3000).catch(() => {});
    if (!res.writableEnded) res.end();
  }
}

// ---------------------------------------------------------------- routes (paths relative to /api/desk)
const intOrNull = (v) => { if (v == null || v === '') return null; const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
const boolOrNull = (v) => (v === 'true' ? true : v === 'false' ? false : null);

export const routes = [
  ['GET', /^\/controls\/state$/, async () => snapshot()],
  ['POST', /^\/controls\/command\/([a-z-]{1,32})$/, async (req, res, m, url, ctx) => {
    const q = url.searchParams;
    return act(m[1], { id: q.get('id') ?? '', op: q.get('op') ?? '', value: intOrNull(q.get('value')), muted: boolOrNull(q.get('muted')), lease: q.get('lease') }, ctx);
  }],
  ['GET', /^\/controls\/listen$/, async (req, res) => { await listen(req, res); }],
  ['POST', /^\/controls\/capture$/, async () => captureProfile()],
  ['GET', /^\/controls\/task-output\/([^/]{1,128})$/, async (req, res, m, url, ctx) => {
    localOnly(ctx);
    const b = Buffer.from(tasks.output(decodeURIComponent(m[1])));
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': b.length });
    res.end(b);
  }],
  ...spotify.routes(() => stopAllRadios()),
  ...obs.routes,
  ...radio.routes,
  ...docker.routes,
  ...ha.routes,
  ...batteries.routes,
];

// Disabled bindings stop what they started (ControlDeck.StopDisabledControls).
configEvents?.on?.('change', () => {
  for (const a of actions().filter((x) => !enabled(x))) {
    if (a.kind === 'radio' || a.kind === 'sound') stopRadio(a.id, true).catch(() => {});
    else if (a.kind === 'task' || a.kind === 'server') tasks.stopIfRunning(a.id);
  }
  runningCache.at = 0; hardwareAt = 0;
});

/** Ends what the Control Deck started (tasks, sounds, leases, ducking); the hub's stop(). */
export async function stop() {
  tasks.stopAll();
  obs.stop(); docker.stop();
  try { await ptt.sweep(true); await restoreDucking(); for (const p of [...fades.keys()]) await restoreFade(p); } catch { /* best effort */ }
  if (native.available) await stopSound(null);
  native.stop();
}
