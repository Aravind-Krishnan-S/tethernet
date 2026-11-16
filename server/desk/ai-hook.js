// Claude Code permission prompts on the desk panel (port of ApprovalStore.cs and ClaudeHook.cs).
// A PermissionRequest hook in ~/.claude/settings.json posts each prompt to the hub (loopback only); the panel shows
// Allow / Deny; the answer goes back as the hook's output. No answer means no output, and Claude Code asks in the terminal.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cfg, emit, home, isWin, run, str } from './ai-util.js';

/** Path (below /api/desk) the installed hook posts to. The lead's mount exempts it from the session check; it only answers the hub computer. */
export const HOOK_PATH = '/claude/hook-event';
const HOOK_URL_PATH = '/api/desk' + HOOK_PATH;
export const settingsPath = () => path.join(home(), '.claude', 'settings.json');

// ------------------------------------------------------------------ pending approvals
const pending = new Map(); // id -> { approval, resolve }
let panelSeen = 0, panelEver = false;

/** Called whenever the panel shows it is there (polls, the live stream). Approvals are only offered to a panel that is actually open. */
export function markPanelSeen() { panelSeen = Date.now(); panelEver = true; }
// Until the panel has been seen once (e.g. the stream is not wired to markPanelSeen) assume it is there; the timeout still ends the wait.
export const panelConnected = () => !panelEver || Date.now() - panelSeen < 15_000;

export const approvalItems = () => [...pending.values()].map((p) => p.approval).sort((a, b) => a.createdAt - b.createdAt);

export function decide(id, decision) {
  const p = pending.get(id);
  if (!['allow', 'deny', 'skip'].includes(decision) || !p) return false;
  p.resolve(decision);
  return true;
}

/** Shows the request on the panel and waits for allow/deny/skip; null = no answer (fall back to the terminal). */
function ask(a, aborted) {
  if (!panelConnected()) return Promise.resolve(null);
  return new Promise((resolve) => {
    let timer;
    const finish = (v) => {
      if (!pending.delete(a.id)) return;
      clearTimeout(timer); aborted.removeEventListener('abort', onAbort);
      emit('approval-done', { id: a.id });
      resolve(v);
    };
    const onAbort = () => finish(null); // the hook process went away: the user answered in the terminal
    pending.set(a.id, { approval: a, resolve: finish });
    timer = setTimeout(() => finish(null), Math.max(1000, a.expiresAt - Date.now()));
    aborted.addEventListener('abort', onAbort, { once: true });
    emit('approval', { id: a.id });
  });
}

const head = (text, n) => { const l = text.split('\n'); return l.slice(0, n).join('\n') + (l.length > n ? `\n… (${l.length - n} more lines)` : ''); };
const cut = (s) => (s.length > 3000 ? s.slice(0, 3000) + '…' : s);

export function toolTitle(tool) {
  return ({ Bash: 'Run a command', Edit: 'Edit a file', MultiEdit: 'Edit a file', Write: 'Write a file', NotebookEdit: 'Edit a notebook', WebFetch: 'Fetch a web page',
    WebSearch: 'Search the web', Read: 'Read a file', AskUserQuestion: 'Claude has a question' })[tool]
    ?? (tool.startsWith('mcp__') ? 'Use ' + tool.slice(5).replaceAll('__', ' › ') : 'Use ' + tool);
}

export function detailOf(tool, ti) {
  if (!ti || typeof ti !== 'object') return '';
  let s = null;
  if (tool === 'Bash') s = str(ti, 'command');
  else if (['Edit', 'MultiEdit', 'Read', 'NotebookEdit'].includes(tool)) s = str(ti, 'file_path') ?? str(ti, 'notebook_path');
  else if (tool === 'Write') s = str(ti, 'file_path') != null ? ti.file_path + '\n\n' + head(str(ti, 'content') ?? '', 12) : null;
  else if (tool === 'WebFetch') s = str(ti, 'url');
  else if (tool === 'WebSearch') s = str(ti, 'query');
  if (tool === 'Edit' && str(ti, 'new_string') != null) s = (s ?? '') + '\n\n' + head(ti.new_string, 12);
  return cut(s ?? JSON.stringify(ti, null, 2));
}

/** The questions and their choices as plain text. */
export function questionDetail(ti) {
  const parts = [];
  if (ti && Array.isArray(ti.questions)) for (const q of ti.questions) {
    let t = (str(q, 'header') ? q.header + ': ' : '') + (str(q, 'question') ?? '');
    if (q.multiSelect === true) t += '  (more than one can be picked)';
    if (Array.isArray(q.options)) for (const o of q.options) t += '\n  • ' + (str(o, 'label') ?? '') + (str(o, 'description') ? ' — ' + o.description : '');
    parts.push(t);
  }
  return cut(parts.join('\n\n') || 'Claude is asking something; answer it in the terminal on your PC.');
}

/** Seconds since the PC's user last touched the keyboard or mouse (Windows only; elsewhere 0 = "at the PC"). */
async function idleSeconds() {
  if (!isWin) return 0;
  const ps = `Add-Type -Namespace T -Name I -MemberDefinition '[StructLayout(LayoutKind.Sequential)] public struct L { public uint s; public uint t; } [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref L p);' -UsingNamespace System.Runtime.InteropServices; $l = New-Object T.I+L; $l.s = 8; [void][T.I]::GetLastInputInfo([ref]$l); ([Environment]::TickCount - [int]$l.t) / 1000`;
  try { const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 15000 }); const v = parseFloat(r.out); return Number.isFinite(v) ? v : 0; } catch { return 0; }
}

/** Handles one hook call; returns the JSON the hook prints, or null for "no decision". `sessions` is the current session list. */
export async function handleHook(input, sessions, aborted) {
  const c = { phoneApprovals: true, timeoutSec: 90, onlyWhenAway: false, ...(cfg().claude || {}) };
  if (c.phoneApprovals === false) return null;
  if (c.onlyWhenAway && (await idleSeconds()) < 60) return null;
  const tool = str(input, 'tool_name') ?? 'a tool';
  const ti = input && typeof input.tool_input === 'object' && input.tool_input ? input.tool_input : null;
  const cwd = str(input, 'cwd') ?? '', sessionId = str(input, 'session_id') ?? '';
  const sess = sessions.find((s) => s.id === 'claude:' + sessionId);
  const now = Date.now(), question = tool === 'AskUserQuestion';
  const a = {
    id: crypto.randomBytes(6).toString('hex'), source: 'Claude Code', session: sessionId, project: sess?.name ?? path.basename(cwd.replace(/[\\/]+$/, '')),
    tool: toolTitle(tool), detail: question ? questionDetail(ti) : detailOf(tool, ti), description: ti ? str(ti, 'description') : null,
    createdAt: now, expiresAt: now + Math.min(Math.max(Number(c.timeoutSec) || 90, 10), 3600) * 1000, kind: question ? 'question' : 'permission',
  };
  const d = await ask(a, aborted);
  if (d == null || d === 'skip') return null;
  return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: d === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: 'Denied from the Tethernet desk panel.' } } };
}

// ------------------------------------------------------------------ install / remove the hook in ~/.claude/settings.json
const hookPort = () => Number(process.env.TETHER_PORT) || 7777;
const hookCommand = () => `${isWin ? 'curl.exe' : 'curl'} -s --max-time 3600 -X POST http://127.0.0.1:${hookPort()}${HOOK_URL_PATH} -H "Content-Type: application/json" --data-binary "@-"`;
const isOurs = (h) => typeof h?.command === 'string' && h.command.includes(HOOK_URL_PATH);

function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

export function hookInstalled() {
  try { return !!readSettings()?.hooks?.PermissionRequest?.some((g) => g?.hooks?.some(isOurs)); } catch { return false; }
}

/** Adds (or, with install = false, removes) the Tethernet hook, keeping everything else and a backup. Returns an error message or null. */
export function configureHook(install) {
  try {
    const file = settingsPath();
    let root = readSettings();
    if (root && (typeof root !== 'object' || Array.isArray(root))) throw new Error('settings.json is not a JSON object');
    if (root) fs.writeFileSync(file + '.tethernet.bak', fs.readFileSync(file));
    root ??= {};
    const hooks = root.hooks && typeof root.hooks === 'object' ? root.hooks : {};
    const groups = Array.isArray(hooks.PermissionRequest) ? hooks.PermissionRequest : [];
    const kept = [];
    for (const g of groups) {
      if (Array.isArray(g?.hooks)) { g.hooks = g.hooks.filter((h) => !isOurs(h)); if (g.hooks.length === 0) continue; }
      kept.push(g);
    }
    if (install) kept.push({ matcher: '*', hooks: [{ type: 'command', command: hookCommand(), timeout: Math.min(Math.max(Number(cfg().claude?.timeoutSec) || 90, 10), 3600) + 15 }] });
    if (kept.length) hooks.PermissionRequest = kept; else delete hooks.PermissionRequest;
    if (Object.keys(hooks).length) root.hooks = hooks; else delete root.hooks;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(root, null, 2));
    fs.renameSync(tmp, file);
    return null;
  } catch (e) { return e.message || String(e); }
}
