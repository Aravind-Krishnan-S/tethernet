// Remote desktop viewer: a low-latency H.264 stream over WebSocket (see docs/REMOTE.md), decoded with WebCodecs and
// drawn to a canvas, plus mouse, touch and keyboard input sent back as small JSON messages.
//
// Smoothness rules this file follows everywhere: decode the moment data arrives, never queue, keep only the newest
// decoded frame, and draw it once per animation frame. Old frames are worthless on a remote screen.

import { h, icon, clear, toast, store, socketUrl } from '../lib.js';

const CSS_HREF = '/css/remote.css';

// Quality presets. "Auto" starts like Smooth and steps down when frames are being dropped (see maybeStepDown).
const PRESETS = {
  auto: { label: 'Auto', fps: 60, bitrate: 8000, scale: 100 },
  smooth: { label: 'Smooth', fps: 60, bitrate: 8000, scale: 100 },
  sharp: { label: 'Sharp', fps: 30, bitrate: 16000, scale: 100 },
  saver: { label: 'Data saver', fps: 30, bitrate: 2000, scale: 75 },
};
const AUTO_STEPS = [
  { fps: 60, bitrate: 8000, scale: 100 },
  { fps: 30, bitrate: 4000, scale: 100 },
  { fps: 30, bitrate: 2000, scale: 75 },
];

const TOUCH_GAIN = 1.5;        // trackpad mode: cursor speed
const SCROLL_GAIN = 1.5;       // two-finger scroll speed
const LONG_PRESS_MS = 500;
const MOVE_SLOP = 8;           // px a finger may wander and still count as a press
const TAP_MS = 250;
const DOUBLE_TAP_MS = 300;
const MAX_ZOOM = 6;
const MAX_DECODE_QUEUE = 3;

// ---------- tiny inline icons (not in the shared sprite) ----------

function glyph(paths) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}
const G = {
  keyboard: () => glyph(['M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10']),
  maximize: () => glyph(['M8 3H5a2 2 0 0 0-2 2v3', 'M21 8V5a2 2 0 0 0-2-2h-3', 'M3 16v3a2 2 0 0 0 2 2h3', 'M16 21h3a2 2 0 0 0 2-2v-3']),
  minimize: () => glyph(['M8 3v3a2 2 0 0 1-2 2H3', 'M21 8h-3a2 2 0 0 1-2-2V3', 'M3 16h3a2 2 0 0 1 2 2v3', 'M16 21v-3a2 2 0 0 1 2-2h3']),
  keys: () => glyph(['M4 7h16M4 12h16M4 17h10']),
  chevron: () => glyph(['M6 9l6 6 6-6']),
};

// ---------- small helpers ----------

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r4 = (v) => Math.round(v * 10000) / 10000;
const hasTouch = () => (navigator.maxTouchPoints || 0) > 0 || matchMedia('(pointer: coarse)').matches;
const supportsWebCodecs = () => typeof window.VideoDecoder === 'function' && typeof window.EncodedVideoChunk === 'function';

function unsupportedText() {
  const base = 'This browser can’t play the stream. Use a recent Chrome, Edge or the Tethernet app.';
  // WebCodecs only exists on https or localhost pages; say so, since that's the most likely cause on a LAN address.
  return window.isSecureContext ? base : `${base} (This page isn’t on a secure https connection, which the video decoder requires.)`;
}

function ensureStylesheet() {
  if (document.querySelector(`link[href="${CSS_HREF}"]`)) return;
  document.head.append(h('link', { rel: 'stylesheet', href: CSS_HREF }));
}

// Key tray combos: each is the list of codes pressed together (released in reverse order).
const COMBOS = [
  ['Ctrl+C', ['ControlLeft', 'KeyC']],
  ['Ctrl+V', ['ControlLeft', 'KeyV']],
  ['Ctrl+Z', ['ControlLeft', 'KeyZ']],
  ['Alt+Tab', ['AltLeft', 'Tab']],
  ['Win+D', ['MetaLeft', 'KeyD']],
  ['Alt+F4', ['AltLeft', 'F4']],
  ['Ctrl+Shift+Esc', ['ControlLeft', 'ShiftLeft', 'Escape']],
];
const TAP_KEYS = [['Esc', 'Escape'], ['Tab', 'Tab'], ['Win', 'MetaLeft']];
const STICKY = [['Ctrl', 'ControlLeft'], ['Alt', 'AltLeft'], ['Shift', 'ShiftLeft']];
const ARROWS = [['←', 'ArrowLeft', 'Left arrow'], ['↑', 'ArrowUp', 'Up arrow'], ['↓', 'ArrowDown', 'Down arrow'], ['→', 'ArrowRight', 'Right arrow']];
// Keys the phone keyboard sends as key presses instead of text.
const SOFT_KEYS = { Backspace: 'Backspace', Enter: 'Enter', Tab: 'Tab', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', Escape: 'Escape', Delete: 'Delete' };

export function mount(main) {
  ensureStylesheet();

  // ---------- settings (remembered) ----------
  let quality = PRESETS[store.get('remoteQuality', 'auto')] ? store.get('remoteQuality', 'auto') : 'auto';
  let control = store.get('remoteControl', true) !== false;
  let touchMode = store.get('remoteTouchMode', 'direct') === 'trackpad' ? 'trackpad' : 'direct';
  let autoStep = 0;
  let monitor = 0;
  let monitors = [{ index: 0, name: 'Main screen' }];
  let showStats = store.get('remoteStats', false) === true;

  // ---------- session state ----------
  let phase = 'idle';            // idle | connecting | live | ended
  let ws = null;
  let userStopped = false;
  let retried = false;
  let sawError = false;
  let hello = null;
  let decoder = null;
  let decoderGen = 0;            // guards the async configure against a newer hello
  let decoderReady = false;
  let needKey = true;
  let lastKeyAsk = 0;
  let decoderErrors = [];
  let tsLast = 0;
  const submitted = new Map();   // chunk timestamp -> performance.now() when handed to the decoder
  let pendingFrame = null;       // the newest decoded VideoFrame, not yet drawn
  let raf = 0;
  let wakeLock = null;
  let pingTimer = 0, statsTimer = 0, hideTimer = 0;
  let pingN = 0;
  let alive = true;
  let zoom = 1, panX = 0, panY = 0; // local view zoom/pan, declared early because the first sync() reads it

  const stats = { rtt: 0, fps: 0, kbps: 0, serverDropped: 0, clientDropped: 0, decodeMs: 0, drawMs: 0, encoder: '', delay: 0, drawn: 0, keyFrames: 0, w: 0, h: 0 };
  let drawnWindow = 0, windowStart = performance.now(), lastServerDropped = 0, badSeconds = 0;

  // ---------- DOM ----------
  const syncers = [];
  const reg = (fn) => { syncers.push(fn); fn(); return fn; };
  const sync = () => syncers.forEach((fn) => fn());

  const canvas = h('canvas', { class: 'rv-canvas', 'aria-hidden': 'true' });
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  const view = h('div', { class: 'rv-view', tabindex: '0', role: 'application', 'aria-label': 'Remote screen. Click it to type on the remote computer.' }, canvas);
  const stage = h('div', { class: 'rv-stage', hidden: true }, view);
  const startNotice = h('div', { class: 'notice rv-notice', role: 'status', hidden: true });
  const statusEl = h('div', { class: 'rv-status', role: 'status', 'aria-live': 'polite' });
  const readout = h('div', { class: 'rv-readout', 'aria-hidden': 'true' });
  const statsBox = h('dl', { class: 'rv-stats', hidden: !showStats });
  const kbd = h('input', {
    class: 'rv-kbd', type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
    'aria-label': 'Keyboard input for the remote computer', enterkeyhint: 'enter',
  });

  // -- controls shared by the start screen and the toolbar --
  function qualityControl() {
    const btns = Object.entries(PRESETS).map(([k, p]) => h('button', {
      type: 'button', title: k === 'auto' ? 'Picks a speed that suits your connection' : `${p.fps} frames per second, ${p.bitrate / 1000} Mbit/s${p.scale < 100 ? `, ${p.scale}% size` : ''}`,
      onclick: () => setQuality(k),
    }, p.label));
    reg(() => btns.forEach((b, i) => b.setAttribute('aria-pressed', String(Object.keys(PRESETS)[i] === quality))));
    return h('div', { class: 'seg rv-seg', role: 'group', 'aria-label': 'Quality' }, btns);
  }
  function monitorControl() {
    const sel = h('select', { class: 'input rv-select', 'aria-label': 'Screen' });
    sel.addEventListener('change', () => setMonitor(Number(sel.value)));
    reg(() => {
      clear(sel, monitors.map((m, i) => h('option', { value: String(m.index ?? i) }, monitorLabel(m, i))));
      sel.value = String(monitor);
      sel.disabled = monitors.length < 2;
    });
    return sel;
  }
  function controlSwitch() {
    const box = h('input', { type: 'checkbox', role: 'switch' });
    box.addEventListener('change', () => setControl(box.checked));
    reg(() => { box.checked = control; });
    return h('label', { class: 'switch rv-switch' }, box, h('span', null, 'Control'));
  }

  // -- start screen --
  const startBtn = h('button', { class: 'btn primary rv-start-btn', type: 'button', onclick: start }, icon('play', 'sm'), h('span', null, 'Start'));
  const supported = supportsWebCodecs();
  const startPanel = h('section', { class: 'panel rv-start' },
    h('div', { class: 'rv-start-icon' }, icon('monitor', 'lg')),
    h('h1', null, 'Remote desktop'),
    h('p', { class: 'rv-lede' }, 'See and control this computer from here.'),
    startNotice,
    h('div', { class: 'rv-start-opts' },
      h('div', { class: 'field' }, h('label', null, 'Screen'), monitorControl()),
      h('div', { class: 'field' }, h('label', null, 'Quality'), qualityControl()),
      controlSwitch(),
      h('p', { class: 'rv-hint' }, 'Turn Control off to only watch. Nothing you click or type will reach the computer.')),
    startBtn);
  if (!supported) {
    showStartNotice(unsupportedText(), 'circle-alert');
    startBtn.disabled = true;
  }

  // -- toolbar --
  const stopBtn = h('button', { class: 'btn danger rv-btn', type: 'button', 'aria-label': 'Stop remote desktop', onclick: stop }, icon('square', 'sm'), h('span', { class: 'rv-lbl' }, 'Stop'));
  const touchSeg = (() => {
    const modes = [['direct', 'Direct', 'Touch where you want to click'], ['trackpad', 'Trackpad', 'Drag anywhere to move the pointer, like a laptop trackpad']];
    const btns = modes.map(([k, label, title]) => h('button', { type: 'button', title, onclick: () => { touchMode = k; store.set('remoteTouchMode', k); sync(); } }, label));
    reg(() => btns.forEach((b, i) => b.setAttribute('aria-pressed', String(modes[i][0] === touchMode))));
    return h('div', { class: 'seg rv-seg', role: 'group', 'aria-label': 'Touch mode', hidden: !hasTouch() }, btns);
  })();
  const trayBtn = h('button', { class: 'btn rv-btn', type: 'button', 'aria-label': 'Keys', 'aria-expanded': 'false', onclick: () => toggleTray() }, G.keys(), h('span', { class: 'rv-lbl' }, 'Keys'));
  const kbdBtn = h('button', { class: 'btn rv-btn', type: 'button', 'aria-label': 'Phone keyboard', onclick: openPhoneKeyboard }, G.keyboard(), h('span', { class: 'rv-lbl' }, 'Keyboard'));
  const statsBtn = h('button', { class: 'btn rv-btn', type: 'button', 'aria-label': 'Connection details', onclick: () => { showStats = !showStats; store.set('remoteStats', showStats); sync(); } }, icon('activity', 'sm'), h('span', { class: 'rv-lbl' }, 'Stats'));
  const fsSupported = !!(stage.requestFullscreen || stage.webkitRequestFullscreen);
  const fsBtn = h('button', { class: 'btn rv-btn', type: 'button', 'aria-label': 'Full screen', hidden: !fsSupported, onclick: toggleFullscreen });
  const fitBtn = h('button', { class: 'btn rv-btn', type: 'button', onclick: toggleFit });
  reg(() => {
    statsBtn.setAttribute('aria-pressed', String(showStats));
    statsBox.hidden = !showStats;
    const full = isFullscreen();
    clear(fsBtn, full ? G.minimize() : G.maximize(), h('span', { class: 'rv-lbl' }, full ? 'Exit' : 'Full'));
    fsBtn.setAttribute('aria-label', full ? 'Exit full screen' : 'Full screen');
    const zoomed = zoom > 1.001;
    clear(fitBtn, h('span', null, zoomed ? 'Fit' : '100 %'));
    fitBtn.setAttribute('aria-label', zoomed ? 'Fit the screen to the window' : 'Show at actual size');
    kbdBtn.hidden = !hasTouch();
  });

  const toolbar = h('div', { class: 'rv-toolbar', role: 'toolbar', 'aria-label': 'Remote desktop controls' },
    stopBtn, qualityControl(), monitorControl(), controlSwitch(), touchSeg, trayBtn, kbdBtn, statsBtn, fsBtn, fitBtn);
  const handle = h('button', { class: 'rv-handle', type: 'button', 'aria-label': 'Show controls', onclick: () => showToolbar(true) }, G.chevron());

  // -- key tray --
  const stickyBtns = new Map();
  const tray = h('div', { class: 'rv-tray', role: 'group', 'aria-label': 'Extra keys', hidden: true },
    h('div', { class: 'rv-tray-row' },
      TAP_KEYS.map(([label, code]) => h('button', { class: 'btn sm rv-key', type: 'button', onclick: () => tap(code) }, label)),
      STICKY.map(([label, code]) => {
        const b = h('button', { class: 'btn sm rv-key', type: 'button', 'aria-pressed': 'false', title: 'Stays held until you press it again', onclick: () => toggleSticky(code) }, label);
        stickyBtns.set(code, b);
        return b;
      }),
      ARROWS.map(([label, code, name]) => h('button', { class: 'btn sm rv-key', type: 'button', 'aria-label': name, onclick: () => tap(code) }, label))),
    h('div', { class: 'rv-tray-row' },
      COMBOS.map(([label, codes]) => h('button', { class: 'btn sm rv-key', type: 'button', onclick: () => combo(codes) }, label))));

  stage.append(toolbar, handle, tray, readout, statsBox, statusEl, kbd);
  main.append(h('div', { class: 'view rv' }, startPanel, stage));

  // ---------- small UI state ----------

  function monitorLabel(m, i) {
    if (m.w && m.h) return `Screen ${(m.index ?? i) + 1}${m.primary ? ' (main)' : ''}, ${m.w}×${m.h}`;
    return m.name || `Screen ${i + 1}`;
  }

  function showStartNotice(text, ic = 'circle-alert', ...extra) {
    clear(startNotice, icon(ic), h('div', { class: 'grow' }, h('span', null, text), ...extra));
    startNotice.hidden = false;
  }

  function setPhase(p) {
    phase = p;
    const streaming = p === 'connecting' || p === 'live';
    stage.hidden = !streaming;
    startPanel.hidden = streaming;
    document.body.classList.toggle('rv-live', streaming);
    stage.classList.toggle('live', streaming);
    if (streaming) showToolbar(true); else { toolbar.inert = false; stage.classList.remove('rv-hide'); }
    const label = p === 'ended' ? 'Reconnect' : 'Start';
    clear(startBtn, icon(p === 'ended' ? 'refresh-cw' : 'play', 'sm'), h('span', null, label));
    sync();
  }

  function setStatus(text) {
    statusEl.textContent = text || '';
    statusEl.hidden = !text;
  }

  function setQuality(k) {
    quality = k; autoStep = 0;
    store.set('remoteQuality', k);
    sync();
    if (phase === 'live') send({ t: 'cfg', ...qualityValues() });
  }
  function setMonitor(i) {
    monitor = i;
    sync();
    if (phase === 'live') { setStatus('Switching screen…'); send({ t: 'cfg', monitor: i }); }
  }
  function setControl(on) {
    control = on;
    store.set('remoteControl', on);
    if (!on) releaseAll();
    sync();
    // Not in the documented cfg list, but harmless if ignored: lets the server follow the switch without a reconnect.
    if (phase === 'live') send({ t: 'cfg', control: on ? 1 : 0 });
  }
  function qualityValues() {
    const p = quality === 'auto' ? AUTO_STEPS[autoStep] : PRESETS[quality];
    return { fps: p.fps, bitrate: p.bitrate, scale: p.scale };
  }
  // Effective control: the viewer wants it and the server said it allows it.
  const canControl = () => phase === 'live' && control && hello?.control !== false;

  // ---------- connection ----------

  function start() {
    if (!supported) return;
    userStopped = false; retried = false; sawError = false; autoStep = 0;
    startNotice.hidden = true;
    setPhase('connecting');
    setStatus('Connecting…');
    connect();
  }

  function connect() {
    closeSocket();
    const q = new URLSearchParams({ monitor: String(monitor), ...Object.fromEntries(Object.entries(qualityValues()).map(([k, v]) => [k, String(v)])), control: control ? '1' : '0' });
    let sock;
    try { sock = new WebSocket(socketUrl(`/ws/remote?${q}`)); } catch { return fail('Couldn’t open the connection.'); }
    sock.binaryType = 'arraybuffer';
    ws = sock;
    sock.onopen = () => { if (ws !== sock) return; startTimers(); requestWakeLock(); };
    sock.onmessage = (ev) => { if (ws === sock) onMessage(ev.data); };
    sock.onclose = () => { if (ws === sock) onClosed(); };
    sock.onerror = () => {}; // onclose follows and does the handling
  }

  function closeSocket() {
    if (!ws) return;
    const s = ws; ws = null;
    s.onopen = s.onmessage = s.onclose = s.onerror = null;
    try { s.close(); } catch {}
  }

  function onClosed() {
    ws = null;
    stopTimers();
    if (userStopped || !alive) return;
    if (sawError) return; // the error message already ended the session
    if (!retried) {
      retried = true;
      setStatus('Connection lost. Reconnecting…');
      resetDecoder();
      setTimeout(() => { if (alive && !userStopped && phase !== 'ended') connect(); }, 700);
      return;
    }
    endSession('Disconnected.', true);
  }

  function fail(message) {
    sawError = true;
    endSession(message, false);
  }

  /** Ends streaming and shows the start screen with a message. */
  function endSession(message, canReconnect) {
    teardown();
    setPhase('ended');
    showStartNotice(message, 'circle-alert');
    if (!canReconnect) startBtn.querySelector('span').textContent = 'Try again';
  }

  function stop() {
    userStopped = true;
    teardown();
    startNotice.hidden = true;
    setPhase('idle');
  }

  function teardown() {
    releaseAll();
    closeSocket();
    stopTimers();
    resetDecoder();
    releaseWakeLock();
    exitFullscreen();
    hello = null;
    resetView();
    setStatus('');
    readout.textContent = '';
  }

  function send(obj) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  function startTimers() {
    stopTimers();
    pingTimer = setInterval(() => send({ t: 'ping', n: ++pingN, c: performance.now() }), 1000);
  }
  function stopTimers() { clearInterval(pingTimer); pingTimer = 0; }

  function onMessage(data) {
    if (typeof data !== 'string') { onFrameData(data); return; }
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    switch (msg.type) {
      case 'hello': onHello(msg); break;
      case 'pong': {
        const rtt = performance.now() - Number(msg.c);
        if (Number.isFinite(rtt) && rtt >= 0) stats.rtt = stats.rtt ? stats.rtt * 0.7 + rtt * 0.3 : rtt;
        break;
      }
      case 'stats':
        stats.kbps = Number(msg.kbps) || 0;
        if (msg.encoder) stats.encoder = msg.encoder;
        stats.serverDropped = Number(msg.dropped) || 0;
        maybeStepDown();
        break;
      case 'error': fail(String(msg.message || 'The remote desktop stopped.')); break;
      default: break; // "cursor" is reserved
    }
  }

  // Auto quality: if the server has been dropping frames for a few seconds in a row, ask for a lighter stream.
  function maybeStepDown() {
    const delta = stats.serverDropped - lastServerDropped;
    lastServerDropped = stats.serverDropped;
    badSeconds = delta > 5 ? badSeconds + 1 : 0;
    if (quality === 'auto' && badSeconds >= 3 && autoStep < AUTO_STEPS.length - 1) {
      autoStep++; badSeconds = 0;
      send({ t: 'cfg', ...qualityValues() });
    }
  }

  // ---------- video ----------

  async function onHello(msg) {
    hello = msg;
    const gen = ++decoderGen;
    retried = false;
    if (Array.isArray(msg.monitors) && msg.monitors.length) monitors = msg.monitors;
    if (Number.isInteger(msg.monitor)) monitor = msg.monitor;
    if (msg.encoder) stats.encoder = msg.encoder;
    if (msg.w && msg.h && (canvas.width !== msg.w || canvas.height !== msg.h)) { canvas.width = msg.w; canvas.height = msg.h; }
    stats.w = msg.w; stats.h = msg.h;
    sync();
    destroyDecoder();
    needKey = true;
    if (!supportsWebCodecs()) return fail(unsupportedText());

    // No `description`: the stream is Annex-B, so the decoder reads SPS/PPS from the key frames.
    const base = { codec: msg.codec, optimizeForLatency: true, hardwareAcceleration: 'prefer-hardware', codedWidth: msg.w, codedHeight: msg.h };
    let config = null;
    try { const r = await VideoDecoder.isConfigSupported(base); if (r.supported) config = base; } catch {}
    if (!config) {
      const soft = { ...base }; delete soft.hardwareAcceleration;
      try { const r = await VideoDecoder.isConfigSupported(soft); if (r.supported) config = soft; } catch {}
    }
    if (gen !== decoderGen || !alive) return;
    if (!config) return fail(unsupportedText());

    try {
      decoder = new VideoDecoder({ output: onDecoded, error: onDecoderError });
      decoder.configure(config);
    } catch { return fail(unsupportedText()); }
    decoderReady = true;
    setPhase('live');
    setStatus('');
    showToolbar(true);
  }

  function onFrameData(buf) {
    if (!decoderReady || !decoder || decoder.state !== 'configured' || buf.byteLength < 6) return;
    const bytes = new Uint8Array(buf);
    const isKey = bytes[0] === 1;
    // Nothing can be decoded until a key frame arrives (after connecting, a reconfigure, or a dropped frame).
    if (needKey && !isKey) { stats.clientDropped++; askKey(); return; }
    if (!isKey && decoder.decodeQueueSize > MAX_DECODE_QUEUE) {
      // The decoder is behind: skip deltas until the next key frame rather than falling further behind.
      stats.clientDropped++; needKey = true; askKey(true); return;
    }
    if (isKey) { needKey = false; stats.keyFrames++; }
    // Strictly increasing microsecond timestamps; also the key for the decode-time measurement.
    tsLast = Math.max(tsLast + 1, Math.round(performance.now() * 1000));
    submitted.set(tsLast, performance.now());
    if (submitted.size > 120) submitted.delete(submitted.keys().next().value);
    try {
      decoder.decode(new EncodedVideoChunk({ type: isKey ? 'key' : 'delta', timestamp: tsLast, data: bytes.subarray(5) }));
    } catch { onDecoderError(new Error('decode failed')); }
  }

  function onDecoded(frame) {
    const t = submitted.get(frame.timestamp);
    if (t != null) {
      submitted.delete(frame.timestamp);
      const ms = performance.now() - t;
      stats.decodeMs = stats.decodeMs ? stats.decodeMs * 0.8 + ms * 0.2 : ms;
    }
    // Keep only the newest frame: an older undrawn one is already stale.
    if (pendingFrame) { pendingFrame.close(); stats.clientDropped++; }
    pendingFrame = frame;
  }

  function onDecoderError() {
    const now = performance.now();
    decoderErrors = decoderErrors.filter((t) => now - t < 5000);
    decoderErrors.push(now);
    if (decoderErrors.length > 4) return fail('The video couldn’t be decoded. Try a different quality setting.');
    if (!hello) return;
    askKey(true);
    onHello(hello); // rebuilds the decoder, then waits for the key frame
  }

  function askKey(force) {
    const now = performance.now();
    if (!force && now - lastKeyAsk < 1000) return;
    if (now - lastKeyAsk < 250) return;
    lastKeyAsk = now;
    send({ t: 'key' });
  }

  function destroyDecoder() {
    decoderReady = false;
    submitted.clear();
    if (decoder) { try { if (decoder.state !== 'closed') decoder.close(); } catch {} decoder = null; }
  }
  function resetDecoder() {
    decoderGen++;
    destroyDecoder();
    needKey = true;
    if (pendingFrame) { pendingFrame.close(); pendingFrame = null; }
  }

  // One loop does everything that should happen once per display frame: draw, send coalesced input, edge-pan.
  function loop() {
    raf = requestAnimationFrame(loop);
    if (pendingFrame) {
      const t0 = performance.now();
      try { ctx.drawImage(pendingFrame, 0, 0); } catch {}
      pendingFrame.close(); pendingFrame = null;
      const ms = performance.now() - t0;
      stats.drawMs = stats.drawMs ? stats.drawMs * 0.8 + ms * 0.2 : ms;
      stats.drawn++; drawnWindow++;
    }
    flushInput();
    edgePan();
  }

  function updateReadout() {
    const now = performance.now();
    const span = (now - windowStart) / 1000;
    if (span >= 0.9) { stats.fps = drawnWindow / span; drawnWindow = 0; windowStart = now; }
    stats.delay = stats.rtt / 2 + stats.decodeMs + stats.drawMs;
    const dropped = stats.serverDropped + stats.clientDropped;
    readout.textContent = phase === 'live' ? `${Math.round(stats.fps)} fps · ${Math.round(stats.rtt)} ms` : '';
    if (!showStats || phase !== 'live') return;
    const rows = [
      ['Round trip', `${Math.round(stats.rtt)} ms`],
      ['Frames drawn', `${Math.round(stats.fps)} per second`],
      ['Data', `${Math.round(stats.kbps)} kbit/s`],
      ['Dropped', String(dropped)],
      ['Decode and draw', `${(stats.decodeMs + stats.drawMs).toFixed(1)} ms`],
      ['Encoder', stats.encoder || '–'],
      ['Delay (estimate)', `≈ ${Math.round(stats.delay)} ms`],
    ];
    clear(statsBox, rows.map(([k, v]) => [h('dt', null, k), h('dd', null, v)]));
  }

  // ---------- geometry ----------

  // The canvas element fills the stage and the picture is letterboxed inside it (object-fit: contain), so the
  // picture's real rectangle has to be worked out from the element's displayed rectangle.
  function pictureRect() {
    const w = canvas.width, hgt = canvas.height;
    if (!w || !hgt) return null;
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const s = Math.min(r.width / w, r.height / hgt);
    const pw = w * s, ph = hgt * s;
    return { left: r.left + (r.width - pw) / 2, top: r.top + (r.height - ph) / 2, pw, ph };
  }
  /** Client point to 0..1 picture coordinates. Outside the picture gives null, unless `edge` clamps it. */
  function norm(cx, cy, edge = false) {
    const p = pictureRect();
    if (!p) return null;
    let x = (cx - p.left) / p.pw, y = (cy - p.top) / p.ph;
    if (x < 0 || x > 1 || y < 0 || y > 1) {
      if (!edge) return null;
      x = clamp(x, 0, 1); y = clamp(y, 0, 1);
    }
    return { x: r4(x), y: r4(y) };
  }

  // ---------- local zoom / pan (view only; never changes what the PC sees) ----------
  function applyView() {
    const sw = stage.clientWidth, sh = stage.clientHeight;
    panX = clamp(panX, sw - sw * zoom, 0);
    panY = clamp(panY, sh - sh * zoom, 0);
    if (zoom <= 1.001) { zoom = 1; panX = 0; panY = 0; }
    view.style.transform = zoom === 1 ? '' : `translate(${panX}px, ${panY}px) scale(${zoom})`;
  }
  function resetView() { zoom = 1; panX = 0; panY = 0; applyView(); sync(); }
  function zoomAbout(prevMid, mid, newZoom) {
    const sr = stage.getBoundingClientRect();
    const ratio = newZoom / zoom;
    panX = (mid.x - sr.left) - ((prevMid.x - sr.left) - panX) * ratio;
    panY = (mid.y - sr.top) - ((prevMid.y - sr.top) - panY) * ratio;
    zoom = newZoom;
    applyView();
  }
  function toggleFit() {
    if (zoom > 1.001) { resetView(); return; }
    const p = pictureRect();
    if (!p || !canvas.width) return;
    const natural = canvas.width / p.pw; // zoom at which one picture pixel is one screen pixel
    if (natural <= 1.02) { toast('The picture already shows at full size.'); return; }
    zoom = Math.min(natural, MAX_ZOOM);
    const sw = stage.clientWidth, sh = stage.clientHeight;
    panX = (sw - sw * zoom) / 2; panY = (sh - sh * zoom) / 2;
    applyView(); sync();
  }
  // With a mouse there's no pinch, so hovering at the edge of a zoomed view scrolls it.
  let lastMouse = null;
  function edgePan() {
    if (zoom <= 1.001 || !lastMouse || touches.size) return;
    const r = stage.getBoundingClientRect();
    const m = 36, step = 10;
    let dx = 0, dy = 0;
    if (lastMouse.x < r.left + m) dx = step; else if (lastMouse.x > r.right - m) dx = -step;
    if (lastMouse.y < r.top + m) dy = step; else if (lastMouse.y > r.bottom - m) dy = -step;
    if (dx || dy) { panX += dx; panY += dy; applyView(); }
  }

  // ---------- input: batching ----------
  // Moves, relative moves and wheel deltas are held and sent once per animation frame, so a 1000 Hz mouse can't flood the socket.
  let pendingMove = null;               // { ev, edge } for a mouse, or { x, y } already normalised
  const relAcc = { x: 0, y: 0 };        // trackpad mode, in picture pixels
  const wheelAcc = { x: 0, y: 0 };      // touch scrolling
  let cursor = { x: 0.5, y: 0.5 };      // trackpad mode's idea of where the PC cursor is

  function flushInput() {
    if (pendingMove) {
      let p = pendingMove;
      pendingMove = null;
      if (p.ev) {
        // getCoalescedEvents only for the newest event: gives the most recent sub-frame position.
        const list = p.ev.getCoalescedEvents?.();
        const last = list && list.length ? list[list.length - 1] : p.ev;
        p = norm(last.clientX, last.clientY, p.edge);
      }
      if (p && canControl()) send({ t: 'mm', x: p.x, y: p.y });
    }
    if ((relAcc.x || relAcc.y) && canControl()) {
      const dx = Math.trunc(relAcc.x), dy = Math.trunc(relAcc.y);
      if (dx || dy) { send({ t: 'rel', dx, dy }); relAcc.x -= dx; relAcc.y -= dy; }
    }
    if ((Math.abs(wheelAcc.x) >= 1 || Math.abs(wheelAcc.y) >= 1) && canControl()) {
      send({ t: 'wh', dx: Math.round(wheelAcc.x), dy: Math.round(wheelAcc.y) });
      wheelAcc.x = wheelAcc.y = 0;
    }
  }

  // ---------- input: mouse ----------
  const mouseButtons = new Set();

  function onPointerDown(e) {
    view.focus({ preventScroll: true });
    if (!canControl()) return;
    if (e.pointerType === 'mouse') {
      const p = norm(e.clientX, e.clientY);
      if (!p) return;
      e.preventDefault();
      flushInput();
      mouseButtons.add(e.button);
      try { view.setPointerCapture(e.pointerId); } catch {}
      send({ t: 'md', b: e.button, ...p });
    } else {
      touchDown(e);
    }
  }
  function onPointerMove(e) {
    if (e.pointerType === 'mouse') {
      lastMouse = { x: e.clientX, y: e.clientY };
      if (!canControl()) return;
      pendingMove = { ev: e, edge: mouseButtons.size > 0 };
    } else {
      touchMove(e);
    }
  }
  function onPointerUp(e) {
    if (e.pointerType === 'mouse') {
      if (!mouseButtons.has(e.button)) return;
      mouseButtons.delete(e.button);
      flushInput();
      const p = norm(e.clientX, e.clientY, true);
      if (p) send({ t: 'mu', b: e.button, ...p });
    } else {
      touchUp(e);
    }
  }
  function onWheel(e) {
    e.preventDefault();
    if (!canControl()) return;
    const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1; // lines and pages to pixels
    send({ t: 'wh', dx: Math.round(e.deltaX * k), dy: Math.round(e.deltaY * k) });
  }

  // ---------- input: touch ----------
  const touches = new Map(); // pointerId -> { x, y, sx, sy }
  let tg = null;             // the current gesture
  let lastTapUp = 0;         // trackpad tap-then-drag
  let lastTwoTap = 0;        // direct mode: two-finger double tap resets the zoom

  const touchPoint = (t) => norm(t.x, t.y, true);

  function touchDown(e) {
    try { view.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
    const now = performance.now();
    if (touches.size === 1) {
      tg = { mode: 'one', t0: now, moved: false, downSent: false, long: false, timer: 0, tapDrag: touchMode === 'trackpad' && now - lastTapUp < DOUBLE_TAP_MS };
      if (touchMode === 'direct') {
        const p = touchPoint(touches.get(e.pointerId));
        if (p) { pendingMove = p; flushInput(); }
        // The left press is held back until the finger moves or lifts, so a long press can become a right click
        // without a stray left click first.
        tg.timer = setTimeout(longPress, LONG_PRESS_MS);
      }
    } else if (touches.size === 2) {
      cancelOne();
      const [a, b] = [...touches.values()];
      tg = { mode: 'two', t0: now, kind: null, cumMid: 0, cumDist: 0, prevMid: midOf(a, b), prevDist: distOf(a, b) };
    }
  }

  const midOf = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const distOf = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function longPress() {
    if (!tg || tg.mode !== 'one' || tg.moved || tg.downSent) return;
    const t = [...touches.values()][0];
    const p = t && touchPoint(t);
    if (!p || !canControl()) return;
    tg.long = true;
    navigator.vibrate?.(15);
    send({ t: 'md', b: 2, ...p });
    send({ t: 'mu', b: 2, ...p });
  }

  /** Drops a one-finger gesture that's turning into something else (a second finger arrived). */
  function cancelOne() {
    if (!tg || tg.mode !== 'one') return;
    clearTimeout(tg.timer);
    if (tg.downSent) {
      const at = touchMode === 'trackpad' ? cursor : (touchPoint([...touches.values()][0]) || cursor);
      send({ t: 'mu', b: 0, ...at });
    }
  }

  function touchMove(e) {
    const t = touches.get(e.pointerId);
    if (!t || !tg || !canControl()) return;
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    t.x = e.clientX; t.y = e.clientY;

    if (tg.mode === 'one') {
      if (!tg.moved && Math.hypot(t.x - t.sx, t.y - t.sy) > MOVE_SLOP) { tg.moved = true; clearTimeout(tg.timer); }
      if (touchMode === 'direct') {
        if (!tg.moved || tg.long) return;
        const p = touchPoint(t);
        if (!p) return;
        if (!tg.downSent) { flushInput(); send({ t: 'md', b: 0, ...p }); tg.downSent = true; }
        pendingMove = p;
      } else {
        const pr = pictureRect();
        if (!pr) return;
        const k = (canvas.width / pr.pw) * TOUCH_GAIN; // screen px to picture px
        relAcc.x += dx * k; relAcc.y += dy * k;
        cursor = { x: clamp(cursor.x + (dx * k) / canvas.width, 0, 1), y: clamp(cursor.y + (dy * k) / canvas.height, 0, 1) };
        if (tg.tapDrag && tg.moved && !tg.downSent) { flushInput(); send({ t: 'md', b: 0, x: r4(cursor.x), y: r4(cursor.y) }); tg.downSent = true; }
      }
    } else if (tg.mode === 'two' && touches.size >= 2) {
      const [a, b] = [...touches.values()];
      const mid = midOf(a, b), dist = distOf(a, b);
      const dm = { x: mid.x - tg.prevMid.x, y: mid.y - tg.prevMid.y };
      const dd = dist - tg.prevDist;
      tg.cumMid += Math.hypot(dm.x, dm.y); tg.cumDist += Math.abs(dd);
      // Decide once whether this is a pinch or a scroll, so a scroll doesn't zoom by accident.
      if (!tg.kind) {
        if (touchMode === 'direct' && tg.cumDist > 12 && tg.cumDist > tg.cumMid * 0.8) tg.kind = 'pinch';
        else if (tg.cumMid > 10) tg.kind = 'scroll';
      }
      if (tg.kind === 'scroll') {
        // Natural direction: dragging up scrolls down.
        wheelAcc.x += -dm.x * SCROLL_GAIN; wheelAcc.y += -dm.y * SCROLL_GAIN;
      } else if (tg.kind === 'pinch' && tg.prevDist > 0) {
        zoomAbout(tg.prevMid, mid, clamp(zoom * (dist / tg.prevDist), 1, MAX_ZOOM));
        sync();
      }
      tg.prevMid = mid; tg.prevDist = dist;
    }
  }

  function touchUp(e) {
    const t = touches.get(e.pointerId);
    if (!t) return;
    touches.delete(e.pointerId);
    const cancelled = e.type === 'pointercancel';
    const now = performance.now();
    if (tg && tg.mode === 'one') {
      clearTimeout(tg.timer);
      const was = tg;
      tg = null;
      if (!canControl()) return;
      flushInput();
      if (touchMode === 'direct') {
        const p = touchPoint({ x: e.clientX, y: e.clientY }) || touchPoint(t);
        if (was.downSent && p) send({ t: 'mu', b: 0, ...p });
        else if (!was.long && !was.moved && !cancelled && p) { send({ t: 'md', b: 0, ...p }); send({ t: 'mu', b: 0, ...p }); }
      } else {
        const at = { x: r4(cursor.x), y: r4(cursor.y) };
        if (was.downSent) send({ t: 'mu', b: 0, ...at });
        else if (!was.moved && !cancelled && now - was.t0 < TAP_MS) {
          send({ t: 'md', b: 0, ...at }); send({ t: 'mu', b: 0, ...at });
          lastTapUp = now;
        }
      }
    } else if (tg && tg.mode === 'two') {
      const was = tg;
      tg = { mode: 'spent' }; // ignore the remaining finger until everything lifts
      const quick = !cancelled && !was.kind && was.cumMid < 10 && was.cumDist < 12 && now - was.t0 < DOUBLE_TAP_MS + TAP_MS;
      if (quick) {
        if (touchMode === 'trackpad') {
          if (canControl()) { const at = { x: r4(cursor.x), y: r4(cursor.y) }; send({ t: 'md', b: 2, ...at }); send({ t: 'mu', b: 2, ...at }); }
        } else if (now - lastTwoTap < 500) { lastTwoTap = 0; resetView(); }
        else lastTwoTap = now;
      }
    }
    if (!touches.size) tg = null;
  }

  // ---------- input: keyboard ----------
  const heldKeys = new Set();
  const sticky = new Set();

  function onKeyDown(e) {
    if (!canControl()) return;
    e.preventDefault(); // browser-reserved shortcuts (Ctrl+W, Ctrl+T, Alt+F4…) can't be intercepted; the rest belong to the PC
    // The PC repeats a held key by itself, so browser auto-repeat would double it.
    if (e.repeat) return;
    heldKeys.add(e.code);
    send({ t: 'kd', c: e.code });
  }
  function onKeyUp(e) {
    if (!canControl()) return;
    e.preventDefault();
    if (!heldKeys.delete(e.code)) return;
    send({ t: 'ku', c: e.code });
  }
  function onViewBlur(e) {
    // Moving to the toolbar or key tray keeps the session; keys physically held would never see their key-up, so let them go.
    const keep = e.relatedTarget && stage.contains(e.relatedTarget);
    if (keep) releasePhysicalKeys(); else releaseAll();
  }
  function releasePhysicalKeys() {
    for (const c of heldKeys) send({ t: 'ku', c });
    heldKeys.clear();
  }
  /** Lets go of every key and button on the PC (focus lost, stop, tab hidden). */
  function releaseAll() {
    heldKeys.clear(); mouseButtons.clear(); sticky.clear();
    touches.clear();
    if (tg) { clearTimeout(tg.timer); tg = null; }
    pendingMove = null; relAcc.x = relAcc.y = 0; wheelAcc.x = wheelAcc.y = 0;
    stickyBtns.forEach((b) => b.setAttribute('aria-pressed', 'false'));
    send({ t: 'rk' });
  }

  function tap(code) {
    if (!canControl()) return;
    send({ t: 'kd', c: code }); send({ t: 'ku', c: code });
  }
  function combo(codes) {
    if (!canControl()) return;
    codes.forEach((c) => send({ t: 'kd', c }));
    [...codes].reverse().forEach((c) => send({ t: 'ku', c }));
  }
  function toggleSticky(code) {
    if (!canControl()) return;
    const on = !sticky.has(code);
    if (on) sticky.add(code); else sticky.delete(code);
    send({ t: on ? 'kd' : 'ku', c: code });
    stickyBtns.get(code).setAttribute('aria-pressed', String(on));
  }
  function toggleTray(force) {
    const open = force ?? tray.hidden;
    tray.hidden = !open;
    trayBtn.setAttribute('aria-expanded', String(open));
    showToolbar(true);
  }

  // ---------- input: phone keyboard ----------
  let composing = false;
  function openPhoneKeyboard() { kbd.value = ''; kbd.focus(); }
  const typeText = (s) => { if (s && canControl()) send({ t: 'tx', s }); };
  kbd.addEventListener('keydown', (e) => {
    const code = SOFT_KEYS[e.key];
    if (!code || composing || e.isComposing) return;
    e.preventDefault();
    tap(code);
  });
  kbd.addEventListener('compositionstart', () => { composing = true; });
  kbd.addEventListener('compositionend', (e) => { composing = false; typeText(e.data); kbd.value = ''; });
  kbd.addEventListener('beforeinput', (e) => {
    if (composing || e.isComposing) return;
    if (e.inputType === 'deleteContentBackward') { e.preventDefault(); tap('Backspace'); }
    else if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') { e.preventDefault(); tap('Enter'); }
    else if (e.inputType.startsWith('insert')) {
      const text = e.data ?? e.dataTransfer?.getData('text/plain');
      if (text) { e.preventDefault(); typeText(text); }
    }
  });
  kbd.addEventListener('input', () => { if (!composing) kbd.value = ''; });

  // ---------- toolbar visibility ----------
  function showToolbar(stay) {
    clearTimeout(hideTimer);
    stage.classList.remove('rv-hide');
    toolbar.inert = false;
    if (!stay || phase !== 'live') return;
    hideTimer = setTimeout(maybeHide, 3000);
  }
  function maybeHide() {
    if (phase !== 'live') return;
    // Keep it while it's being used.
    if (toolbar.matches(':hover') || toolbar.contains(document.activeElement) || (!tray.hidden && tray.matches(':hover'))) { hideTimer = setTimeout(maybeHide, 1500); return; }
    stage.classList.add('rv-hide');
    toolbar.inert = true;
    tray.hidden = true; trayBtn.setAttribute('aria-expanded', 'false');
  }
  function onStageActivity(e) {
    if (phase !== 'live') return;
    const r = stage.getBoundingClientRect();
    if (e.clientY - r.top < 56) showToolbar(true);
  }
  toolbar.addEventListener('focusin', () => showToolbar(true));
  toolbar.addEventListener('pointerenter', () => showToolbar(true));

  // ---------- fullscreen, wake lock, page lifecycle ----------
  function isFullscreen() { return (document.fullscreenElement || document.webkitFullscreenElement) === stage; }
  async function toggleFullscreen() {
    try {
      if (isFullscreen()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else await (stage.requestFullscreen || stage.webkitRequestFullscreen).call(stage);
    } catch { toast('Full screen isn’t available here.', { error: true }); }
  }
  function exitFullscreen() {
    if (isFullscreen()) { try { (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch {} }
  }
  function onFullscreenChange() {
    // Keyboard lock lets system keys (Win, Alt+Tab, Esc) reach the PC while fullscreen. Only works in Chromium.
    try {
      if (isFullscreen()) navigator.keyboard?.lock?.();
      else navigator.keyboard?.unlock?.();
    } catch {}
    requestAnimationFrame(applyView);
    sync();
  }

  async function requestWakeLock() {
    try {
      if (wakeLock || !navigator.wakeLock) return;
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { wakeLock = null; }
  }
  function releaseWakeLock() { try { wakeLock?.release(); } catch {} wakeLock = null; }

  function onVisibility() {
    if (document.hidden) { if (phase === 'live') releaseAll(); return; }
    if (phase === 'live') { askKey(true); requestWakeLock(); } // frames were skipped while hidden
  }
  const onPageHide = () => { if (phase === 'live') send({ t: 'rk' }); };

  // ---------- wiring ----------
  view.addEventListener('pointerdown', onPointerDown);
  view.addEventListener('pointermove', onPointerMove);
  view.addEventListener('pointerup', onPointerUp);
  view.addEventListener('pointercancel', onPointerUp);
  view.addEventListener('wheel', onWheel, { passive: false });
  view.addEventListener('contextmenu', (e) => e.preventDefault());
  view.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') lastMouse = null; });
  view.addEventListener('keydown', onKeyDown);
  view.addEventListener('keyup', onKeyUp);
  view.addEventListener('blur', onViewBlur);
  stage.addEventListener('pointermove', onStageActivity, { passive: true });
  stage.addEventListener('pointerdown', onStageActivity, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  window.addEventListener('pagehide', onPageHide);
  const onWindowBlur = () => { if (phase === 'live') releaseAll(); };
  window.addEventListener('blur', onWindowBlur);
  const resizeObs = typeof ResizeObserver === 'function' ? new ResizeObserver(() => applyView()) : null;
  resizeObs?.observe(stage);

  raf = requestAnimationFrame(loop);
  statsTimer = setInterval(updateReadout, 500);
  setPhase('idle');

  // For the automated test: the canvas (to read pixels) and the live stats object.
  if (location.search.includes('debug=1')) window.__tnRemote = { canvas, stats };

  return function cleanup() {
    alive = false;
    userStopped = true;
    teardown();
    cancelAnimationFrame(raf);
    clearInterval(statsTimer);
    clearTimeout(hideTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('fullscreenchange', onFullscreenChange);
    document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('blur', onWindowBlur);
    resizeObs?.disconnect();
    document.body.classList.remove('rv-live');
    if (window.__tnRemote?.canvas === canvas) delete window.__tnRemote;
    // The stylesheet link stays: it is tiny and cached, and re-adding it on every visit would flash unstyled content.
  };
}
