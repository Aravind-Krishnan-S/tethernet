// Screen capture: ffmpeg's `ddagrab` (Windows desktop duplication, stays on the GPU) into a hardware H.264 encoder, with
// a software fallback. One ffmpeg process per viewer; it writes an Annex-B stream that au.js cuts into frames.
import { spawn, execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { AuSplitter, findNal, parseSps, NAL } from './au.js';

export const clamp = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d; };

/** Settings a viewer may ask for, clamped to sane values. */
export function cleanSettings(q = {}, base = {}) {
  return {
    monitor: clamp(q.monitor ?? base.monitor, 0, 15, 0),
    fps: clamp(q.fps ?? base.fps, 15, 60, 60),
    bitrate: clamp(q.bitrate ?? base.bitrate, 500, 40000, 8000),
    scale: clamp(q.scale ?? base.scale, 25, 100, 100),
  };
}

const FFMPEG = () => process.env.TETHER_FFMPEG || 'ffmpeg';

let encoderList = null;
/** Which H.264 encoders this ffmpeg has (cached), or null when ffmpeg is missing. */
export function probeEncoders() {
  if (!encoderList) {
    encoderList = new Promise((resolve) => {
      execFile(FFMPEG(), ['-hide_banner', '-encoders'], { windowsHide: true, timeout: 8000 }, (err, out) => {
        if (err) return resolve(null);
        resolve(['h264_qsv', 'h264_nvenc', 'h264_amf', 'libx264'].filter((e) => new RegExp(`\\b${e}\\b`).test(out)));
      });
    });
  }
  return encoderList;
}

let working = null; // the encoder that last produced a picture on this PC
const failed = new Set();

/** ffmpeg arguments for an encoder. */
export function buildArgs(enc, s) {
  const grab = `ddagrab=output_idx=${s.monitor}:framerate=${s.fps}`;
  const kbps = `${s.bitrate}k`;
  const even = (n) => `trunc(${n}*${s.scale}/100/2)*2`; // every encoder wants even sizes
  const scale = s.scale < 100 ? `scale=${even('iw')}:${even('ih')}:flags=fast_bilinear,` : '';
  const sys = `${grab},hwdownload,format=bgra,${scale}format=nv12`; // copied to memory, for encoders without zero-copy
  const out = ['-an', '-bf', '0', '-g', String(s.fps), '-b:v', kbps, '-maxrate', kbps, '-bufsize', `${Math.round((s.bitrate / s.fps) * 2)}k`,
    '-bsf:v', 'h264_metadata=aud=insert', '-flush_packets', '1', '-f', 'h264', 'pipe:1']; // a key frame every second
  const head = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-fflags', 'nobuffer', '-flags', 'low_delay'];
  switch (enc) {
    case 'h264_qsv': { // zero-copy: the captured frame never leaves the GPU
      const sc = s.scale < 100 ? `,scale_qsv=w=${even('iw')}:h=${even('ih')}` : '';
      return [...head, '-init_hw_device', 'd3d11va=d3d:0', '-init_hw_device', 'qsv=qs@d3d', '-filter_hw_device', 'qs', '-f', 'lavfi',
        '-i', `${grab},hwmap=derive_device=qsv,format=qsv${sc}`, '-c:v', 'h264_qsv', '-preset', 'veryfast', '-look_ahead', '0', '-async_depth', '1', '-profile:v', 'high', ...out];
    }
    case 'h264_nvenc':
      return [...head, '-f', 'lavfi', '-i', sys, '-c:v', 'h264_nvenc', '-preset', 'p1', '-tune', 'ull', '-rc', 'cbr', '-zerolatency', '1', '-delay', '0', '-profile:v', 'high', ...out];
    case 'h264_amf':
      return [...head, '-f', 'lavfi', '-i', sys, '-c:v', 'h264_amf', '-usage', 'ultralowlatency', '-rc', 'cbr', '-profile:v', 'high', ...out];
    default:
      return [...head, '-f', 'lavfi', '-i', sys, '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-profile:v', 'high', ...out];
  }
}

/**
 * One running capture. Events: 'ready' ({w,h,codec,encoder}), 'frame' (Buffer, isKey), 'error' (Error), 'end'.
 * Tries the encoders in turn until one produces a picture; the winner is remembered for next time.
 */
export class Capture extends EventEmitter {
  constructor(settings) { super(); this.s = settings; this.proc = null; this.dead = false; this.encoder = null; this.frames = 0; this.bytes = 0; }

  async start() {
    const list = await probeEncoders();
    if (!list || !list.length) return this.#fail(new Error('ffmpeg is not installed on this PC, so the screen cannot be streamed. Install it (winget install Gyan.FFmpeg) and try again.'));
    const order = [working, ...list].filter((e, i, a) => e && list.includes(e) && a.indexOf(e) === i && !failed.has(e));
    for (const enc of order.length ? order : list) {
      if (this.dead) return;
      if (await this.#try(enc)) return;
    }
    this.#fail(new Error('Could not capture the screen. It may be locked, asleep or showing a secure prompt. Unlock it and try again.'));
  }

  #fail(e) { if (!this.dead) { this.emit('error', e); this.stop(); } }

  /** Resolves true once this encoder produced a first picture (it keeps running), false if it failed to. */
  #try(enc) {
    return new Promise((resolve) => {
      let got = false, stderr = '';
      const p = spawn(FFMPEG(), buildArgs(enc, this.s), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      this.proc = p;
      const timer = setTimeout(() => { if (!got) p.kill(); }, enc === 'libx264' ? 6000 : 4500);
      const split = new AuSplitter((unit, isKey) => {
        if (!got) {
          if (!isKey) return; // wait for the first key frame
          const sps = findNal(unit, NAL.SPS), info = sps && parseSps(sps);
          if (!info) return;
          got = true; working = enc; this.encoder = enc; clearTimeout(timer);
          this.emit('ready', { ...info, encoder: enc });
          resolve(true);
        }
        this.frames++; this.bytes += unit.length;
        this.emit('frame', unit, isKey);
      });
      p.stdout.on('data', (d) => split.push(d));
      p.stderr.on('data', (d) => { stderr = (stderr + d).slice(-600); });
      p.on('error', () => { clearTimeout(timer); resolve(false); });
      p.on('close', () => {
        clearTimeout(timer); split.close();
        if (this.proc === p) this.proc = null;
        if (!got) {
          if (!this.dead) { if (enc !== 'libx264') failed.add(enc); console.warn(`remote: ${enc} failed: ${stderr.trim().split('\n').pop() || 'no picture'}`); }
          resolve(false);
        } else if (!this.dead) this.emit('end');
      });
    });
  }

  stop() { this.dead = true; try { this.proc?.kill(); } catch { /* already gone */ } this.proc = null; }
}

/** Forget which encoders failed and which worked (tests; or after a driver update). */
export function resetEncoders() { failed.clear(); working = null; }
