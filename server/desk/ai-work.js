// What the AI coding tools are doing right now, plus your GitHub queue (port of SessionMonitor and GitHubMonitor).
// Read-only and local: session status files and Codex rollout files are parsed for status, model, timing, token counts
// and the name of the last tool. Prompts, replies and tool arguments are never read into the result.
import fs from 'node:fs';
import path from 'node:path';
import { home, isWin, findTool, run, str, walk, isoMs } from './ai-util.js';

const lng = (o, k) => (o && typeof o[k] === 'number' && Number.isFinite(o[k]) ? o[k] : null);
const base = (p) => path.basename(String(p).replace(/[\\/]+$/, ''));
const session = (s) => ({ pid: null, model: null, effort: null, totalTokens: null, inputTokens: null, outputTokens: null, cachedInputTokens: null, reasoningTokens: null,
  lastInputTokens: null, contextWindow: null, turnStartedAt: null, outcome: null, lastTool: null, waitingFor: null, ...s });

let sessions = [], busy = false, timer = null, lastRead = 0;
const startChecks = new Map(); // `${pid}:${procStart}` -> boolean (same process?)
const codexCwd = new Map(), codexDetails = new Map();
let candidates = [], nextDiscovery = 0;

export const sessionSnapshot = () => sessions;

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** CodexBar runs `claude` in …/CodexBar/ClaudeProbe to read usage; hide only that exact directory. */
export const isCodexBarProbe = (cwd) => /\/CodexBar\/ClaudeProbe$/i.test(cwd.replace(/\\/g, '/').replace(/\/+$/, ''));

/** A killed session leaves its file; Windows may give its PID to another program. Claude Code writes the process start (FILETIME) into the file. */
async function sameStart(pid, procStart) {
  const key = `${pid}:${procStart}`;
  if (startChecks.has(key)) return startChecks.get(key);
  let ok = true;
  try {
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${Number(pid)}).StartTime.ToFileTimeUtc()`], { timeout: 8000 });
    const ft = Number(r.out.trim());
    if (Number.isFinite(ft) && ft > 0) ok = Math.abs(ft - Number(procStart)) < 10_000_000;
  } catch { ok = true; }
  startChecks.set(key, ok);
  return ok;
}

async function readClaude() {
  const dir = path.join(home(), '.claude', 'sessions');
  let files; try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      const pid = Number.isInteger(r.pid) ? r.pid : 0;
      if (!pid || !alive(pid)) continue;
      if (isWin && /^\d+$/.test(String(r.procStart ?? '')) && !(await sameStart(pid, r.procStart))) continue;
      const cwd = str(r, 'cwd') ?? '';
      if (isCodexBarProbe(cwd)) continue;
      out.push(session({
        id: 'claude:' + (str(r, 'sessionId') ?? pid), tool: 'claude', name: str(r, 'name') ?? base(cwd), project: base(cwd), status: str(r, 'status') ?? 'idle',
        waitingFor: str(r, 'waitingFor'), since: lng(r, 'statusUpdatedAt') ?? lng(r, 'updatedAt') ?? 0, startedAt: lng(r, 'startedAt') ?? 0, pid,
      }));
    } catch { /* being written: next pass */ }
  }
  return out;
}

function readCwd(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(64 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const first = buf.toString('utf8', 0, n).split('\n')[0];
    return str(JSON.parse(first)?.payload, 'cwd') ?? '';
  } finally { fs.closeSync(fd); }
}

/** Reads the metadata and counters once, then only the lines appended since. */
function readDetails(file, prev) {
  const fd = fs.openSync(file, 'r');
  let bytes;
  const start = prev ? prev.readOffset : 0;
  try {
    const size = fs.fstatSync(fd).size;
    bytes = Buffer.alloc(Math.max(0, size - start));
    fs.readSync(fd, bytes, 0, bytes.length, start);
  } finally { fs.closeSync(fd); }
  const complete = bytes.lastIndexOf(10) + 1; // a trailing partial line waits for the next pass
  const d = { model: null, effort: null, totalTokens: null, inputTokens: null, outputTokens: null, cachedInputTokens: null, reasoningTokens: null, lastInputTokens: null,
    contextWindow: null, lastActivityAt: null, turnStartedAt: null, lifecycle: null, lastTool: null, ...(prev || {}) };
  for (const l of bytes.toString('utf8', 0, complete).split('\n')) {
    if (!l.includes('"event_msg"') && !l.includes('"turn_context"') && !l.includes('"custom_tool_call"') && !l.includes('"function_call"')) continue;
    try {
      const root = JSON.parse(l), p = root.payload; if (!p) continue;
      const ts = isoMs(root.timestamp), et = p.type;
      if (root.type === 'event_msg') {
        if (et !== 'token_count') d.lastActivityAt = ts;
        if (et === 'token_count' && p.info && typeof p.info === 'object') {
          const t = p.info.total_token_usage, u = p.info.last_token_usage;
          d.totalTokens = lng(t, 'total_tokens') ?? d.totalTokens; d.inputTokens = lng(t, 'input_tokens') ?? d.inputTokens;
          d.outputTokens = lng(t, 'output_tokens') ?? d.outputTokens; d.cachedInputTokens = lng(t, 'cached_input_tokens') ?? d.cachedInputTokens;
          d.reasoningTokens = lng(t, 'reasoning_output_tokens') ?? d.reasoningTokens; d.lastInputTokens = lng(u, 'input_tokens') ?? d.lastInputTokens;
          d.contextWindow = lng(p.info, 'model_context_window') ?? d.contextWindow;
        }
        if (et === 'task_started' || et === 'task_complete' || et === 'turn_aborted') { d.lifecycle = et; if (et === 'task_started') d.turnStartedAt = ts; }
      } else if (root.type === 'turn_context') { d.model = str(p, 'model') ?? d.model; d.effort = str(p, 'effort') ?? d.effort; }
      else if (root.type === 'response_item' && (et === 'function_call' || et === 'custom_tool_call')) d.lastTool = str(p, 'name') ?? d.lastTool; // the name only, never the arguments
    } catch { /* partial or odd line */ }
  }
  d.readOffset = start + complete;
  return d;
}

function readCodex() {
  const root = path.join(home(), '.codex', 'sessions');
  if (!fs.existsSync(root)) return [];
  const cutoff = Date.now() - 3 * 3600_000;
  // a resumed session appends to its original directory, even months later, so find files by modification time
  if (Date.now() >= nextDiscovery) { candidates = walk(root, /^rollout-.*\.jsonl$/).filter((f) => f.stat.mtimeMs > cutoff).map((f) => f.path); nextDiscovery = Date.now() + 30_000; }
  const files = [];
  for (const p of candidates) { try { const st = fs.statSync(p); if (st.mtimeMs > cutoff) files.push({ path: p, name: path.basename(p), st }); } catch { /* gone */ } }
  const active = new Set(files.map((f) => f.path));
  for (const k of [...codexDetails.keys()]) if (!active.has(k)) { codexDetails.delete(k); codexCwd.delete(k); }
  const out = [];
  for (const f of files) {
    try {
      if (!codexCwd.has(f.path)) codexCwd.set(f.path, readCwd(f.path));
      const cwd = codexCwd.get(f.path), cached = codexDetails.get(f.path);
      let d;
      if (cached && cached.mtimeMs === f.st.mtimeMs && cached.size === f.st.size) d = cached.d;
      else d = readDetails(f.path, cached && f.st.size > cached.size ? cached.d : null);
      codexDetails.set(f.path, { mtimeMs: f.st.mtimeMs, size: f.st.size, d });
      const busy = d.lifecycle === 'task_started' && Date.now() - f.st.mtimeMs < 180_000;
      const project = base(cwd), id = f.name.length > 8 ? f.name.slice(-14, -6) : f.name;
      out.push(session({
        id: 'codex:' + f.name, tool: 'codex', name: `${project.toLowerCase()}-${id.slice(0, 4)}`, project, status: busy ? 'busy' : 'idle', since: d.lastActivityAt ?? Math.round(f.st.mtimeMs),
        startedAt: Math.round(f.st.birthtimeMs || f.st.ctimeMs), model: d.model, effort: d.effort, totalTokens: d.totalTokens, inputTokens: d.inputTokens, outputTokens: d.outputTokens,
        cachedInputTokens: d.cachedInputTokens, reasoningTokens: d.reasoningTokens, lastInputTokens: d.lastInputTokens, contextWindow: d.contextWindow, turnStartedAt: d.turnStartedAt,
        outcome: d.lifecycle === 'task_complete' ? 'completed' : d.lifecycle === 'turn_aborted' ? 'aborted' : null, lastTool: d.lastTool,
      }));
    } catch { /* skip this file this pass */ }
  }
  return out;
}

export async function refreshSessions() {
  if (busy) return sessions; busy = true;
  try {
    const list = [];
    try { list.push(...await readClaude()); } catch { /* none */ }
    try { list.push(...readCodex()); } catch { /* none */ }
    sessions = list; lastRead = Date.now();
  } finally { busy = false; }
  return sessions;
}
/** Sessions no older than `maxAgeMs`, reading fresh when the background loop isn't keeping them current. */
export async function currentSessions(maxAgeMs = 3000) { if (Date.now() - lastRead > maxAgeMs) await refreshSessions(); return sessions; }

// ------------------------------------------------------------------ GitHub (through the gh CLI, as the signed-in user)
const QUERY = `query {
  viewer {
    login
    pullRequests(states: OPEN, first: 8, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes { number title isDraft reviewDecision updatedAt repository { nameWithOwner } commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }
    }
  }
  search(query: "is:pr is:open archived:false review-requested:@me", type: ISSUE, first: 8) {
    nodes { ... on PullRequest { number title isDraft updatedAt author { login } repository { nameWithOwner } } }
  }
}`;
let gh = null, nextGh = 0, ghTimer = null;
export const githubSnapshot = () => gh;

const pr = (n, author, ci, review) => ({ repo: n.repository?.nameWithOwner ?? '', number: n.number, title: n.title ?? '', author, draft: n.isDraft === true, review, ci, updated: isoMs(n.updatedAt) ?? 0 });

async function ghRun(tool, args) {
  const r = await run(tool, args, { timeout: 30000 });
  if (r.code !== 0) throw new Error('gh: ' + (r.err.trim().split('\n')[0] || 'failed'));
  return r.out;
}

export async function refreshGithub() {
  const tool = findTool('gh');
  if (!tool) { gh = null; return; } // no gh: the widget simply has nothing
  try {
    const data = JSON.parse(await ghRun(tool, ['api', 'graphql', '-f', 'query=' + QUERY])).data;
    const mine = (data.viewer.pullRequests.nodes || []).map((n) => pr(n, null, n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null, n.reviewDecision ?? null));
    const reviews = (data.search.nodes || []).filter((n) => n && typeof n.number === 'number').map((n) => pr(n, n.author?.login ?? null, null, null));
    let notifications = 0;
    try { notifications = JSON.parse(await ghRun(tool, ['api', 'notifications?per_page=50'])).length; } catch { /* optional */ }
    gh = { user: data.viewer.login ?? null, notifications, reviewRequests: reviews, myPrs: mine, updatedAt: Date.now(), error: null };
  } catch (e) {
    gh = { ...(gh || { user: null, notifications: 0, reviewRequests: [], myPrs: [], updatedAt: null }), error: String(e.message || e) };
  }
}

export async function tickGithub(force = false) {
  if (!force && Date.now() < nextGh) return;
  nextGh = Date.now() + 180_000;
  await refreshGithub();
}

export function startWork() {
  if (timer) return;
  const loop = () => refreshSessions().catch(() => {});
  loop(); timer = setInterval(loop, 2000); timer.unref();
  setTimeout(() => tickGithub().catch(() => {}), 3000).unref();
  ghTimer = setInterval(() => tickGithub().catch(() => {}), 30_000); ghTimer.unref();
}
export function stopWork() { clearInterval(timer); clearInterval(ghTimer); timer = ghTimer = null; }
