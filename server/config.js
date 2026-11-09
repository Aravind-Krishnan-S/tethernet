import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.TETHER_DATA || path.join(ROOT, 'data');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const PS_DIR = path.join(ROOT, 'server', 'ps');

export const PORT = Number(process.env.TETHER_PORT || 7777);

// Loopback only by default: reach it from other devices through `tailscale serve`, which adds HTTPS
// (browsers only allow GPS on HTTPS). Set TETHER_BIND=127.0.0.1,tailscale to also listen on the
// Tailscale IP directly over plain HTTP.
export const BIND = (process.env.TETHER_BIND || '127.0.0.1').split(',').map((s) => s.trim()).filter(Boolean);
