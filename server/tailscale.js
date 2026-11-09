import { execFile } from 'node:child_process';

const TAILSCALE = process.env.TAILSCALE_BIN || 'tailscale';
const TSNET_STATUS = process.env.TETHER_TSNET_STATUS || null; // e.g. http://127.0.0.1:7778/status
let cache = null;
let cachedAt = 0;

function run(args) {
  return new Promise((resolve, reject) => {
    execFile(TAILSCALE, args, { windowsHide: true, timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) =>
      err ? reject(err) : resolve(stdout));
  });
}

function toDevice(n, self, ownerId) {
  const dns = (n.DNSName || '').replace(/\.$/, '');
  // iOS reports HostName "localhost"; fall back to the MagicDNS label there.
  const name = n.HostName && n.HostName !== 'localhost' ? n.HostName : dns.split('.')[0] || n.HostName;
  const neverSeen = !n.LastSeen || n.LastSeen.startsWith('0001-');
  return {
    id: n.ID,
    name,
    hostName: n.HostName,
    dnsName: dns,
    os: n.OS,
    ips: n.TailscaleIPs || [],
    online: self ? true : !!n.Online,
    lastSeen: self || neverSeen ? null : n.LastSeen,
    self,
    relay: n.Relay || null,
    curAddr: n.CurAddr || null,
    addrs: n.Addrs || [],
    rxBytes: n.RxBytes || 0,
    txBytes: n.TxBytes || 0,
    exitNode: !!n.ExitNode,
    keyExpiry: n.KeyExpiry || null,
    mine: self || (ownerId != null && n.UserID === ownerId),
  };
}

let inflight = null;
// Concurrent callers share one `tailscale status` run instead of each starting their own.
export function status({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cachedAt < 5000) return Promise.resolve(cache);
  return (inflight ||= loadStatus().finally(() => { inflight = null; }));
}

async function loadStatus() {
  try {
    // With Tailscale built into the Tethernet app (apps/net), its sidecar serves the same JSON as the CLI.
    const s = TSNET_STATUS
      ? await (await fetch(TSNET_STATUS, { signal: AbortSignal.timeout(10_000) })).json()
      : JSON.parse(await run(['status', '--json']));
    cache = {
      ok: s.BackendState === 'Running',
      state: s.BackendState,
      tailnet: s.CurrentTailnet?.Name || null,
      magicDnsSuffix: s.CurrentTailnet?.MagicDNSSuffix || s.MagicDNSSuffix || null,
      devices: [toDevice(s.Self, true), ...Object.values(s.Peer || {}).map((p) => toDevice(p, false, s.Self?.UserID))],
    };
  } catch (e) {
    cache = { ok: false, state: 'Unavailable', error: 'Tailscale CLI is not reachable. Is Tailscale installed and running?', devices: [] };
  }
  cachedAt = Date.now();
  return cache;
}

export async function deviceForIp(ip) {
  if (!ip) return null;
  const { devices } = await status();
  return devices.find((d) => d.ips.includes(ip)) || null;
}

export async function selfDevice() {
  const { devices } = await status();
  return devices.find((d) => d.self) || null;
}

export function isTailnetIp(ip) {
  if (!ip) return false;
  if (ip.startsWith('fd7a:115c:a1e0:')) return true;
  const m = /^100\.(\d+)\./.exec(ip);
  return !!m && Number(m[1]) >= 64 && Number(m[1]) <= 127; // 100.64.0.0/10
}
