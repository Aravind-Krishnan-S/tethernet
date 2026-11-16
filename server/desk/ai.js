// AI quotas, CodexBar, sessions (/work), GitHub and Claude Code approvals for the desk panel; see docs/DESK.md.
// Thin router over ai-quota.js, ai-work.js and ai-hook.js. Exports start()/stop() (background refresh) and a few helpers the
// core router can use: workPayload() for the live stream, markPanelSeen() when a panel is connected, refresh() for /refresh.
import { quotas, refreshLocal, tick as tickQuotas, start as startQuotas, stop as stopQuotas } from './ai-quota.js';
import { currentSessions, sessionSnapshot, githubSnapshot, tickGithub, startWork, stopWork, refreshSessions } from './ai-work.js';
import { approvalItems, decide, handleHook, markPanelSeen, hookInstalled, configureHook, settingsPath, HOOK_PATH } from './ai-hook.js';

export { markPanelSeen, HOOK_PATH };

let quotasTicked = false;
const fail = (status, message) => Object.assign(new Error(message), { status });

/** What the live stream's "work" event carries (same shape as GET /work). */
export const workPayload = () => ({ sessions: sessionSnapshot(), github: githubSnapshot() });
/** Refreshes quotas, sessions and GitHub now (the /refresh webhook calls this). */
export async function refresh() { await Promise.allSettled([tickQuotas(true), refreshSessions(), tickGithub(true)]); }

async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 1 << 20) throw fail(413, 'Too large'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'); } catch { return null; }
}

const isLoopback = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);

export const routes = [
  ['GET', /^\/quotas$/, async (req) => {
    markPanelSeen();
    if (!quotasTicked) { quotasTicked = true; await Promise.race([tickQuotas(), new Promise((r) => setTimeout(r, 8000))]); }
    refreshLocal();
    return quotas();
  }],

  ['GET', /^\/work$/, async () => {
    markPanelSeen();
    await currentSessions(0);
    if (githubSnapshot() === null) tickGithub().catch(() => {}); // first request kicks it off; the next poll has it
    return workPayload();
  }],

  ['GET', /^\/approvals$/, async () => { markPanelSeen(); return { items: approvalItems() }; }],
  ['POST', /^\/approvals\/([^/]+)$/, async (req, res, m, url) => {
    if (!decide(decodeURIComponent(m[1]), url.searchParams.get('decision') || '')) throw fail(404, 'No such prompt (already answered or expired).');
    return {};
  }],

  ['GET', /^\/claude\/hook$/, async () => ({ installed: hookInstalled(), path: settingsPath() })],
  // Editing ~/.claude/settings.json happens only on these explicit calls.
  ['POST', /^\/claude\/hook$/, async () => { const e = configureHook(true); if (e) throw fail(400, e); return {}; }],
  ['DELETE', /^\/claude\/hook$/, async () => { const e = configureHook(false); if (e) throw fail(400, e); return {}; }],

  // The Claude Code PermissionRequest hook posts here (from the hub computer only); answers when the panel decides or times out.
  ['POST', /^\/claude\/hook-event$/, async (req, res, m, url, ctx, body) => {
    if (!ctx?.local || !isLoopback(req)) throw fail(403, 'Only the computer running Tethernet can post Claude Code prompts.');
    const input = body ?? await readJson(req);
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ac.abort(); }); // the hook process went away (answered in the terminal)
    const out = input && typeof input === 'object' ? await handleHook(input, await currentSessions(), ac.signal) : null;
    if (res.destroyed) return;
    res.writeHead(200, { 'Content-Type': out ? 'application/json' : 'text/plain', 'Cache-Control': 'no-store' });
    res.end(out ? JSON.stringify(out) : '');
  }],
];

export function start() { startQuotas(); startWork(); }
export function stop() { stopQuotas(); stopWork(); }
