// Remote desktop input (server/remote/input.js): validation, clamping, coalescing, key map and release, with the native
// layer mocked. The only real native call is input.monitors, which injects nothing.
import * as input from '../server/remote/input.js';

let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = (v) => JSON.stringify(v);

let calls = [];
let throwing = false;
const fake = (method, args) => {
  calls.push({ method, args });
  if (throwing) { if (calls.length % 2) throw new Error('sync boom'); return Promise.reject(new Error('async boom')); }
  if (method === 'input.monitors') return Promise.resolve({ monitors: [{ index: 0, name: '\\\\.\\DISPLAY1', x: 0, y: 0, w: 1920, h: 1080, primary: true }], virtual: { x: 0, y: 0, w: 1920, h: 1080 } });
  return Promise.resolve(true);
};
input.setNativeForTest(fake);
const reset = () => { calls = []; throwing = false; };
const by = (m) => calls.filter((c) => c.method === m);

// monitors
{
  const m = await input.monitors();
  ok(m.length === 1 && m[0].w === 1920 && m[0].primary === true && m.virtual?.w === 1920, 'monitors() maps the helper result', j(m));
  const n0 = calls.length; await input.monitors();
  ok(calls.length === n0, 'monitors() is cached');
  ok(input.available === true, 'available is true with a working native layer');
}

// key map
{
  const K = input.KEY_MAP;
  const codes = [];
  for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') codes.push('Key' + c);
  for (let i = 0; i <= 9; i++) codes.push('Digit' + i, 'Numpad' + i);
  for (let i = 1; i <= 24; i++) codes.push('F' + i);
  codes.push('Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Semicolon', 'Quote', 'Backquote', 'Backslash', 'Comma', 'Period', 'Slash',
    'Escape', 'Tab', 'CapsLock', 'Enter', 'Space', 'Backspace', 'ContextMenu', 'PrintScreen', 'ScrollLock', 'Pause', 'MetaLeft', 'MetaRight',
    'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'Insert', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'NumLock', 'NumpadEnter', 'NumpadAdd', 'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadDecimal');
  const missing = codes.filter((c) => !K[c]);
  ok(missing.length === 0, 'key map covers the standard codes', missing.join(','));
  const bad = Object.entries(K).filter(([, v]) => !(v.vk ? v.vk > 0 && v.vk < 256 : v.scan > 0 && v.scan < 256));
  ok(bad.length === 0, 'every scan code is 1..255', j(bad));
  ok(K.KeyA.scan === 0x1E && !K.KeyA.ext && K.KeyQ.scan === 0x10 && K.Digit1.scan === 2 && K.Space.scan === 0x39 && K.Enter.scan === 0x1C, 'plain scan codes');
  const ext = ['ControlRight', 'AltRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Insert', 'Delete', 'Home', 'End', 'PageUp', 'PageDown',
    'NumLock', 'NumpadEnter', 'NumpadDivide', 'MetaLeft', 'MetaRight', 'PrintScreen', 'ContextMenu'];
  ok(ext.every((c) => K[c].ext === true), 'extended flags set');
  const plain = ['ControlLeft', 'AltLeft', 'ShiftLeft', 'ShiftRight', 'Numpad7', 'NumpadAdd', 'KeyA', 'F12'];
  ok(plain.every((c) => K[c].ext === false), 'plain keys not extended');
  ok(K.Numpad7.scan === 0x47 && !K.Numpad7.ext && K.Home.scan === 0x47 && K.Home.ext, 'numpad 7 and Home share a scan code, differ by the flag');
  ok(K.Pause.vk === 0x13, 'Pause uses a virtual key');
  const seen = new Map(); const dup = [];
  for (const [c, v] of Object.entries(K)) { const id = `${v.scan}/${v.ext}/${v.vk || 0}`; if (seen.has(id) && !/^(Meta|OS)/.test(c)) dup.push(c + '=' + seen.get(id)); seen.set(id, c); }
  ok(dup.length === 0, 'no two codes share a scan code (except Meta/OS aliases)', dup.join(','));
}

// control off
{
  reset();
  const s = input.createSession({ monitor: 0, control: false });
  for (const m of [{ t: 'mm', x: .5, y: .5 }, { t: 'md', b: 0, x: .1, y: .1 }, { t: 'kd', c: 'KeyA' }, { t: 'tx', s: 'hi' }, { t: 'wh', dy: 120 }, { t: 'rel', dx: 5, dy: 5 }]) s.handle(m);
  await sleep(30);
  ok(calls.length === 0, 'control:false ignores everything', j(calls));
  s.setControl(true); s.handle({ t: 'kd', c: 'KeyA' });
  ok(by('input.key').length === 1, 'setControl(true) enables input');
  s.setControl(false);
  ok(by('input.releaseAll').length === 1 && by('input.key').some((c) => c.args.down === false), 'setControl(false) releases what was held');
  s.release();
}

// validation
{
  reset();
  const s = input.createSession({ monitor: 2, control: true });
  const junk = [null, undefined, 5, 'mm', [], {}, { t: 7 }, { t: 'zzz' }, { t: 'mm', x: NaN, y: .5 }, { t: 'mm', x: Infinity, y: 0 }, { t: 'mm', x: '0.5', y: .5 },
    { t: 'mm' }, { t: 'md', b: 3, x: 0, y: 0 }, { t: 'md', b: -1 }, { t: 'md', b: '0' }, { t: 'md', b: 0.5 }, { t: 'kd', c: 'Nope' }, { t: 'kd', c: 5 }, { t: 'kd', c: '__proto__' },
    { t: 'kd', c: 'toString' }, { t: 'kd', c: 'constructor' }, { t: 'tx', s: 5 }, { t: 'tx', s: '' }, { t: 'tx', s: 'a'.repeat(201) }, { t: 'wh', dx: NaN, dy: NaN }, { t: 'wh' },
    { t: 'rel', dx: 'x', dy: 1 }, { t: 'mm', x: .5, y: .5, a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7 }];
  for (const m of junk) s.handle(m);
  await sleep(30);
  ok(calls.length === 0, 'malformed and unknown messages are ignored', j(calls.map((c) => c.method)));

  s.handle({ t: 'mm', x: 5, y: -3 }); await sleep(30);
  ok(by('input.move').length === 1 && j(by('input.move')[0].args) === j({ m: 2, x: 1, y: 0 }), 'coordinates are clamped to 0..1 and carry the monitor', j(calls));

  reset();
  s.handle({ t: 'md', b: 2, x: 0.25, y: 0.75 });
  ok(calls[0]?.method === 'input.move' && calls[1]?.method === 'input.button' && calls[1].args.b === 2 && calls[1].args.down === true, 'md moves first, then presses', j(calls));
  s.handle({ t: 'mu', b: 2 });
  ok(by('input.button').length === 2 && by('input.button')[1].args.down === false, 'mu releases');

  reset();
  s.handle({ t: 'tx', s: 'héllo 😀' });
  ok(by('input.text').length === 1 && by('input.text')[0].args.s === 'héllo 😀', 'tx passes Unicode through');

  reset();
  s.handle({ t: 'kd', c: 'ArrowUp' }); s.handle({ t: 'ku', c: 'ArrowUp' });
  ok(j(calls.map((c) => c.args)) === j([{ scan: 0x48, ext: true, vk: 0, down: true }, { scan: 0x48, ext: true, vk: 0, down: false }]), 'kd/ku send scan + ext', j(calls));

  reset();
  s.handle({ t: 'wh', dy: 100 });
  ok(by('input.wheel')[0]?.args.dy === -120 && by('input.wheel')[0].args.dx === 0, 'scroll down 100px = one notch down', j(calls));
  reset();
  s.handle({ t: 'wh', dx: 100, dy: -50 });
  ok(by('input.wheel')[0]?.args.dx === 120 && by('input.wheel')[0].args.dy === 60, 'horizontal and up', j(calls));
  reset();
  for (let i = 0; i < 10; i++) s.handle({ t: 'wh', dy: 1 });   // 1.2 units each: remainders carry, nothing is lost
  const sum = by('input.wheel').reduce((a, c) => a + c.args.dy, 0);
  ok(sum === -12, 'small wheel deltas accumulate without loss', String(sum));
  reset();
  s.handle({ t: 'wh', dy: 1e9 });
  ok(Math.abs(by('input.wheel')[0].args.dy) <= 6000, 'huge wheel delta is clamped', j(calls));
  s.release();
}

// coalescing
{
  reset();
  const s = input.createSession({ monitor: 0, control: true });
  for (let i = 0; i < 100; i++) s.handle({ t: 'mm', x: i / 100, y: 0.5 });
  await sleep(40);
  const mv = by('input.move');
  ok(mv.length > 0 && mv.length <= 3, `100 mm in a loop make few native calls (${mv.length})`);
  ok(mv.at(-1).args.x === 0.99, 'last position wins', j(mv.at(-1)));
  reset();
  for (let i = 0; i < 10; i++) s.handle({ t: 'rel', dx: 3, dy: -2 });
  await sleep(40);
  const sumx = by('input.rel').reduce((a, c) => a + c.args.dx, 0); const sumy = by('input.rel').reduce((a, c) => a + c.args.dy, 0);
  ok(sumx === 30 && sumy === -20 && by('input.rel').length <= 3, 'rel deltas are summed, not dropped', j(calls));
  // spaced out: ~120/s all pass roughly one per 8 ms
  reset();
  const t0 = Date.now();
  while (Date.now() - t0 < 120) { s.handle({ t: 'mm', x: Math.random(), y: Math.random() }); await sleep(1); }
  await sleep(20);
  ok(by('input.move').length <= 120 / 8 + 4, `rate is bounded (${by('input.move').length} calls in 120 ms)`);
  s.release();
}

// release
{
  reset();
  const s = input.createSession({ monitor: 0, control: true });
  s.handle({ t: 'kd', c: 'ShiftLeft' }); s.handle({ t: 'kd', c: 'KeyA' }); s.handle({ t: 'ku', c: 'KeyA' }); s.handle({ t: 'md', b: 0, x: .5, y: .5 });
  calls = [];
  s.release(); s.release();
  ok(by('input.releaseAll').length === 1, 'release() calls releaseAll once even when called twice', j(calls));
  const ups = by('input.key').filter((c) => !c.args.down);
  ok(ups.length === 1 && ups[0].args.scan === 0x2A && by('input.button').length === 1 && by('input.button')[0].args.down === false,
    'release() also lifts exactly the keys and buttons still held', j(calls));
  calls = [];
  s.handle({ t: 'kd', c: 'KeyA' }); s.handle({ t: 'mm', x: .1, y: .1 }); await sleep(20);
  ok(calls.length === 0, 'nothing is injected after release()');
  // rk
  const s2 = input.createSession({ monitor: 0, control: true });
  s2.handle({ t: 'kd', c: 'ControlRight' }); calls = [];
  s2.handle({ t: 'rk' });
  ok(by('input.releaseAll').length === 1 && by('input.key')[0]?.args.down === false && by('input.key')[0].args.ext === true, 'rk releases all', j(calls));
  s2.handle({ t: 'kd', c: 'KeyB' });
  ok(by('input.key').length === 2, 'session still works after rk');
  s2.release();
}

// native failures
{
  reset(); throwing = true;
  const s = input.createSession({ monitor: 0, control: true });
  let threw = false;
  try {
    for (let i = 0; i < 6; i++) { s.handle({ t: 'kd', c: 'KeyA' }); s.handle({ t: 'tx', s: 'x' }); s.handle({ t: 'md', b: 0, x: 0, y: 0 }); s.handle({ t: 'wh', dy: 200 }); s.handle({ t: 'mm', x: .2, y: .2 }); }
    await sleep(30); s.release();
  } catch { threw = true; }
  await sleep(10);
  ok(!threw && calls.length > 0, 'a native call that throws or rejects never throws out of handle()/release()');
  throwing = false;
  input.setNativeForTest(() => { throw new Error('down'); });
  ok((await input.monitors()).length === 0, 'monitors() is [] when the native layer fails');
}

// real native call: monitors only, injects nothing
if (process.platform === 'win32') {
  input.setNativeForTest(null);
  const m = await input.monitors();
  ok(Array.isArray(m) && m.length >= 1 && m.every((x) => x.w > 0 && x.h > 0 && typeof x.name === 'string'), 'real input.monitors lists the displays', j(m));
  ok(m.filter((x) => x.primary).length === 1, 'exactly one primary monitor', j(m));
  ok(!!m.virtual && m.virtual.w >= Math.max(...m.map((x) => x.x + x.w)) - Math.min(...m.map((x) => x.x)), 'virtual desktop covers every monitor', j(m.virtual));
  console.log('INFO', j(m), j(m.virtual));
} else {
  input.setNativeForTest(null);
  ok((await input.monitors()).length === 0 && input.available === false, 'off Windows: no monitors, not available');
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
