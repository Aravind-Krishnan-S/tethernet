// Desk panel AI endpoints: quotas, work (sessions + GitHub), approvals and the Claude Code hook, with no real providers.
// The hub runs with HOME/USERPROFILE pointed at an empty temp dir, so nothing of the real ~/.claude or ~/.codex is touched.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'desk-ai');
const HOME = path.join(TMP, 'home'), DATA = path.join(TMP, 'data');
const PORT = 7804;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (c, m, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}${c ? '' : ' ' + x}`); if (!c) fails++; };

fs.rmSync(TMP, { recursive: true, force: true }); fs.mkdirSync(HOME, { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
// minimal PATH so no real gh / codexbar / agy is found; system tools (tasklist, powershell) stay reachable
const sys = process.platform === 'win32' ? `${process.env.SystemRoot}\\System32;${process.env.SystemRoot};${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0` : '/usr/bin:/bin';
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], {
  env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: DATA, HOME, USERPROFILE: HOME, PATH: sys, LOCALAPPDATA: path.join(HOME, 'local') }, stdio: 'ignore',
});
const base = `http://127.0.0.1:${PORT}`;
let cookie = '';
const call = async (method, p, body, headers = {}, signal) => {
  const res = await fetch(base + p, { method, signal, headers: { Origin: base, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, json, text };
};
const waitFor = async (fn, ms, step = 100) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); } return null; };
const pendingItems = () => waitFor(async () => { const i = (await call('GET', '/api/desk/approvals')).json.items; return i.length ? i : null; }, 5000);

try {
  for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/auth/state'); break; } catch { await sleep(250); } }
  ok((await call('POST', '/api/auth/setup', { passcode: 'test-passcode-desk-ai' })).status === 200, 'passcode setup');

  // ---- no providers present
  let r = await call('GET', '/api/desk/quotas');
  ok(r.status === 200 && Array.isArray(r.json?.providers) && r.json.providers.length === 0 && r.json.overview === null, 'quotas: empty providers, no overview', r.text);
  r = await call('GET', '/api/desk/work');
  ok(r.status === 200 && Array.isArray(r.json?.sessions) && r.json.sessions.length === 0 && r.json.github === null, 'work: no sessions, no GitHub', r.text);
  r = await call('GET', '/api/desk/approvals');
  ok(r.status === 200 && Array.isArray(r.json?.items) && r.json.items.length === 0, 'approvals: empty list', r.text);

  // ---- decisions for unknown ids are refused
  ok((await call('POST', '/api/desk/approvals/nope?decision=allow')).status === 404, 'unknown approval id: 404');
  ok((await call('POST', '/api/desk/approvals/nope?decision=maybe')).status === 404, 'bad decision: 404');

  // ---- hook install state (HOME is the temp dir, so this can never touch the real settings.json)
  r = await call('GET', '/api/desk/claude/hook');
  const settings = path.join(HOME, '.claude', 'settings.json');
  const underTemp = path.resolve(r.json?.path || '') === path.resolve(settings);
  ok(r.json?.installed === false && underTemp, 'hook: not installed, path is under the test home', r.text);
  if (underTemp) {
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, JSON.stringify({ model: 'x', hooks: { PermissionRequest: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }] } }));
    ok((await call('POST', '/api/desk/claude/hook')).status === 200, 'hook: install');
    const j = JSON.parse(fs.readFileSync(settings, 'utf8'));
    const ours = j.hooks.PermissionRequest.flatMap((g) => g.hooks).filter((h) => h.command.includes('/api/desk/claude/hook-event'));
    ok(ours.length === 1 && ours[0].command.includes('127.0.0.1:' + PORT) && j.model === 'x' && j.hooks.PermissionRequest.length === 2, 'hook: added next to the existing hook, settings kept', JSON.stringify(j));
    ok((await call('GET', '/api/desk/claude/hook')).json?.installed === true, 'hook: reported installed');
    ok((await call('POST', '/api/desk/claude/hook')).status === 200 && JSON.parse(fs.readFileSync(settings, 'utf8')).hooks.PermissionRequest.length === 2, 'hook: installing twice does not duplicate');
    ok((await call('DELETE', '/api/desk/claude/hook')).status === 200, 'hook: remove');
    const k = JSON.parse(fs.readFileSync(settings, 'utf8'));
    ok(k.hooks.PermissionRequest.length === 1 && k.hooks.PermissionRequest[0].hooks[0].command === 'echo mine', 'hook: only ours removed', JSON.stringify(k));
  }

  // ---- approvals flow with a simulated hook event from 127.0.0.1
  const hook = (body, signal) => call('POST', '/api/desk/claude/hook-event', body, {}, signal);
  const bash = { session_id: 'abc', cwd: 'C:\\proj\\demo', tool_name: 'Bash', tool_input: { command: 'ls -la', description: 'List files' } };
  let pending = hook(bash);
  let items = await pendingItems();
  ok(!!items && items[0].tool === 'Run a command' && items[0].detail === 'ls -la' && items[0].description === 'List files' && items[0].project === 'demo' && items[0].kind === 'permission' && items[0].expiresAt > items[0].createdAt, 'prompt shows up with tool, command and project', JSON.stringify(items));
  ok((await call('POST', `/api/desk/approvals/${items[0].id}?decision=allow`)).status === 200, 'allow accepted');
  let out = await pending;
  ok(out.status === 200 && out.json?.hookSpecificOutput?.hookEventName === 'PermissionRequest' && out.json.hookSpecificOutput.decision.behavior === 'allow', 'hook answered allow', out.text);
  ok((await call('POST', `/api/desk/approvals/${items[0].id}?decision=allow`)).status === 404, 'a second answer to the same prompt is refused');
  ok((await call('GET', '/api/desk/approvals')).json.items.length === 0, 'answered prompt is gone');

  pending = hook({ ...bash, tool_input: { command: 'rm -rf x' } });
  items = await pendingItems();
  await call('POST', `/api/desk/approvals/${items[0].id}?decision=deny`);
  out = await pending;
  ok(out.json?.hookSpecificOutput?.decision?.behavior === 'deny' && !!out.json.hookSpecificOutput.decision.message, 'hook answered deny', out.text);

  pending = hook({ session_id: 'abc', cwd: 'C:\\proj\\demo', tool_name: 'AskUserQuestion', tool_input: { questions: [{ header: 'Pick', question: 'Which?', options: [{ label: 'A', description: 'first' }] }] } });
  items = await pendingItems();
  ok(items[0].kind === 'question' && items[0].detail.includes('Pick: Which?') && items[0].detail.includes('• A — first'), 'question prompt is marked as a question', JSON.stringify(items));
  await call('POST', `/api/desk/approvals/${items[0].id}?decision=skip`);
  out = await pending;
  ok(out.status === 200 && out.text === '', 'skip: empty answer, Claude Code asks in the terminal');

  const ac = new AbortController();
  pending = hook(bash, ac.signal).catch(() => null);
  await pendingItems();
  ac.abort(); await pending;
  ok(!!(await waitFor(async () => (await call('GET', '/api/desk/approvals')).json.items.length === 0, 5000)), 'hook process going away withdraws the prompt');

  // ---- the hook endpoint only serves the hub computer
  r = await call('POST', '/api/desk/claude/hook-event', bash, { 'X-Forwarded-For': '203.0.113.9' });
  ok(r.status === 403, 'hook event via a forwarded (non-local) request: 403', r.text);
  const saved = cookie; cookie = '';
  ok((await call('POST', '/api/desk/claude/hook-event', bash)).status === 401, 'no session, from a web page (Origin): 401');
  ok((await call('POST', '/api/desk/claude/hook-event', bash, { Origin: '', 'Content-Type': 'text/plain' })).status >= 401, 'no session, not JSON: refused');
  // the real hook: curl on this computer, no session, no Origin, JSON
  const ac2 = new AbortController();
  const curlLike = fetch(base + '/api/desk/claude/hook-event', { method: 'POST', signal: ac2.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bash) }).catch(() => null);
  cookie = saved;
  ok(!!(await pendingItems()), 'the hook from this computer reaches the panel without a session');
  ac2.abort(); await curlLike;
  await waitFor(async () => (await call('GET', '/api/desk/approvals')).json.items.length === 0, 5000);

  // ---- seeded local data: a live Claude Code session and a Codex rollout with rate limits
  fs.mkdirSync(path.join(HOME, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(HOME, '.claude', 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'seed-1', cwd: 'C:\\proj\\demo', name: 'Demo work', status: 'waiting', waitingFor: 'approve Bash', statusUpdatedAt: Date.now(), startedAt: Date.now() - 5000 }));
  const day = path.join(HOME, '.codex', 'sessions', '2026', '01', '01'); fs.mkdirSync(day, { recursive: true });
  const ev = (type, payload, ts = new Date().toISOString()) => JSON.stringify({ timestamp: ts, type, payload });
  const soon = Math.floor(Date.now() / 1000);
  fs.writeFileSync(path.join(day, 'rollout-2026-01-01T00-00-00-0192abcd-1111-2222-3333-444455556666.jsonl'), [
    ev('session_meta', { cwd: 'C:\\proj\\codex-demo' }),
    ev('turn_context', { model: 'gpt-5', effort: 'high' }),
    ev('event_msg', { type: 'task_started' }),
    ev('response_item', { type: 'function_call', name: 'shell', arguments: '{"secret":"do-not-leak"}' }),
    ev('event_msg', { type: 'token_count', info: { total_token_usage: { total_tokens: 1234, input_tokens: 1000, output_tokens: 234 }, last_token_usage: { input_tokens: 900 }, model_context_window: 200000 }, rate_limits: { primary: { used_percent: 42, window_minutes: 300, resets_at: soon + 3600 }, secondary: { used_percent: 10, window_minutes: 10080, resets_at: soon + 86400 }, plan_type: 'plus' } }),
  ].join('\n') + '\n');
  await sleep(300);
  r = await call('GET', '/api/desk/work');
  const cl = r.json?.sessions?.find((s) => s.tool === 'claude'), cx = r.json?.sessions?.find((s) => s.tool === 'codex');
  ok(cl && cl.id === 'claude:seed-1' && cl.status === 'waiting' && cl.waitingFor === 'approve Bash' && cl.project === 'demo' && cl.pid === process.pid, 'work: Claude Code session listed', r.text);
  ok(cx && cx.model === 'gpt-5' && cx.status === 'busy' && cx.totalTokens === 1234 && cx.contextWindow === 200000 && cx.lastTool === 'shell' && cx.project === 'codex-demo', 'work: Codex session with model, tokens, context window, last tool', r.text);
  ok(!r.text.includes('do-not-leak'), 'work: no tool arguments in the answer');
  r = await call('GET', '/api/desk/quotas');
  const q = r.json?.providers?.find((p) => p.id === 'codex');
  ok(q && q.plan === 'Plus' && q.limits.length === 2 && q.limits[0].label === '5-hour' && q.limits[0].percent === 42 && q.limits[1].label === 'Weekly' && q.codex?.model === 'gpt-5' && !r.text.includes('accessToken'), 'quotas: Codex limits from the local rollout', r.text);
} catch (e) {
  ok(false, 'test crashed: ' + (e.stack || e));
} finally {
  srv.kill();
  await sleep(300);
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
