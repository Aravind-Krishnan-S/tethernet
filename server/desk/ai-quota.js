// AI quotas for the desk panel (port of PhoneBox's QuotaMonitor, QuotaMonitor.Antigravity and CodexBar):
// Claude (OAuth usage endpoint), Codex (local rollout files), Antigravity (local server or `agy`), CodexBar CLI.
// Tokens are only read here and used for the one usage request; they never reach the panel or the logs.
import fs from 'node:fs';
import path from 'node:path';
import { cfg, home, isWin, findTool, run, tailText, walk, str, num, obj, isoMs, sevOf, saved, save } from './ai-util.js';

const limit = (label, percent, resetsAt = null, windowSec = null, severity = sevOf(percent), extra = {}) =>
  ({ label, percent, resetsAt, windowSec, severity, resetDescription: null, deltaPercent: null, expectedPercent: null, paceOnTrack: null, ...extra });
const provider = (id, name, plan, limits, extra, updatedAt, error, codex = null, source = 'local') =>
  ({ id, name, plan, limits, extra, updatedAt, error, codex, source });

let claude = null, codex = null, antigravity = null, external = [], overview = null;
let nextClaude = 0, nextCodexBar = 0, nextAntigravity = 0, nextOverview = 0, claudeFailures = 0, claudeRetryAfterMs = null;
let timer = null, busy = false, cacheLoaded = false;
const OVERVIEW_STALE_MS = 3_600_000;
const CLAUDE_CACHE_MAX_MS = 7 * 24 * 3600 * 1000;

// ------------------------------------------------------------------ snapshot
const CORE = ['claude', 'codex', 'antigravity'];

/** A window whose reset time has passed started over: the last reading no longer applies. */
function rolled(p, now) {
  if (!p.limits.some((l) => l.resetsAt != null && l.resetsAt <= now)) return p;
  const limits = p.limits.map((l) => (l.resetsAt != null && l.resetsAt <= now
    ? { ...l, percent: 0, resetsAt: null, severity: 'normal', resetDescription: null, deltaPercent: null, expectedPercent: null, paceOnTrack: null } : l));
  const reached = 'Limit reached';
  let extra = p.extra;
  if (extra && extra.startsWith(reached) && !limits.some((l) => l.percent >= 100)) extra = extra.length > reached.length + 3 ? extra.slice(reached.length + 3) : null;
  return { ...p, limits, extra };
}

/** Chooses between a local direct reading and CodexBar output for a provider. */
function select(local, ext, now) {
  if (ext && !ext.error && ext.limits.length > 0 && ext.updatedAt != null && now - ext.updatedAt <= 600_000) return { ...ext, codex: local?.codex ?? null };
  if (local && !local.error && local.limits.length > 0) return local;
  if (ext) return { ...ext, error: ext.error || 'CodexBar data is stale', codex: local?.codex ?? null };
  return local;
}

export function snapshot() {
  const now = Date.now();
  const core = CORE.map((id) => select(id === 'claude' ? claude : id === 'codex' ? codex : antigravity, external.find((p) => p.id === id), now)).filter(Boolean);
  const extra = external.filter((p) => !CORE.includes(p.id)).map((p) => select(null, p, now)).filter(Boolean);
  return core.concat(extra).map((p) => rolled(p, now));
}

/** True when an enabled page shows a quota/CodexBar widget with the cost overview switched on. */
function overviewEnabled() {
  const walkW = (ws) => (Array.isArray(ws) ? ws : []).some((w) => w && ((['codexbar', 'quotas'].includes(w.type) && w.options?.showOverview === true) || walkW(w.options?.children) || walkW(w.children)));
  return (cfg().pages || []).some((p) => p && p.enabled !== false && walkW(p.widgets));
}
export function getOverview() {
  const o = overviewEnabled() ? overview : null;
  return o && Date.now() - o.updatedAt <= OVERVIEW_STALE_MS ? o : null;
}
export const quotas = () => ({ providers: snapshot(), overview: getOverview() });

// ------------------------------------------------------------------ Claude
function planLabel(sub, tier) {
  const s = { team: 'Team', max: 'Max', pro: 'Pro', enterprise: 'Enterprise' }[sub] ?? sub ?? '';
  const m = tier ? /max_(\d+x)/.exec(tier) : null;
  return m ? `${s} · Max ${m[1]}`.replace(/^[ ·]+|[ ·]+$/g, '') : (s === '' ? 'Claude' : s);
}

export function parseClaudeLimits(root) {
  const list = [];
  if (Array.isArray(root?.limits)) for (const l of root.limits) {
    const kind = str(l, 'kind');
    const model = str(obj(obj(l, 'scope'), 'model'), 'display_name');
    const [label, win] = kind === 'session' ? ['5-hour session', 5 * 3600] : kind === 'weekly_all' ? ['Weekly', 7 * 86400]
      : kind === 'weekly_scoped' ? [`Weekly · ${model ?? 'model'}`, 7 * 86400] : [kind ?? 'Limit', 0];
    list.push(limit(label, num(l, 'percent') ?? 0, isoMs(str(l, 'resets_at')), win || null, str(l, 'severity') ?? 'normal'));
  }
  if (list.length === 0) for (const [key, label, win] of [['five_hour', '5-hour session', 18000], ['seven_day', 'Weekly', 604800]]) {
    const o = obj(root, key);
    if (o) list.push(limit(label, num(o, 'utilization') ?? 0, isoMs(str(o, 'resets_at')), win, 'normal'));
  }
  return list;
}
const claudeExtra = (root) => { const x = obj(root, 'extra_usage'); return x && x.is_enabled === true ? `Extra usage on · ${Math.round(num(x, 'utilization') ?? 0)}%` : null; };

/** 3 minutes after a success; after a failure 1, 2, 4 … minutes (at most 15), and never sooner than a Retry-After (at most an hour). */
export function claudeDelayMs(ok, failures, retryAfterMs) {
  if (ok) return 180_000;
  const backoff = Math.min(15, 2 ** (Math.min(Math.max(failures, 1), 10) - 1)) * 60_000;
  if (retryAfterMs == null) return backoff;
  const wait = Math.min(Math.max(retryAfterMs, 0), 3_600_000) + 5000;
  return Math.max(wait, backoff);
}
function retryAfter(h) {
  if (!h) return null;
  if (/^\d+$/.test(h.trim())) return Number(h) * 1000;
  const t = Date.parse(h);
  return Number.isFinite(t) ? Math.max(0, t - Date.now()) : null;
}
const keepClaude = (plan, error) => (claude && claude.limits.length > 0 ? { ...claude, plan, error } : provider('claude', 'Claude', plan, [], null, null, error));

function loadClaudeCache() {
  if (cacheLoaded) return; cacheLoaded = true;
  const c = saved('desk.claudeQuota');
  if (c && c.id === 'claude' && Array.isArray(c.limits) && c.limits.length && c.updatedAt && Date.now() - c.updatedAt <= CLAUDE_CACHE_MAX_MS) claude ??= { ...c, error: null };
}

let lastAskedClaude = 0;
/**
 * Claude Code refreshes its own sign-in token whenever it runs, but on a PC where it is only used through an app the
 * credentials file can sit expired for days. Running `claude auth status` makes Claude Code refresh it itself (this hub
 * never handles the refresh token). At most once every ten minutes. True when the file was updated.
 */
async function askClaudeToRefresh(file) {
  if (Date.now() - lastAskedClaude < 600_000) return false;
  lastAskedClaude = Date.now();
  const exe = findTool('claude') || [path.join(home(), '.local', 'bin', isWin ? 'claude.exe' : 'claude')].find((p) => fs.existsSync(p));
  if (!exe) return false;
  const before = (() => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } })();
  try { await run(exe, ['auth', 'status'], { timeout: 45_000 }); } catch { return false; }
  try { return fs.statSync(file).mtimeMs > before; } catch { return false; }
}

async function refreshClaude(retried = false) {
  const file = path.join(home(), '.claude', '.credentials.json');
  let json = null;
  try { json = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') return false; }
  if (!json) { claude = null; return true; }
  let plan = 'Claude';
  try {
    const o = JSON.parse(json).claudeAiOauth || {};
    plan = planLabel(o.subscriptionType, o.rateLimitTier);
    const token = o.accessToken;
    if (!token) { claude = keepClaude(plan, 'Not signed in to Claude Code'); return false; }
    if (typeof o.expiresAt === 'number' && o.expiresAt > 0 && o.expiresAt < Date.now()) {
      if (!retried && await askClaudeToRefresh(file)) return refreshClaude(true);
      claude = keepClaude(plan, 'Claude sign-in expired; open Claude Code once (or run "claude auth login") and it will update here');
      return false;
    }
    // Only this one usage endpoint, and the token is never refreshed here (Claude Code refreshes its own).
    const res = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'Tethernet' }, signal: AbortSignal.timeout(15000),
    });
    if (res.status === 429 || res.status === 503) {
      claudeRetryAfterMs = retryAfter(res.headers.get('retry-after')) ?? 5 * 60_000;
      const at = new Date(Date.now() + claudeDelayMs(false, claudeFailures + 1, claudeRetryAfterMs));
      claude = keepClaude(plan, `Anthropic is limiting quota checks; trying again at ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`);
      return false;
    }
    if (!res.ok) { claude = keepClaude(plan, `Could not fetch quota (HTTP ${res.status})`); return false; }
    const root = await res.json();
    claude = provider('claude', 'Claude', plan, parseClaudeLimits(root), claudeExtra(root), Date.now(), null);
    save('desk.claudeQuota', claude); // percentages and reset times only
    return true;
  } catch (e) {
    claude = keepClaude(plan, 'Could not fetch quota: ' + (e.message || e));
    return false;
  }
}

// ------------------------------------------------------------------ Codex
function readCodex() {
  const root = path.join(home(), '.codex', 'sessions');
  if (!fs.existsSync(root)) return null;
  const files = walk(root, /^rollout-.*\.jsonl$/).sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs).slice(0, 5);
  for (const f of files) {
    const lines = tailText(f.path).split('\n');
    let line = null;
    for (let i = lines.length - 1; i >= 1; i--) if (lines[i].includes('"rate_limits"') && lines[i].includes('"primary"')) { line = lines[i]; break; }
    if (!line) continue;
    let rl; try { rl = JSON.parse(line)?.payload?.rate_limits; } catch { continue; }
    if (!rl || typeof rl !== 'object') continue;
    const limits = [];
    for (const key of ['primary', 'secondary']) {
      const w = obj(rl, key); if (!w) continue;
      const mins = num(w, 'window_minutes') ?? 0;
      const label = mins === 300 ? '5-hour' : mins === 10080 ? 'Weekly' : mins >= 1440 ? `${Math.floor(mins / 1440)}-day` : mins > 0 ? `${Math.floor(mins / 60)}-hour` : key;
      const resets = Number.isInteger(w.resets_at) ? w.resets_at * 1000 : num(w, 'resets_in_seconds') != null ? f.stat.mtimeMs + w.resets_in_seconds * 1000 : null;
      limits.push(limit(label, num(w, 'used_percent') ?? 0, resets, mins > 0 ? mins * 60 : null));
    }
    let extra = null;
    const cr = obj(rl, 'credits');
    if (cr) {
      if (cr.unlimited === true) extra = 'Credits: unlimited';
      else if (cr.has_credits === true && Number.isFinite(parseFloat(cr.balance))) extra = 'Credits: ' + Math.round(parseFloat(cr.balance)).toLocaleString('en-US');
      else if (cr.has_credits === false) extra = 'Credits not enabled';
    }
    const reached = limits.some((l) => l.percent >= 100) || typeof rl.rate_limit_reached_type === 'string' || rl.spend_control_reached === true;
    if (reached) extra = extra ? 'Limit reached · ' + extra : 'Limit reached';
    const pt = str(rl, 'plan_type');
    return provider('codex', 'Codex', pt ? pt[0].toUpperCase() + pt.slice(1) : 'Codex', limits, extra, Math.round(f.stat.mtimeMs), null, readCodexUsage(f.path, f.stat));
  }
  return provider('codex', 'Codex', 'Codex', [], null, null, 'No quota data in recent sessions');
}

function readCodexUsage(file, stat) {
  const lines = tailText(file).split('\n');
  let model = null, effort = null, info = null, updatedAt = Math.round(stat.mtimeMs);
  for (let i = lines.length - 1; i >= 1 && (!info || !model); i--) {
    const line = lines[i];
    if (!line.includes('"token_count"') && !line.includes('"turn_context"')) continue;
    try {
      const root = JSON.parse(line), p = root.payload; if (!p) continue;
      if (!info && p.type === 'token_count' && obj(p, 'info')) { info = p.info; const t = Date.parse(root.timestamp); if (Number.isFinite(t)) updatedAt = t; }
      if (!model && root.type === 'turn_context') { model = str(p, 'model'); effort = str(p, 'effort'); }
    } catch { /* partial line */ }
  }
  if (!info && !model) return null;
  const total = obj(info, 'total_token_usage'), last = obj(info, 'last_token_usage'), n = (o, k) => (o && Number.isFinite(o[k]) ? o[k] : null);
  return { model, effort, totalInput: n(total, 'input_tokens'), totalCached: n(total, 'cached_input_tokens'), totalOutput: n(total, 'output_tokens'),
    totalReasoning: n(total, 'reasoning_output_tokens'), totalTokens: n(total, 'total_tokens'), lastInput: n(last, 'input_tokens'), lastOutput: n(last, 'output_tokens'),
    contextWindow: n(info, 'model_context_window'), updatedAt };
}

// ------------------------------------------------------------------ Antigravity
const AGY_NAMES = ['agy', 'language_server', 'language-server', 'Antigravity', 'Antigravity IDE', 'language_server_macos', 'language_server_macos_arm',
  'language_server_linux', 'language_server_windows_x64', 'language_server_linux_x64', 'language_server_linux_arm'];
const FLAG = /(?:^|\s)--(?<name>[a-zA-Z_-]+)(?:=|\s+)(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>(?!--)[^\s"']+))(?=\s|$)/g;

export function parseEndpoint(cmd) {
  if (!cmd || !cmd.trim()) return null;
  const all = [...cmd.matchAll(FLAG)];
  const flag = (...names) => {
    for (const n of names) {
      const m = all.filter((x) => x.groups.name.toLowerCase() === n.toLowerCase()).pop();
      if (m) return m.groups.double ?? m.groups.single ?? m.groups.bare;
    }
    return null;
  };
  const hub = flag('hub-port', 'hub_port', 'port');
  const csrf = hub == null ? flag('extension_server_csrf_token', 'csrf_token', 'csrfToken') : flag('csrf_token', 'csrfToken');
  const port = Number(hub ?? flag('extension_server_port'));
  return Number.isInteger(port) && port > 0 && port <= 65535 && csrf && csrf.trim() ? { port, csrf } : null;
}

/** Command lines of the processes that could be an Antigravity server. Windows prefilters with tasklist, which is cheap. */
async function processCommands() {
  const want = new Set(AGY_NAMES.map((n) => n.toLowerCase()));
  try {
    if (isWin) {
      const tl = (await run('tasklist', ['/FO', 'CSV', '/NH'], { timeout: 8000 })).out;
      const names = [...new Set(tl.split(/\r?\n/).map((l) => /^"([^"]+)"/.exec(l)?.[1]).filter(Boolean).filter((n) => want.has(n.replace(/\.exe$/i, '').toLowerCase())))];
      if (!names.length) return [];
      const filter = names.map((n) => `Name='${n.replace(/'/g, "''")}'`).join(' or ');
      const ps = `Get-CimInstance Win32_Process -Filter "${filter}" | ForEach-Object { [pscustomobject]@{ n = $_.Name; c = $_.CommandLine } } | ConvertTo-Json -Compress`;
      const out = (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 12000 })).out.trim();
      if (!out) return [];
      const j = JSON.parse(out);
      return (Array.isArray(j) ? j : [j]).map((x) => ({ name: String(x.n).replace(/\.exe$/i, ''), cmd: String(x.c || '') }));
    }
    const out = (await run('ps', ['-ww', '-eo', 'args='], { timeout: 6000 })).out;
    return out.split('\n').map((l) => l.trim()).filter(Boolean)
      .map((cmd) => ({ name: path.basename(cmd.split(/\s+/)[0] || ''), cmd })).filter((p) => want.has(p.name.toLowerCase()));
  } catch { return []; }
}

export async function findAntigravityEndpoints() {
  const eps = [];
  for (const p of await processCommands()) {
    if (p.name.toLowerCase() !== 'agy' && !p.cmd.toLowerCase().includes('antigravity')) continue;
    const ep = parseEndpoint(p.cmd);
    if (ep && !eps.some((e) => e.port === ep.port && e.csrf === ep.csrf)) eps.push(ep);
  }
  return eps.slice(0, 8);
}

export function parseAntigravityLimits(root) {
  const list = [];
  let resp = obj(root, 'response') || root;
  if (root && root.command !== undefined) {
    if (root.status !== 'SUCCESS' || str(root.command, 'name') !== 'usage') return list;
    resp = obj(root.command, 'data');
  }
  const groups = resp?.groups;
  if (!Array.isArray(groups)) return list;
  for (const g of groups) {
    const gn = str(g, 'displayName') ?? str(g, 'name') ?? '';
    const prefix = /gemini/i.test(gn) ? 'Gemini' : /claude|gpt/i.test(gn) ? 'Claude/GPT' : gn;
    if (!Array.isArray(g.buckets)) continue;
    for (const b of g.buckets) {
      const id = str(b, 'bucketId') ?? str(b, 'id') ?? '', w = str(b, 'window') ?? '';
      const is5h = w === '5h' || /5h/i.test(id), weekly = w === 'weekly' || /weekly/i.test(id);
      let label, windowSec = null;
      if (is5h) { label = groups.length > 1 ? `5-hour (${prefix})` : '5-hour session'; windowSec = 5 * 3600; }
      else if (weekly) { label = groups.length > 1 ? `Weekly (${prefix})` : 'Weekly'; windowSec = 7 * 86400; }
      else label = str(b, 'displayName') ?? str(b, 'name') ?? id;
      const rem = num(obj(b, 'remaining'), 'remainingFraction') ?? num(b, 'remainingFraction') ?? num(b, 'remaining_fraction');
      if (rem == null || rem < 0 || rem > 1) continue;
      const used = Math.round((1 - rem) * 1000) / 10;
      list.push(limit(label, used, isoMs(str(b, 'resetTime') ?? str(b, 'reset_time')), windowSec));
    }
  }
  const heavy = (l) => (/claude|gpt/i.test(l.label) ? 1 : 0);
  return list.sort((a, b) => heavy(a) - heavy(b) || (a.windowSec ?? Infinity) - (b.windowSec ?? Infinity));
}

function parseAntigravityPlan(root) {
  const u = obj(root, 'userStatus') || root;
  const name = str(obj(obj(u, 'planStatus'), 'planInfo'), 'planName');
  return (name && name.trim()) || str(obj(u, 'userTier'), 'name') || null;
}
function parseAntigravityLegacy(root) {
  const models = obj(obj(root, 'userStatus'), 'cascadeModelConfigData')?.clientModelConfigs;
  const list = [];
  if (!Array.isArray(models)) return list;
  for (const m of models) {
    const q = obj(m, 'quotaInfo'), label = str(m, 'label'), rem = num(q, 'remainingFraction');
    if (!label || !label.trim() || rem == null || rem < 0 || rem > 1) continue;
    list.push(limit(label, Math.round((1 - rem) * 1000) / 10, isoMs(str(q, 'resetTime'))));
  }
  return list;
}

async function readAntigravityServer(eps) {
  const budget = Date.now() + 10_000;
  for (const ep of eps) {
    if (Date.now() > budget) break;
    const post = async (method) => {
      const res = await fetch(`http://127.0.0.1:${ep.port}/exa.language_server_pb.LanguageServerService/${method}`, {
        method: 'POST', headers: { 'X-Codeium-Csrf-Token': ep.csrf, 'Connect-Protocol-Version': '1', 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(3000),
      });
      return res.ok ? res.json() : null;
    };
    try {
      let limits = [], plan = null;
      const summary = await post('RetrieveUserQuotaSummary');
      if (summary) limits = parseAntigravityLimits(summary);
      try { const st = await post('GetUserStatus'); if (st) { plan = parseAntigravityPlan(st); if (!limits.length) limits = parseAntigravityLegacy(st); } } catch { /* optional */ }
      if (limits.length) return provider('antigravity', 'Antigravity', plan || 'Antigravity', limits, null, Date.now(), null);
    } catch { /* try the next candidate */ }
  }
  return null;
}

function findAgy() {
  const p = findTool('agy'); if (p) return p;
  if (!isWin || !process.env.LOCALAPPDATA) return null;
  const q = path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe');
  return fs.existsSync(q) ? q : null;
}

async function readAntigravityCli(cli) {
  const env = { AGY_CLI_DISABLE_AUTO_UPDATE: 'true', BROWSER: 'false' };
  const v = await run(cli, ['--version'], { timeout: 3000, env });
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(v.out);
  if (v.code !== 0 || !m) return null;
  const ver = [+m[1], +m[2], +m[3]], min = [1, 1, 11];
  for (let i = 0; i < 3; i++) { if (ver[i] > min[i]) break; if (ver[i] < min[i]) return null; }
  const r = await run(cli, ['-p', '/usage', '--output-format', 'json', '--print-timeout', '15s'], { timeout: 20000, env });
  if (r.code !== 0 || r.out.length > 1 << 20) return null;
  const doc = JSON.parse(r.out);
  if (doc.status !== 'SUCCESS' || str(doc.command, 'name') !== 'usage') return null;
  const limits = parseAntigravityLimits(doc);
  return limits.length ? provider('antigravity', 'Antigravity', 'Antigravity', limits, null, Date.now(), null) : null;
}

async function refreshAntigravity() {
  const eps = await findAntigravityEndpoints();
  let p = eps.length ? await readAntigravityServer(eps) : null;
  const cli = findAgy();
  if (!p && cli) { try { p = await readAntigravityCli(cli); } catch { /* fall through */ } }
  if (!eps.length && !cli) { antigravity = antigravity && antigravity.limits.length ? { ...antigravity, error: 'Antigravity process not running' } : null; return false; }
  if (p) { antigravity = p; return true; }
  const error = 'Could not read local Antigravity quotas';
  antigravity = antigravity && antigravity.limits.length ? { ...antigravity, error } : provider('antigravity', 'Antigravity', 'Antigravity', [], null, null, error);
  return false;
}

// ------------------------------------------------------------------ CodexBar CLI
const NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', cursor: 'Cursor', copilot: 'Copilot', gemini: 'Gemini', windsurf: 'Windsurf', zai: 'z.ai',
  openrouter: 'OpenRouter', alibaba: 'Alibaba Coding Plan', alibabatokenplan: 'Alibaba Token Plan', deepseek: 'DeepSeek', perplexity: 'Perplexity', warp: 'Warp',
  kimi: 'Kimi', longcat: 'LongCat', minimax: 'MiniMax', moonshot: 'Moonshot', amp: 'Amp', augment: 'Augment', factory: 'Factory', jetbrains: 'JetBrains AI', kilo: 'Kilo',
  kiro: 'Kiro', ollama: 'Ollama', opencode: 'OpenCode', opencodego: 'OpenCode Go', opencodex: 'OpenCodex', synthetic: 'Synthetic', vertexai: 'Vertex AI', abacus: 'Abacus' };
const displayName = (raw) => NAMES[raw.toLowerCase()] || raw[0].toUpperCase() + raw.slice(1);

export function parseCodexBar(json, exitCode = 0) {
  const arr = JSON.parse(json);
  if (!Array.isArray(arr)) throw new Error('Expected a CodexBar provider array');
  const out = [];
  for (const item of arr) {
    const rawId = str(item, 'provider')?.trim();
    if (!rawId || rawId.toLowerCase() === 'cli') continue;
    const id = rawId.toLowerCase(), name = displayName(rawId), usage = obj(item, 'usage'), pace = obj(item, 'pace'), labels = obj(item, 'rateWindowLabels');
    const e = item.error;
    let message = typeof e === 'string' ? e : str(e, 'message');
    if (e && typeof e === 'object' && message == null) message = 'CodexBar provider unavailable';
    const limits = [];
    const add = (w, label, p) => {
      const percentRaw = num(w, 'usedPercent');
      if (!w || w.isSyntheticPlaceholder === true || percentRaw == null) return;
      const minutes = num(w, 'windowMinutes');
      const title = str(labels, label) ?? (['primary', 'secondary', 'tertiary'].includes(label)
        ? (minutes === 300 ? '5-hour session' : minutes === 10080 ? 'Weekly' : minutes > 0 ? `${Number((minutes / 60).toFixed(1))}-hour` : label === 'primary' ? 'Primary limit' : label === 'secondary' ? 'Secondary limit' : 'Additional limit') : label);
      const percent = Math.max(0, percentRaw);
      limits.push(limit(title, percent, isoMs(str(w, 'resetsAt')), minutes > 0 && minutes <= 525600 ? Math.round(minutes * 60) : null, sevOf(percent),
        { resetDescription: str(w, 'resetDescription')?.trim() || null, deltaPercent: num(p, 'deltaPercent'), expectedPercent: num(p, 'expectedUsedPercent'), paceOnTrack: typeof p?.willLastToReset === 'boolean' ? p.willLastToReset : null }));
    };
    add(obj(usage, 'primary'), 'primary', obj(pace, 'primary'));
    add(obj(usage, 'secondary'), 'secondary', obj(pace, 'secondary'));
    add(obj(usage, 'tertiary'), 'tertiary', obj(pace, 'tertiary'));
    if (Array.isArray(usage?.extraRateWindows)) for (const w of usage.extraRateWindows) add(obj(w, 'window'), str(w, 'title') ?? 'Additional limit', null);
    const plan = str(usage, 'loginMethod') ?? str(obj(usage, 'planObservation'), 'rawPlan') ?? name;
    const credits = num(obj(item, 'credits'), 'remaining');
    out.push(provider(id, name, plan, limits, credits != null ? `Credits: ${Number(credits.toFixed(2))}` : null,
      isoMs(str(usage, 'updatedAt')) ?? isoMs(str(item, 'updatedAt')) ?? Date.now(), message ?? (limits.length === 0 ? 'CodexBar returned no measured limits' : null), null, 'codexbar'));
  }
  if (exitCode !== 0 && out.length === 0) throw new Error('CodexBar exited with code ' + exitCode);
  return out.filter((p, i) => out.findIndex((q) => q.id === p.id) === i);
}

export function parseCodexBarCost(json, exitCode = 0) {
  const arr = JSON.parse(json);
  if (!Array.isArray(arr)) throw new Error('Expected a CodexBar cost array');
  const items = [];
  let minWindow = null;
  for (const item of arr) {
    const rawId = str(item, 'provider')?.trim();
    if (!rawId || rawId.toLowerCase() === 'cli') continue;
    items.push([item, rawId, rawId.toLowerCase()]);
    const totals = obj(item, 'totals'), daily = item.daily;
    const has = (num(item, 'last30DaysCostUSD') ?? num(totals, 'totalCost') ?? 0) > 0 || (num(item, 'last30DaysTokens') ?? num(totals, 'totalTokens') ?? 0) > 0 || (Array.isArray(daily) && daily.length > 0);
    if (!has) continue;
    const hd = num(item, 'historyDays'), w = hd != null && hd >= 1 ? Math.min(Math.floor(hd), 30) : 30;
    minWindow = minWindow == null ? w : Math.min(minWindow, w);
  }
  const windowDays = minWindow ?? 30;
  const subs = [], models = new Map();
  const day = (s) => { const t = Date.parse(String(s).slice(0, 10)); return Number.isFinite(t) ? t : null; };
  for (const [item, rawId, id] of items) {
    const name = displayName(rawId), currency = (str(item, 'currencyCode')?.trim().toUpperCase()) || 'USD', totals = obj(item, 'totals');
    const parsed = (Array.isArray(item.daily) ? item.daily : []).map((d) => ({ t: day(str(d, 'date')), cost: num(d, 'totalCost') ?? 0, tokens: Math.trunc(num(d, 'totalTokens') ?? 0), br: Array.isArray(d.modelBreakdowns) ? d.modelBreakdowns : [] })).filter((d) => d.t != null);
    const upd = isoMs(str(item, 'updatedAt'));
    const anchor = upd != null ? day(new Date(upd).toISOString()) : parsed.length ? Math.max(...parsed.map((d) => d.t)) : day(new Date().toISOString());
    const start = anchor - (windowDays - 1) * 86400000;
    const filtered = parsed.filter((d) => d.t >= start && d.t <= anchor), hasF = filtered.length > 0;
    let dCost = 0, dTok = 0; const itemModels = [];
    for (const d of filtered) {
      dCost += d.cost; dTok += d.tokens;
      for (const m of d.br) { const mn = str(m, 'modelName')?.trim(); if (mn) itemModels.push([mn, Math.max(0, num(m, 'cost') ?? 0), Math.max(0, Math.trunc(num(m, 'totalTokens') ?? 0))]); }
    }
    const hd = num(item, 'historyDays'), histDays = hd != null && hd >= 1 ? Math.floor(hd) : null;
    let rawCost, rawTok;
    const t30 = num(item, 'last30DaysTokens');
    if (histDays === windowDays || (histDays == null && windowDays === 30)) {
      rawCost = num(item, 'last30DaysCostUSD') ?? num(totals, 'totalCost') ?? (hasF ? dCost : null);
      const t = t30 ?? num(totals, 'totalTokens'); rawTok = t != null ? Math.trunc(t) : hasF ? dTok : null;
    } else if (histDays > 30 && windowDays === 30) {
      rawCost = num(item, 'last30DaysCostUSD') ?? (hasF ? dCost : null);
      rawTok = t30 != null ? Math.trunc(t30) : hasF ? dTok : null;
    } else { if (!hasF) continue; rawCost = dCost; rawTok = dTok; }
    if (rawCost == null && rawTok == null) continue;
    const cost = Math.max(0, rawCost ?? 0), tok = Math.max(0, rawTok ?? 0);
    if (cost <= 0 && tok <= 0 && !hasF) continue;
    subs.push({ id, name, tokens: tok, cost, currencyCode: currency, sessionCost: Math.max(0, num(item, 'sessionCostUSD') ?? 0), sessionTokens: Math.max(0, Math.trunc(num(item, 'sessionTokens') ?? 0)) });
    for (const [mn, c, t] of itemModels) {
      const k = `${id}|${mn.toLowerCase()}|${currency}`, cur = models.get(k) || { modelName: mn, providerId: id, providerName: name, cost: 0, tokens: 0, currencyCode: currency };
      cur.cost += c; cur.tokens += t; models.set(k, cur);
    }
  }
  if (!subs.length) { if (exitCode !== 0) throw new Error('CodexBar cost exited with code ' + exitCode); return null; }
  const groups = new Map();
  for (const s of subs) { const g = groups.get(s.currencyCode) || { n: 0, sum: 0 }; g.n++; g.sum += s.cost; groups.set(s.currencyCode, g); }
  const cur = [...groups.entries()].sort((a, b) => b[1].n - a[1].n || (b[0] === 'USD') - (a[0] === 'USD') || b[1].sum - a[1].sum)[0][0];
  const same = subs.filter((s) => s.currencyCode === cur);
  const sorted = [...subs].sort((a, b) => (b.currencyCode === cur) - (a.currencyCode === cur) || b.cost - a.cost || b.tokens - a.tokens);
  const top = [...models.values()].filter((m) => m.currencyCode === cur).sort((a, b) => b.cost - a.cost || b.tokens - a.tokens).slice(0, 6);
  return { totalTokens: same.reduce((s, x) => s + x.tokens, 0), totalCost: same.reduce((s, x) => s + x.cost, 0), currencyCode: cur, windowDays, providerCount: sorted.length, updatedAt: Date.now(), subscriptions: sorted, topModels: top };
}

async function refreshCodexBar() {
  const tool = findTool('codexbar');
  if (!tool) { external = external.map((p) => ({ ...p, error: 'CodexBar is not installed' })); nextCodexBar = Date.now() + 180_000; return; }
  try {
    const r = await run(tool, ['usage', '--json'], { timeout: 25000 });
    const latest = parseCodexBar(r.out, r.code);
    external = latest.map((p) => { const old = external.find((o) => o.id === p.id); return p.limits.length === 0 && old ? { ...old, error: p.error || 'CodexBar returned no data' } : p; })
      .concat(external.filter((o) => !latest.some((p) => p.id === o.id)).map((p) => ({ ...p, limits: [], error: 'CodexBar omitted this provider' })));
    nextCodexBar = Date.now() + 180_000;
  } catch {
    external = external.map((p) => ({ ...p, error: 'CodexBar refresh failed' }));
    nextCodexBar = Date.now() + 60_000;
  }
}
async function refreshOverview() {
  if (!overviewEnabled()) { overview = null; nextOverview = 0; return; }
  let latest = null;
  const tool = findTool('codexbar');
  if (tool) { try { const r = await run(tool, ['cost', '--days', '30', '--format', 'json'], { timeout: 25000 }); latest = parseCodexBarCost(r.out, r.code); } catch { /* keep the old one until it goes stale */ } }
  if (latest) { overview = latest; nextOverview = Date.now() + 1_200_000; return; }
  if (overview && Date.now() - overview.updatedAt > OVERVIEW_STALE_MS) overview = null;
  nextOverview = Date.now() + 300_000;
}

// ------------------------------------------------------------------ loop
/** Re-reads the local Codex data now (cheap, no network), so the answer is never older than the request. */
export function refreshLocal() { try { codex = readCodex(); } catch (e) { codex = provider('codex', 'Codex', 'Codex', [], null, null, e.message); } }

/** One pass over everything that is due; `force` makes every source due now (the webhook /refresh). */
export async function tick(force = false) {
  if (busy) return; busy = true;
  try {
    loadClaudeCache();
    const now = () => Date.now();
    if (force) nextClaude = nextCodexBar = nextAntigravity = nextOverview = 0;
    if (now() >= nextCodexBar) await refreshCodexBar();
    refreshLocal();
    if (now() >= nextAntigravity) { const ok = await refreshAntigravity().catch(() => false); nextAntigravity = now() + (ok ? 60_000 : 30_000); }
    if (now() >= nextClaude) {
      const ok = await refreshClaude();
      claudeFailures = ok ? 0 : claudeFailures + 1;
      nextClaude = now() + claudeDelayMs(ok, claudeFailures, claudeRetryAfterMs);
      claudeRetryAfterMs = null;
    }
    if (now() >= nextOverview) await refreshOverview();
  } finally { busy = false; }
}
export function start() { if (timer) return; setTimeout(() => tick().catch(() => {}), 1500).unref(); timer = setInterval(() => tick().catch(() => {}), 30_000); timer.unref(); }
export function stop() { clearInterval(timer); timer = null; }
