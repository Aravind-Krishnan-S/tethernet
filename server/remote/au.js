// H.264 Annex-B helpers: split ffmpeg's byte stream into access units (one per frame) without waiting for the next
// frame, and read the picture size / codec string out of the sequence parameter set.

/** NAL unit types we care about. */
export const NAL = { SLICE: 1, IDR: 5, SEI: 6, SPS: 7, PPS: 8, AUD: 9 };

/** Every start code (00 00 01) in buf as [index of the 00 00 01, nal type]. */
function startCodes(buf) {
  const out = [];
  for (let i = 0; i + 3 < buf.length; i++) {
    if (buf[i + 2] > 1) { i += 2; continue; } // quick skip: a start code needs ...00 00 01
    if (buf[i] === 0 && buf[i + 1] === 0 && buf[i + 2] === 1) { out.push([i, buf[i + 3] & 0x1f]); i += 2; }
  }
  return out;
}

/**
 * Splits a stream into access units. A unit starts at an access-unit delimiter (ffmpeg is told to insert them). The last
 * unit is normally only known to be complete when the next delimiter arrives, which would cost a whole frame of delay,
 * so a unit that has its picture data and then goes quiet for `settleMs` is released early (ffmpeg writes a frame in one go).
 * onUnit(buffer, isKey) is called for each unit.
 */
export class AuSplitter {
  constructor(onUnit, { settleMs = 3 } = {}) {
    this.onUnit = onUnit;
    this.settleMs = settleMs;
    this.buf = Buffer.alloc(0);
    this.timer = null;
  }

  push(chunk) {
    clearTimeout(this.timer);
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    // Emit every unit that is followed by another delimiter.
    for (;;) {
      const auds = startCodes(this.buf).filter(([, t]) => t === NAL.AUD).map(([i]) => i);
      if (auds.length === 0) { if (this.buf.length > 1 << 22) this.buf = Buffer.alloc(0); break; } // junk guard
      if (auds[0] > 0) { this.buf = this.buf.subarray(auds[0]); continue; } // drop anything before the first delimiter
      if (auds.length < 2) break;
      this.#emit(this.buf.subarray(0, auds[1]));
      this.buf = this.buf.subarray(auds[1]);
    }
    if (this.buf.length) this.timer = setTimeout(() => this.#settle(), this.settleMs);
  }

  #settle() {
    if (!startCodes(this.buf).some(([, t]) => t === NAL.SLICE || t === NAL.IDR)) return; // no picture yet: keep waiting
    this.#emit(this.buf);
    this.buf = Buffer.alloc(0);
  }

  #emit(unit) {
    const isKey = startCodes(unit).some(([, t]) => t === NAL.IDR);
    this.onUnit(Buffer.from(unit), isKey);
  }

  close() { clearTimeout(this.timer); this.buf = Buffer.alloc(0); }
}

/** Raw bytes of the first NAL of a type in an access unit (header byte included, start code not), or null. */
export function findNal(unit, type) {
  const sc = startCodes(unit);
  for (let k = 0; k < sc.length; k++) {
    if (sc[k][1] !== type) continue;
    const start = sc[k][0] + 3;
    let end = k + 1 < sc.length ? sc[k + 1][0] : unit.length;
    while (end > start && unit[end - 1] === 0) end--; // trailing zero of a 4-byte start code
    return unit.subarray(start, end);
  }
  return null;
}

class Bits {
  constructor(b) { this.b = b; this.p = 0; }
  bit() { const v = (this.b[this.p >> 3] >> (7 - (this.p & 7))) & 1; this.p++; return v; }
  bits(n) { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + this.bit(); return v; }
  ue() { let z = 0; while (this.bit() === 0 && z < 32) z++; return z ? 2 ** z - 1 + this.bits(z) : 0; }
  se() { const k = this.ue(); return k & 1 ? (k + 1) / 2 : -k / 2; }
}

const unescape = (nal) => {
  const out = []; let zeros = 0;
  for (const byte of nal) { if (zeros >= 2 && byte === 3) { zeros = 0; continue; } out.push(byte); zeros = byte === 0 ? zeros + 1 : 0; }
  return Buffer.from(out);
};

/** { w, h, codec } from an SPS NAL (header byte included), or null when it uses something unusual. */
export function parseSps(nal) {
  try {
    const r = new Bits(unescape(nal.subarray(1)));
    const profile = r.bits(8), constraints = r.bits(8), level = r.bits(8);
    r.ue(); // sps id
    let chroma = 1;
    if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
      chroma = r.ue(); if (chroma === 3) r.bit();
      r.ue(); r.ue(); r.bit();
      if (r.bit()) { // scaling lists
        for (let i = 0; i < (chroma !== 3 ? 8 : 12); i++) {
          if (!r.bit()) continue;
          let last = 8, next = 8;
          for (let j = 0; j < (i < 6 ? 16 : 64); j++) { if (next !== 0) next = (last + r.se() + 256) % 256; last = next === 0 ? last : next; }
        }
      }
    }
    r.ue(); // log2_max_frame_num
    const poc = r.ue();
    if (poc === 0) r.ue();
    else if (poc === 1) { r.bit(); r.se(); r.se(); const n = r.ue(); for (let i = 0; i < n; i++) r.se(); }
    r.ue(); r.bit();
    const wMbs = r.ue() + 1, hMap = r.ue() + 1, frameMbsOnly = r.bit();
    if (!frameMbsOnly) r.bit();
    r.bit();
    let cl = 0, cr = 0, ct = 0, cb = 0;
    if (r.bit()) { cl = r.ue(); cr = r.ue(); ct = r.ue(); cb = r.ue(); }
    const cux = chroma === 0 || chroma === 3 ? 1 : 2, cuy = (chroma === 1 ? 2 : 1) * (2 - frameMbsOnly);
    const w = wMbs * 16 - (cl + cr) * cux, h = (2 - frameMbsOnly) * hMap * 16 - (ct + cb) * cuy;
    if (!(w > 0 && h > 0)) return null;
    const hex = (n) => n.toString(16).padStart(2, '0');
    return { w, h, codec: `avc1.${hex(profile)}${hex(constraints)}${hex(level)}` };
  } catch { return null; }
}
