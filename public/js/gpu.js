// Shared GPU labels and colors for Live and History.
import { bytes, pct } from './lib.js';

const COLORS = ['--gpu-a', '--gpu-b'];
export const gpuColor = (i) => COLORS[i % COLORS.length];

/** "NVIDIA GeForce RTX 4050 Laptop GPU" -> "RTX 4050 Laptop GPU"; keeps the vendor in a separate line. */
export function gpuShortName(name) {
  return String(name).replace(/^(NVIDIA|AMD|Intel)\s+(GeForce\s+)?/i, '').trim() || name;
}

export function gpuKind(g) {
  return g.dedicated?.total > 1024 ** 3 ? 'Dedicated' : 'Integrated';
}

/** Busiest engines first, e.g. "3D 95% · Copy 5%". */
export function engineLine(g, max = 3) {
  const list = Object.entries(g.engines || {}).filter(([, v]) => v >= 0.5).sort((a, b) => b[1] - a[1]).slice(0, max);
  return list.length ? list.map(([k, v]) => `${k} ${pct(v)}`).join(' · ') : 'No engines busy';
}

/** The memory figure that matters: dedicated VRAM for a discrete card, shared system RAM for integrated. */
export function gpuMemory(g) {
  if (gpuKind(g) === 'Dedicated') return { label: 'Dedicated memory', used: g.dedicated.used, total: g.dedicated.total };
  return { label: 'Shared memory', used: g.shared.used + g.dedicated.used, total: g.shared.total + g.dedicated.total };
}

export function sensorLine(g) {
  const s = g.sensors;
  if (!s) return null;
  if (s.state === 'idle') return 'Sleeping to save battery — sensors resume when it wakes';
  if (s.state === 'unavailable') return null;
  const parts = [];
  if (s.temp != null) parts.push(`${s.temp} °C`);
  if (s.power != null) parts.push(`${s.power.toFixed(0)} W`);
  if (s.clock != null) parts.push(`${s.clock} MHz`);
  if (s.fan != null) parts.push(`fan ${s.fan}%`);
  return parts.length ? parts.join(' · ') : 'Reading sensors…';
}

export const memText = (m) => `${bytes(m.used)} of ${bytes(m.total, 0)}`;
