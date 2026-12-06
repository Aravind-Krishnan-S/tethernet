// Remote desktop: the hub streams this PC's screen as H.264 over /ws/remote. Uses the real ffmpeg and screen capture
// (nothing is recorded or kept), and never sends input: every connection here is view-only so the real mouse is untouched.
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { AuSplitter, findNal, parseSps, NAL } from '../server/remote/au.js';
import { cleanSettings, buildArgs } from '../server/remote/capture.js';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'remote');
const PORT = 7806, BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };

// ---------- pure logic: settings, ffmpeg arguments, access units, SPS ----------
{
  const c = cleanSettings({ monitor: '3', fps: '200', bitrate: '10', scale: 'x' });
  ok(c.monitor === 3 && c.fps === 60 && c.bitrate === 500 && c.scale === 100, 'settings are clamped to sane values', JSON.stringify(c));
  ok(cleanSettings({ fps: 30 }, { fps: 60, bitrate: 4000 }).bitrate === 4000, 'a partial change keeps the other values');
  const a = buildArgs('h264_qsv', cleanSettings({ scale: 50 })).join(' ');
  ok(a.includes('ddagrab') && a.includes('scale_qsv') && a.includes('aud=insert') && a.includes('-bf 0'), 'QSV: zero-copy chain, scaled, delimiters, no B-frames');
  ok(buildArgs('libx264', cleanSettings({})).join(' ').includes('zerolatency'), 'the software fallback is tuned for low delay');

  // a tiny Annex-B stream: [AUD][SPS][PPS][IDR] [AUD][P] [AUD][P]; the first two units are split on the next delimiter,
  // the last one is released by the settle timer without waiting for another frame
  const sc = (t, body = []) => Buffer.from([0, 0, 0, 1, t, ...body]);
  const sps = Buffer.from([0x67, 0x64, 0x00, 0x28, 0xac, 0xd9, 0x40, 0x78, 0x02, 0x27, 0xe5, 0xc0, 0x44, 0x00, 0x00, 0x03, 0x00, 0x04, 0x00, 0x00, 0x03, 0x00, 0xf0, 0x3c, 0x60, 0xc6, 0x58]);
  const stream = Buffer.concat([sc(0x09, [0xf0]), Buffer.from([0, 0, 0, 1]), sps, sc(0x68, [0xee]), sc(0x65, [1, 2, 3]), sc(0x09, [0xf0]), sc(0x41, [4, 5]), sc(0x09, [0xf0]), sc(0x41, [6])]);
  const got = [];
  const sp = new AuSplitter((u, k) => got.push([u.length, k]), { settleMs: 20 });
  for (let i = 0; i < stream.length; i += 7) sp.push(stream.subarray(i, i + 7)); // dribbled in odd pieces
  ok(got.length === 2 && got[0][1] === true && got[1][1] === false, 'access units are cut at delimiters, the key frame is recognised', JSON.stringify(got));
  await sleep(60);
  ok(got.length === 3, 'the last frame is released by the settle timer instead of waiting for the next one', String(got.length));
  sp.close();
  const info = parseSps(findNal(Buffer.concat([sc(0x09), Buffer.from([0, 0, 0, 1]), sps]), NAL.SPS));
  ok(info && info.w === 1920 && info.h === 1080 && info.codec === 'avc1.640028', 'picture size and codec string come out of the SPS', JSON.stringify(info));
}

// ---------- the hub ----------
fs.rmSync(TMP, { recursive: true, force: true });
const hub = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
  env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: path.join(TMP, 'data'), TETHER_NO_LOCAL_WORKER: '1' }, stdio: 'ignore',
});
let cookie = '';
const req = async (method, p, body) => {
  const res = await fetch(BASE + p, { method, headers: { Origin: BASE, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null) };
};
/** A viewer: collects the hello, frames and text messages. */
const viewer = (qs, { cookieOverride, origin = BASE } = {}) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/remote?${qs}`, { headers: { Origin: origin, Cookie: cookieOverride ?? cookie } });
  const v = { ws, hello: null, frames: [], texts: [], status: null, closed: false, t0: Date.now() };
  ws.on('unexpected-response', (r, res) => { v.status = res.statusCode; resolve(v); });
  ws.on('open', () => resolve(v));
  ws.on('message', (d, bin) => {
    if (bin) v.frames.push({ key: d[0] === 1, at: d.readUInt32LE(1), got: Date.now(), size: d.length - 5, d });
    else { const m = JSON.parse(d.toString()); v.texts.push(m); if (m.type === 'hello') v.hello = m; }
  });
  ws.on('close', () => { v.closed = true; });
  ws.on('error', () => resolve(v));
});
const until = async (pred, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { if (pred()) return true; await sleep(50); } return false; };

try {
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/auth/state'); break; } catch { await sleep(300); } }
  await req('POST', '/api/auth/setup', { passcode: 'remote-test-passcode' });

  const noAuth = await viewer('control=0', { cookieOverride: '' });
  ok(noAuth.status === 401, 'a viewer without a session is refused', String(noAuth.status));
  const wrongOrigin = await viewer('control=0', { origin: 'http://evil.example' });
  ok(wrongOrigin.status === 401, 'a viewer from another site is refused', String(wrongOrigin.status));

  const info = (await req('GET', '/api/remote/info')).json;
  ok(info && info.enabled === true && typeof info.ffmpeg === 'boolean', 'the info route says whether remote desktop is on and ffmpeg is there', JSON.stringify(info));
  if (!info?.ffmpeg || process.platform !== 'win32') { console.log('Skipped the stream checks: needs Windows and ffmpeg.'); }
  else {
    const v = await viewer('control=0&fps=60&bitrate=8000');
    ok(await until(() => v.hello && v.frames.length >= 30), 'a viewer gets the hello and a stream of frames', JSON.stringify({ hello: !!v.hello, frames: v.frames.length, texts: v.texts }));
    const h = v.hello || {};
    ok(h.w > 100 && h.h > 100 && /^avc1\.[0-9a-f]{6}$/.test(h.codec) && h.encoder && h.control === false, 'hello carries the picture size, codec string, encoder, and says view-only', JSON.stringify(h));
    ok(v.frames[0]?.key === true && v.frames[0].d.subarray(5, 11).toString('hex').startsWith('0000000109') || v.frames[0].d.subarray(5, 9).toString('hex') === '00000109' || v.frames[0].d.subarray(5, 8).toString('hex') === '000001', 'the first frame is a key frame that starts with a delimiter');
    const deltas = v.frames.filter((f) => !f.key).length;
    ok(deltas > 10, 'most frames are small delta frames', `${deltas}/${v.frames.length}`);
    await sleep(1500);
    ok(v.texts.some((t) => t.type === 'stats' && t.fps > 10), 'stats arrive about once a second', JSON.stringify(v.texts.filter((t) => t.type === 'stats').slice(-1)));
    v.ws.send(JSON.stringify({ t: 'ping', n: 7, c: 123.5 }));
    ok(await until(() => v.texts.some((t) => t.type === 'pong' && t.n === 7 && t.c === 123.5), 3000), 'ping is answered with the same numbers');
    // frames are timestamped when sent: the server-side stamp is recent when they arrive
    const lag = v.frames.slice(-20).map((f) => ((f.got >>> 0) - f.at) | 0);
    ok(lag.every((ms) => ms > -200 && ms < 200), 'frames reach the viewer within 200 ms of being stamped (loopback)', JSON.stringify(lag));

    // changing the settings restarts the encoder and sends a new hello, then a key frame first
    const before = v.frames.length;
    v.ws.send(JSON.stringify({ t: 'cfg', fps: 30, bitrate: 2000, scale: 50 }));
    ok(await until(() => v.hello?.scale === 50 && v.hello.fps === 30 && v.frames.length > before + 5), 'cfg restarts the stream at a new size', JSON.stringify(v.hello));
    ok(v.hello.w <= Math.ceil(h.w / 2) + 2, 'half scale really halves the picture', `${h.w} -> ${v.hello.w}`);
    const idx = v.frames.findIndex((f, i) => i >= before && f.key);
    ok(idx >= 0, 'a key frame follows the change');

    // input is ignored in view-only mode (the PC's mouse must not move: nothing here would catch it, so just check no error)
    v.ws.send(JSON.stringify({ t: 'mm', x: 0.5, y: 0.5 }));
    v.ws.send(JSON.stringify({ t: 'kd', c: 'KeyA' }));
    v.ws.send('not json');
    await sleep(300);
    ok(!v.closed, 'input and junk sent to a view-only session are ignored without closing it');

    // limits: a third viewer is turned away politely
    const v2 = await viewer('control=0');
    ok(await until(() => v2.hello, 10000), 'a second viewer can watch too');
    const v3 = await viewer('control=0');
    ok(await until(() => v3.texts.some((t) => t.type === 'error') && v3.closed, 4000), 'a third viewer is told the PC is busy and disconnected', JSON.stringify(v3.texts));
    v2.ws.close(); await sleep(300);

    // the owner can turn it off: viewers are disconnected with a plain message and new ones refused
    await req('POST', '/api/remote/settings', { enabled: false });
    ok(await until(() => v.closed && v.texts.some((t) => t.type === 'error' && /turned off/i.test(t.message)), 4000), 'turning it off disconnects viewers with a reason', JSON.stringify(v.texts.slice(-2)));
    const v4 = await viewer('control=0');
    ok(await until(() => v4.texts.some((t) => t.type === 'error') && v4.closed, 4000), 'and new viewers are refused while it is off');
    await req('POST', '/api/remote/settings', { enabled: true });
    const audit = JSON.stringify((await req('GET', '/api/security/audit')).json || '');
    ok(/remote desktop started/.test(audit), 'starting a session is written to the audit log');
  }
} catch (e) { fails++; console.error('FAIL threw', e); }
finally { hub.kill(); }
console.log(fails ? `\n${fails} remote desktop check(s) failed` : '\nAll remote desktop checks passed');
process.exit(fails ? 1 : 0);
