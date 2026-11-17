// Distributed training runs across hub devices. Owner: the "training" worker (see docs/HUB-AI.md).
//
// The hub only starts processes (as ordinary hub jobs, one per device) and reads their output. Three modes:
//   ddp     one job per device, built as `torchrun --nnodes=N --node_rank=i ...`, master = rank 0
//   sweep   one job per combination of a parameter grid, spread over the chosen devices
//   shards  one job per device, same program, each gets TETHER_SHARD / TETHER_SHARDS
//
// COMMAND SAFETY. The command the user types is never handed to a shell. It is split into words (tokenize), the words
// are substituted ({lr}, $TETHER_SHARD ...) and every word is then quoted for the shell of the device it will run on
// (quotePosix / quotePowerShell / quoteCmd). Shell operators in the text (; | && > ...) are refused, not interpreted.
// A value from the browser can therefore never become a second command on another machine.
import crypto from 'node:crypto';
import { getSetting, setSetting } from './db.js';
import * as hub from './hub.js';
import * as tailscale from './tailscale.js';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const now = () => Date.now();

// ---------- limits ----------

const MAX_GRID = 200;
const MAX_DEVICES = 16;
const MAX_RUNS = 30;
const SERIES_CAP = 500;
const TAIL_CHARS = 4000;
const FINAL = new Set(['done', 'failed', 'cancelled']);
const RESERVED_ENV = /^(MASTER_ADDR|MASTER_PORT|WORLD_SIZE|NODE_RANK|TETHER_[A-Z0-9_]*)$/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

// ---------- quoting (the critical part; covered by test/training.test.mjs with hostile input) ----------

const noControl = (s, what = 'value') => {
  if (CONTROL.test(s)) throw httpError(400, `The ${what} can't contain new lines or other control characters.`);
  return s;
};

/** sh / bash / zsh: one single-quoted word. Inside single quotes only the quote itself needs help. */
export function quotePosix(s) {
  s = String(s);
  if (s.includes('\0')) throw httpError(400, 'A value contains a NUL character.');
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

// PowerShell treats the typographic single quotes as quotes too; inside '...' each one is escaped by doubling it.
const PS_QUOTES = /['‘’‚‛]/g;
/** Windows PowerShell: one single-quoted string literal (no variable or $() expansion inside). */
export function quotePowerShell(s) {
  s = String(s);
  if (s.includes('\0')) throw httpError(400, 'A value contains a NUL character.');
  return `'${s.replace(PS_QUOTES, (c) => c + c)}'`;
}

/** cmd.exe: one double-quoted word. cmd cannot escape % or " reliably, so those (and a trailing backslash) are refused. */
export function quoteCmd(s) {
  s = String(s);
  noControl(s, 'value');
  if (/["%]/.test(s) || /\\$/.test(s)) throw httpError(400, 'A device that runs commands through cmd.exe can\'t take a value with " or % or a trailing backslash. Use a device with PowerShell or sh.');
  return `"${s}"`;
}

// Windows programs split their command line with CommandLineToArgvW rules; PowerShell 5.1 does not re-escape for them.
const winEscape = (s) => s.replace(/(\\*)"/g, (m, b) => b + b + '\\"');
/** The argument as it must appear in a Windows command line: backslashes before quotes doubled, whole thing quoted when needed. */
function winArg(s, wrap) {
  if (s === '') return '""';
  let o = winEscape(s);
  if (wrap && /[ \t"]/.test(s)) return `"${o.replace(/(\\+)$/, '$1$1')}"`;
  if (/[ \t]/.test(o)) o = o.replace(/(\\+)$/, '$1$1'); // PowerShell will wrap it in quotes itself
  return o;
}

/**
 * The shell text that runs `exe args...` in `cwd` with `env` set, for one device's shell. Every piece of user text goes
 * through a quote function above; nothing is interpolated raw. Env names are checked to be plain identifiers.
 */
export function buildCommand(shell, { exe, args = [], env = {}, cwd = null }) {
  const names = Object.keys(env);
  for (const n of names) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) throw httpError(400, `“${n}” isn't a valid environment variable name.`);
  const all = [exe, ...args].map(String);
  for (const a of all) if (a.includes('\0')) throw httpError(400, 'A value contains a NUL character.');
  if (shell === 'sh') {
    const lines = [];
    if (cwd) lines.push(`cd ${quotePosix(cwd)} || exit 1`);
    for (const n of names) lines.push(`export ${n}=${quotePosix(env[n])}`);
    lines.push(`exec ${all.map(quotePosix).join(' ')}`);
    return lines.join('\n');
  }
  if (shell === 'powershell') {
    const lines = ['$ErrorActionPreference = \'Stop\''];
    if (cwd) lines.push(`Set-Location -LiteralPath ${quotePowerShell(cwd)}`);
    for (const n of names) lines.push(`$env:${n} = ${quotePowerShell(env[n])}`);
    // PowerShell 5.1 splits an argument that holds both a double quote and a space; those go through Start-Process.
    const hard = args.some((a) => /"/.test(a) && /[ \t]/.test(a));
    if (hard) {
      const cl = args.map((a) => winArg(String(a), true)).join(' ');
      lines.push(`$p = Start-Process -FilePath (Get-Command ${quotePowerShell(exe)} -CommandType Application | Select-Object -First 1).Source -ArgumentList ${quotePowerShell(cl)} -NoNewWindow -Wait -PassThru`);
      lines.push('exit $p.ExitCode');
    } else {
      lines.push(`& ${quotePowerShell(exe)} ${args.map((a) => quotePowerShell(winArg(String(a), false))).join(' ')}`.trimEnd());
      lines.push('exit $LASTEXITCODE');
    }
    return lines.join('\n');
  }
  if (shell === 'cmd') {
    const parts = [];
    if (cwd) parts.push(`cd /d ${quoteCmd(cwd)}`);
    for (const n of names) parts.push(`set ${quoteCmd(`${n}=${env[n]}`)}`);
    parts.push(all.map(quoteCmd).join(' '));
    return parts.join(' && ');
  }
  throw httpError(400, `This device can't run commands (no usable shell: ${shell}).`);
}

// ---------- command text -> words ----------

const OPERATORS = new Set(['&&', '||', '|', ';', '&', '>', '>>', '<', '2>', '2>&1', '&>']);

/**
 * Split a command into words: spaces separate; "double" and 'single' quotes group; \" is a literal quote; every other
 * backslash is literal (so Windows paths just work). No variables, globs, pipes or redirections.
 */
export function tokenize(text) {
  text = String(text ?? '');
  if (/[\r\n]/.test(text)) throw httpError(400, 'Put the command on one line (use a script file for several steps).');
  noControl(text, 'command');
  const out = [];
  let cur = '', has = false, quoted = false, q = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === q) { q = null; continue; }
      if (q === '"' && c === '\\' && text[i + 1] === '"') { cur += '"'; i++; continue; }
      cur += c; continue;
    }
    if (c === '"' || c === "'") { q = c; has = true; quoted = true; continue; }
    if (c === '\\' && text[i + 1] === '"') { cur += '"'; i++; has = true; quoted = true; continue; }
    if (c === ' ' || c === '\t') { if (has) { out.push({ text: cur, quoted }); cur = ''; has = false; quoted = false; } continue; }
    cur += c; has = true;
  }
  if (q) throw httpError(400, `The command has an opening ${q} quote that is never closed.`);
  if (has) out.push({ text: cur, quoted });
  for (const t of out) {
    if (!t.quoted && (OPERATORS.has(t.text) || /[;|&<>]/.test(t.text))) {
      throw httpError(400, `“${t.text}” isn't allowed: a run starts one program. Put pipes and several steps in a script file and run that (or put the text in quotes if you meant it literally).`);
    }
  }
  return out.map((t) => t.text);
}

/** Substitute {name} and $NAME / ${NAME} / %NAME% (only names in `vars` / `envVars`) inside one word. One pass, so values never re-expand. */
function expand(word, vars, envVars) {
  return word.replace(/\{([A-Za-z_]\w*)\}|\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)|%([A-Za-z_]\w*)%/g, (m, a, b, c, d) => {
    if (a != null) return Object.hasOwn(vars, a) ? String(vars[a]) : m;
    const n = b ?? c ?? d;
    return Object.hasOwn(envVars, n) ? String(envVars[n]) : m;
  });
}

// ---------- progress lines ----------

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const PAIR = /([A-Za-z_][\w.\/-]{0,39})=("[^"]*"|'[^']*'|\S+)/g;

/** One output line -> { key: number | string } or null. Accepts `[tether] k=v k=v` and a JSON line {"tether": {...}}. */
export function parseProgressLine(line) {
  line = String(line).replace(ANSI, '').replace(/\r/g, '');
  const i = line.indexOf('[tether]');
  let kv = null;
  if (i >= 0) {
    kv = {};
    let n = 0;
    for (const m of line.slice(i + 8).matchAll(PAIR)) {
      if (n++ >= 40) break;
      kv[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } else {
    const t = line.trim();
    if (t[0] === '{' && t.includes('"tether"')) {
      try { const o = JSON.parse(t); if (o && typeof o.tether === 'object' && !Array.isArray(o.tether)) kv = o.tether; } catch { /* not ours */ }
    }
  }
  if (!kv) return null;
  const out = {};
  let n = 0;
  for (const [k, raw] of Object.entries(kv)) {
    if (n >= 40) break;
    if (!/^[A-Za-z_][\w.\/-]{0,39}$/.test(k)) continue;
    let v = raw;
    if (typeof v === 'boolean') v = v ? 1 : 0;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) v = Number(v);
    if (typeof v === 'number') { if (!Number.isFinite(v)) continue; }
    else if (typeof v === 'string') v = v.slice(0, 100);
    else continue;
    out[k] = v; n++;
  }
  return Object.keys(out).length ? out : null;
}

/** Feed newly arrived output into a job record (latest values + bounded series). Returns true when something changed. */
function absorb(job, output) {
  output = String(output || '');
  let from = 0;
  if (job.anchor && output.length >= (job.pos || 0) && output.slice((job.pos || 0) - job.anchor.length, job.pos) === job.anchor) from = job.pos;
  else if (job.anchor) { // output was trimmed at the front: find where we were
    const k = output.lastIndexOf(job.anchor);
    from = k >= 0 ? k + job.anchor.length : 0;
  }
  const end = output.lastIndexOf('\n') + 1; // only whole lines
  const finished = FINAL.has(job.status);
  const upTo = finished ? output.length : end;
  if (upTo <= from) return false;
  const chunk = output.slice(from, upTo);
  let changed = false;
  for (const line of chunk.split('\n')) {
    const kv = parseProgressLine(line);
    if (!kv) continue;
    changed = true;
    job.latest = { ...(job.latest || {}), ...kv };
    const pt = { t: now() };
    for (const [k, v] of Object.entries(kv)) if (typeof v === 'number') pt[k] = v;
    if (Object.keys(pt).length > 1) { (job.series ||= []).push(pt); if (job.series.length > SERIES_CAP) job.series.splice(0, job.series.length - SERIES_CAP); }
  }
  job.pos = upTo;
  job.anchor = output.slice(Math.max(0, upTo - 120), upTo);
  return changed;
}

// ---------- runs: storage ----------

let runs = [];
try { runs = (getSetting('training.runs', []) || []).filter((r) => r && r.id); } catch { runs = []; }
let dirty = false;
const persist = () => {
  dirty = false;
  const small = runs.slice(-MAX_RUNS).map((r) => {
    const keep = r.jobs.length > 16 ? 30 : 200;
    return { ...r, jobs: r.jobs.map((j) => ({ ...j, series: (j.series || []).slice(-keep) })) };
  });
  runs = runs.slice(-MAX_RUNS);
  try { setSetting('training.runs', small); } catch { /* disk trouble must not break training */ }
};
const find = (id) => runs.find((r) => r.id === id) || null;
const need = (id) => { const r = find(String(id || '')); if (!r) throw httpError(404, 'That run no longer exists.'); return r; };

// ---------- devices ----------

const deviceList = () => hub.workers();

function shellFor(w) {
  const s = w.shells || [];
  if (s.includes('powershell') && (w.platform === 'win32' || !s.includes('sh'))) return 'powershell';
  if (s.includes('sh')) return 'sh';
  if (s.includes('cmd')) return 'cmd';
  throw httpError(400, `${w.name} hasn't told the hub which shell it has yet. Wait a few seconds and try again.`);
}

function pickDevices(ids) {
  if (!Array.isArray(ids) || !ids.length) throw httpError(400, 'Choose at least one device.');
  if (ids.length > MAX_DEVICES) throw httpError(400, `Use at most ${MAX_DEVICES} devices.`);
  const all = deviceList();
  const out = [];
  for (const id of ids.map(String)) {
    const w = all.find((x) => x.id === id);
    if (!w) throw httpError(404, 'One of the chosen devices no longer exists.');
    if (out.some((x) => x.id === id)) throw httpError(400, `${w.name} is listed twice.`);
    if (!w.online) throw httpError(400, `${w.name} is offline. Start its worker or leave it out.`);
    if (w.gate && w.gate.ok === false) throw httpError(400, `${w.name} is paused: ${w.gate.why || 'its availability settings say not now'}.`);
    out.push(w);
  }
  return out;
}

const tsMatch = (list, name) => {
  const n = String(name).toLowerCase();
  return list.find((d) => [d.name, d.hostName, (d.dnsName || '').split('.')[0]].some((x) => x && String(x).toLowerCase() === n)) || null;
};
const bestIp = (d) => d && (d.ips.find((ip) => /^\d+\.\d+\.\d+\.\d+$/.test(ip)) || d.ips[0]) || null;

/** The address other devices use to reach this worker, from Tailscale (matched by name). */
async function addressOf(w) {
  const st = await tailscale.status();
  let d = tsMatch(st.devices || [], w.name);
  if (!d && w.local) d = (st.devices || []).find((x) => x.self) || null;
  return bestIp(d);
}

const HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|[0-9A-Fa-f:]{2,45})$/;
const endpoint = (host, port) => `${host.includes(':') ? `[${host}]` : host}:${port}`;

// ---------- request validation ----------

function parseEnv(input) {
  const out = {};
  const lines = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/\r?\n/) : input && typeof input === 'object' ? Object.entries(input).map(([k, v]) => `${k}=${v}`) : [];
  for (const raw of lines) {
    const line = String(raw).trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]{0,63})=(.*)$/s.exec(line);
    if (!m) throw httpError(400, `“${line.slice(0, 40)}” isn't KEY=value.`);
    if (RESERVED_ENV.test(m[1])) throw httpError(400, `${m[1]} is set by Tethernet; choose another name.`);
    if (m[2].length > 1000) throw httpError(400, `The value of ${m[1]} is too long.`);
    out[m[1]] = noControl(m[2], `value of ${m[1]}`);
    if (Object.keys(out).length > 40) throw httpError(400, 'Too many environment variables (40 at most).');
  }
  return out;
}

function parseGrid(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length) throw httpError(400, 'Add at least one parameter with values for the sweep.');
  const grid = {};
  for (const [name, raw] of Object.entries(input)) {
    if (!/^[A-Za-z_]\w{0,30}$/.test(name)) throw httpError(400, `“${name}” isn't a valid parameter name (letters, digits and _ only).`);
    if (/^(run|trial|trials)$/i.test(name)) throw httpError(400, `${name} is reserved; pick another parameter name.`);
    const list = (Array.isArray(raw) ? raw : String(raw).split(/[,\n]/)).map((v) => String(v).trim()).filter((v) => v !== '');
    if (!list.length) throw httpError(400, `Give ${name} at least one value.`);
    if (list.length > MAX_GRID) throw httpError(400, `${name} has too many values.`);
    for (const v of list) { noControl(v, `value for ${name}`); if (v.length > 200) throw httpError(400, `A value for ${name} is too long.`); }
    grid[name] = [...new Set(list)];
  }
  if (Object.keys(grid).length > 8) throw httpError(400, 'Use at most 8 sweep parameters.');
  const total = Object.values(grid).reduce((a, l) => a * l.length, 1);
  if (total > MAX_GRID) throw httpError(400, `That grid makes ${total} runs; the limit is ${MAX_GRID}. Use fewer values.`);
  return grid;
}

/** Every combination, first parameter changing slowest. */
export function expandGrid(grid) {
  let combos = [{}];
  for (const [name, values] of Object.entries(grid)) combos = combos.flatMap((c) => values.map((v) => ({ ...c, [name]: v })));
  return combos;
}

/** `python train.py a b`, `python -u train.py a b` or `train.py a b` -> { script, args } for torchrun. */
function ddpScript(words) {
  const w = [...words];
  if (/^(python3?|py)(\.exe)?$/i.test(w[0] || '')) { w.shift(); if (w[0] === '-u') w.shift(); }
  if (!w.length || !/\.py$/i.test(w[0])) {
    throw httpError(400, 'For distributed training give the script like “python train.py --epochs 3” (or just “train.py --epochs 3”). Other shapes, like “python -m …”, aren\'t supported.');
  }
  return { script: w[0], args: w.slice(1) };
}

const intIn = (v, lo, hi, def, what) => {
  if (v == null || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw httpError(400, `${what} must be a whole number from ${lo} to ${hi}.`);
  return n;
};

// ---------- building jobs ----------

/** The words, env and shell text for one job. */
function jobSpec(run, w, ctx) {
  const shell = shellFor(w);
  const base = { TETHER_RUN_ID: run.id };
  let env = { ...base, ...run.env };
  let exe, args;
  if (run.mode === 'ddp') {
    const nodes = run.devices.length;
    const nproc = run.procsPerNode;
    const world = Number.isInteger(nproc) ? nodes * nproc : nodes;
    const e = { MASTER_ADDR: run.masterHost, MASTER_PORT: String(run.port), WORLD_SIZE: String(world), NODE_RANK: String(ctx.rank), TETHER_NNODES: String(nodes) };
    env = { ...env, ...e };
    const vars = { rank: ctx.rank, world, nodes, master: run.masterHost, port: run.port, run: run.id };
    const { script, args: rest } = ddpScript(tokenize(run.command));
    exe = 'torchrun';
    args = [
      `--nnodes=${nodes}`, `--node_rank=${ctx.rank}`, `--nproc_per_node=${nproc}`, '--rdzv_backend=c10d',
      `--rdzv_endpoint=${endpoint(run.masterHost, run.port)}`, `--rdzv_id=${run.id}`,
      script, ...rest,
    ].map((a, i) => (i < 6 ? a : expand(a, vars, env)));
  } else {
    const words = tokenize(run.command);
    let vars, e;
    if (run.mode === 'shards') {
      e = { TETHER_SHARD: String(ctx.rank), TETHER_SHARDS: String(run.devices.length) };
      vars = { shard: ctx.rank, shards: run.devices.length, run: run.id };
    } else {
      e = { TETHER_TRIAL: String(ctx.trial), TETHER_TRIALS: String(ctx.trials) };
      vars = { ...ctx.params, trial: ctx.trial, trials: ctx.trials, run: run.id };
    }
    env = { ...env, ...e };
    const expanded = words.map((x) => expand(x, vars, env));
    [exe, ...args] = expanded;
    if (!exe) throw httpError(400, 'Enter the command to run.');
  }
  for (const a of [exe, ...args]) noControl(a, 'command');
  return { shell, env, cmd: buildCommand(shell, { exe, args, env, cwd: run.workdir || null }) };
}

function placeholdersIn(words) {
  const found = new Set();
  for (const x of words) for (const m of x.matchAll(/\{([A-Za-z_]\w*)\}/g)) found.add(m[1]);
  return found;
}

const jobRecord = (extra) => ({ worker: null, name: '', rank: 0, jobId: null, status: 'pending', exit: null, shell: null, cmd: null, params: null, startedAt: null, finishedAt: null, latest: null, series: [], tail: '', pos: 0, anchor: '', ...extra });

function submitFor(run, job, w, spec) {
  const timeout = run.timeoutS;
  const { id } = hub.submitJob({ title: `${run.name} · ${job.label}`.slice(0, 120), command: spec.cmd, shell: spec.shell, target: w.id, timeout_s: timeout });
  job.jobId = id; job.status = 'queued'; job.shell = spec.shell; job.cmd = spec.cmd; job.submittedAt = now();
}

// ---------- create / stop / delete ----------

async function create(body) {
  hub.requireActive();
  body = body || {};
  const mode = String(body.mode || '');
  if (!['ddp', 'sweep', 'shards'].includes(mode)) throw httpError(400, 'Pick a mode: distributed training, sweep or shards.');
  const name = noControl(String(body.name || '').trim() || `${mode} run`, 'name').slice(0, 80);
  const command = String(body.command || '').trim();
  if (!command) throw httpError(400, 'Enter the command to run.');
  if (command.length > 2000) throw httpError(400, 'That command is too long.');
  const words = tokenize(command);
  if (!words.length) throw httpError(400, 'Enter the command to run.');
  const env = parseEnv(body.env);
  const workdir = body.workdir ? noControl(String(body.workdir).trim(), 'folder').slice(0, 500) : '';
  const devs = pickDevices(body.devices);
  const timeoutS = intIn(body.timeoutS, 5, 86_400, 86_400, 'The time limit');
  const id = crypto.randomBytes(5).toString('hex');
  const run = {
    id, name, mode, command, devices: devs.map((d) => d.id), deviceNames: devs.map((d) => d.name), master: null, masterHost: null, port: null, procsPerNode: null,
    env, workdir, timeoutS, status: 'waiting', note: '', createdAt: now(), startedAt: null, finishedAt: null, stopRequested: false,
    grid: null, perDevice: 1, metric: null, goal: 'min', jobs: [],
  };
  if (body.metric) { run.metric = String(body.metric).slice(0, 40); if (!/^[A-Za-z_][\w.\/-]*$/.test(run.metric)) throw httpError(400, 'The metric name has odd characters.'); }
  if (body.goal === 'max') run.goal = 'max';

  if (mode === 'ddp') {
    ddpScript(words); // fail early with the plain message
    const masterId = String(body.master || devs[0].id);
    const mi = run.devices.indexOf(masterId);
    if (mi < 0) throw httpError(400, 'The master has to be one of the chosen devices.');
    // Rank 0 is the master.
    const order = [mi, ...run.devices.map((_, i) => i).filter((i) => i !== mi)];
    run.devices = order.map((i) => run.devices[i]); run.deviceNames = order.map((i) => run.deviceNames[i]);
    devs.splice(0, devs.length, ...order.map((i) => devs[i]));
    run.master = masterId;
    run.port = intIn(body.port, 1024, 65535, 29500, 'The port');
    const np = body.procsPerNode ?? body.nproc;
    run.procsPerNode = ['auto', 'gpu', 'cpu'].includes(np) ? np : intIn(np, 1, 64, 1, 'Processes per device');
    const override = String(body.masterHost || '').trim();
    if (override) {
      if (!HOST.test(override)) throw httpError(400, 'The master address should be an IP address or a host name.');
      run.masterHost = override;
    } else {
      run.masterHost = await addressOf(devs[0]);
      if (!run.masterHost) throw httpError(400, `Tethernet doesn't know ${devs[0].name}'s Tailscale address. Name its worker like the device in Tailscale, check Tailscale is running here, or type the master address yourself.`);
    }
    run.jobs = devs.map((w, i) => jobRecord({ worker: w.id, name: w.name, rank: i, label: `rank ${i}` }));
  } else if (mode === 'shards') {
    run.jobs = devs.map((w, i) => jobRecord({ worker: w.id, name: w.name, rank: i, label: `shard ${i + 1}/${devs.length}` }));
  } else {
    run.grid = parseGrid(body.grid);
    run.perDevice = intIn(body.perDevice, 1, 8, 1, 'Runs at once per device');
    const used = placeholdersIn(words);
    for (const u of used) if (!Object.hasOwn(run.grid, u) && !['trial', 'trials', 'run'].includes(u)) throw httpError(400, `The command uses {${u}} but you gave no values for it.`);
    for (const g of Object.keys(run.grid)) if (!used.has(g)) throw httpError(400, `You gave values for ${g} but the command has no {${g}} in it.`);
    run.jobs = expandGrid(run.grid).map((params, i) => jobRecord({ rank: i, label: `trial ${i + 1}`, params }));
    if (run.jobs.length > MAX_GRID) throw httpError(400, `That grid makes ${run.jobs.length} runs; the limit is ${MAX_GRID}.`);
  }

  // Build every command first so a mistake is reported before anything starts.
  const trials = run.jobs.length;
  const specs = run.jobs.map((j, i) => jobSpec(run, mode === 'sweep' ? devs[0] : devs[i], { rank: j.rank, trial: i, trials, params: j.params }));
  run.spec = { name, mode, command, devices: run.devices, master: run.master, masterHost: body.masterHost ? run.masterHost : '', port: run.port, procsPerNode: run.procsPerNode, env: Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n'), workdir, grid: run.grid, perDevice: run.perDevice, metric: run.metric, goal: run.goal, timeoutS };

  runs.push(run);
  try {
    if (mode !== 'sweep') {
      run.jobs.forEach((j, i) => submitFor(run, j, devs[i], specs[i]));
    } else {
      // Sweep jobs are started a few at a time; the shell text is rebuilt for the device that takes each one.
      tickRun(run);
    }
  } catch (e) {
    for (const j of run.jobs) if (j.jobId) { try { hub.cancelJob(j.jobId); } catch { /* already gone */ } }
    runs.splice(runs.indexOf(run), 1);
    throw e;
  }
  run.startedAt = now();
  persist();
  return view(run, false);
}

function stop(run) {
  if (FINAL.has(run.status)) throw httpError(409, 'That run has already finished.');
  run.stopRequested = true;
  cancelAll(run);
  tickRun(run);
  persist();
  return view(run, false);
}

function cancelAll(run) {
  for (const j of run.jobs) {
    if (j.status === 'pending') { j.status = 'cancelled'; continue; }
    if (j.jobId && (j.status === 'queued' || j.status === 'running')) {
      try { hub.cancelJob(j.jobId); } catch { /* finished a moment ago */ }
    }
  }
}

function remove(run) {
  if (!FINAL.has(run.status)) throw httpError(409, 'Stop the run first; only finished runs can be deleted.');
  runs.splice(runs.indexOf(run), 1);
  persist();
  return { ok: true };
}

// ---------- the live loop ----------

const HUB_STATUS = { queued: 'queued', running: 'running', done: 'done', failed: 'failed', cancelling: 'cancelling', cancelled: 'cancelled' };

function syncJob(job) {
  if (!job.jobId || FINAL.has(job.status)) return false;
  let hj;
  try { hj = hub.getJob(job.jobId); }
  catch { job.status = 'failed'; job.finishedAt = now(); job.tail = job.tail || 'The hub no longer has this job.'; return true; }
  job.status = HUB_STATUS[hj.status] || job.status;
  if (hj.started && !job.startedAt) job.startedAt = hj.started;
  if (hj.finished) { job.finishedAt = hj.finished; job.exit = hj.exit_code; }
  absorb(job, hj.output);
  job.tail = String(hj.output || '').replace(ANSI, '').replace(/\r/g, '').slice(-TAIL_CHARS);
  return true;
}

function tickRun(run) {
  if (FINAL.has(run.status)) return;
  for (const j of run.jobs) syncJob(j);
  const active = (j) => j.status === 'queued' || j.status === 'running' || j.status === 'cancelling';

  if (run.mode === 'ddp' && !run.stopRequested && run.jobs.some((j) => j.status === 'failed') && run.jobs.some(active)) {
    run.note = 'One device stopped with an error, so the others were stopped too.';
    cancelAll(run);
    for (const j of run.jobs) syncJob(j);
  }

  if (run.mode === 'sweep' && !run.stopRequested) {
    const devs = deviceList();
    const counts = new Map(run.devices.map((d) => [d, 0]));
    const started = new Map(run.devices.map((d) => [d, 0]));
    for (const j of run.jobs) if (j.worker) { started.set(j.worker, (started.get(j.worker) || 0) + 1); if (active(j)) counts.set(j.worker, (counts.get(j.worker) || 0) + 1); }
    for (const j of run.jobs) {
      if (j.status !== 'pending') continue;
      // The free, online device that has been given the fewest runs so far; ties go to the first chosen.
      const free = run.devices.map((id) => devs.find((d) => d.id === id)).filter((d) => d && d.online && (counts.get(d.id) || 0) < run.perDevice && !(d.gate && d.gate.ok === false));
      if (!free.length) break;
      free.sort((a, b) => (started.get(a.id) || 0) - (started.get(b.id) || 0) || run.devices.indexOf(a.id) - run.devices.indexOf(b.id));
      const w = free[0];
      try {
        const spec = jobSpec(run, w, { rank: j.rank, trial: j.rank, trials: run.jobs.length, params: j.params });
        j.worker = w.id; j.name = w.name;
        submitFor(run, j, w, spec);
        counts.set(w.id, (counts.get(w.id) || 0) + 1); started.set(w.id, (started.get(w.id) || 0) + 1);
      } catch (e) { j.status = 'failed'; j.tail = e.message; j.finishedAt = now(); }
    }
  }

  const st = run.jobs.map((j) => j.status);
  const all = (...s) => st.every((x) => s.includes(x));
  const terminal = all('done', 'failed', 'cancelled');
  if (terminal) {
    run.finishedAt = run.finishedAt || now();
    run.status = run.stopRequested ? 'cancelled' : st.includes('failed') ? 'failed' : st.every((x) => x === 'done') ? 'done' : 'cancelled';
    if (run.mode === 'sweep' && run.status === 'failed' && st.includes('done')) run.note = run.note || `${st.filter((x) => x === 'failed').length} of ${st.length} runs failed; the rest finished.`;
  } else if (run.stopRequested) run.status = 'stopping';
  else if (run.mode === 'ddp') run.status = st.some((x) => x === 'queued') ? 'waiting' : 'running';
  else run.status = st.some((x) => x === 'running' || x === 'done' || x === 'failed') ? 'running' : 'waiting';
  if (run.mode === 'ddp' && run.status === 'waiting') run.note = waitingNote(run);
  else if (run.status === 'running' && run.note.startsWith('Waiting')) run.note = '';
  dirty = true;
}

function waitingNote(run) {
  const names = run.jobs.filter((j) => j.status === 'queued').map((j) => j.name);
  return names.length ? `Waiting for ${names.join(', ')} to join.` : '';
}

function tickAll() {
  if (!hub.role.active) return;
  let any = false;
  for (const r of runs) {
    if (FINAL.has(r.status)) continue;
    any = true;
    try { tickRun(r); } catch (e) { console.error('training tick:', e.message); }
  }
  if (any || dirty) persist();
}
setInterval(tickAll, 1500).unref();

// ---------- views ----------

const best = (run) => {
  if (run.mode !== 'sweep' || !run.metric) return null;
  let b = null;
  for (const j of run.jobs) {
    const v = j.latest?.[run.metric];
    if (typeof v !== 'number') continue;
    if (!b || (run.goal === 'max' ? v > b.value : v < b.value)) b = { index: j.rank, value: v };
  }
  return b;
};

function progress(run) {
  const c = { total: run.jobs.length, done: 0, failed: 0, running: 0, queued: 0, pending: 0, cancelled: 0 };
  for (const j of run.jobs) {
    if (j.status === 'done') c.done++; else if (j.status === 'failed') c.failed++; else if (j.status === 'running') c.running++;
    else if (j.status === 'queued') c.queued++; else if (j.status === 'pending') c.pending++; else if (j.status === 'cancelled') c.cancelled++;
  }
  return c;
}

function summary(run) {
  const first = run.jobs.find((j) => j.latest) || null;
  return {
    id: run.id, name: run.name, mode: run.mode, status: run.status, note: run.note, createdAt: run.createdAt, startedAt: run.startedAt, finishedAt: run.finishedAt,
    devices: run.devices.map((id, i) => ({ id, name: run.deviceNames[i] })), master: run.master, progress: progress(run), latest: first?.latest || null, best: best(run), metric: run.metric,
  };
}

function view(run, full = true) {
  const metrics = {};
  for (const j of run.jobs) if (j.worker && (j.series?.length || j.latest)) metrics[j.worker] = { name: j.name, latest: j.latest, series: j.series || [] };
  return {
    ...summary(run), command: run.command, port: run.port, masterHost: run.masterHost, procsPerNode: run.procsPerNode, grid: run.grid, perDevice: run.perDevice, goal: run.goal, workdir: run.workdir,
    env: run.env, spec: run.spec, timeoutS: run.timeoutS,
    jobs: run.jobs.map((j) => ({
      worker: j.worker, name: j.name, rank: j.rank, label: j.label, jobId: j.jobId, status: j.status, exit: j.exit, shell: j.shell, cmd: j.cmd, params: j.params,
      startedAt: j.startedAt, finishedAt: j.finishedAt, latest: j.latest, ...(full ? { series: j.series || [], tail: j.tail || '' } : {}),
    })),
    ...(full ? { metrics } : {}),
  };
}

// ---------- preflight ----------

const CHECK = {
  sh: [
    'py=$(command -v python3 || command -v python || true)',
    'echo "[tether-check] python=${py:-no}"',
    'echo "[tether-check] torchrun=$(command -v torchrun || echo no)"',
    't=no; if [ -n "$py" ]; then t=$("$py" -c \'import torch;print(torch.__version__,torch.cuda.is_available())\' 2>/dev/null) || t=no; fi',
    'echo "[tether-check] torch=$t"',
    'echo "[tether-check] nvidia-smi=$(command -v nvidia-smi || echo no)"',
    'echo "[tether-check] host=$(hostname)"',
  ].join('\n'),
  powershell: [
    "$ErrorActionPreference = 'SilentlyContinue'",
    "function F($n) { $c = Get-Command $n -CommandType Application | Select-Object -First 1; if ($c) { $c.Source } else { 'no' } }",
    "$py = F 'python'; if ($py -eq 'no') { $py = F 'python3' }",
    '"[tether-check] python=$py"',
    '"[tether-check] torchrun=$(F \'torchrun\')"',
    "$t = 'no'; if ($py -ne 'no') { $o = & $py -c 'import torch;print(torch.__version__,torch.cuda.is_available())' 2>$null; if ($LASTEXITCODE -eq 0 -and $o) { $t = \"$o\" } }",
    '"[tether-check] torch=$t"',
    '"[tether-check] nvidia-smi=$(F \'nvidia-smi\')"',
    '"[tether-check] host=$env:COMPUTERNAME"',
    'exit 0',
  ].join('\n'),
  cmd: 'for %i in (python torchrun nvidia-smi) do @(where %i >nul 2>nul && echo [tether-check] %i=yes || echo [tether-check] %i=no)',
};

const checks = new Map(); // id -> { at, items: [{ worker, name, jobId, shell, address }] }

async function preflight(body) {
  hub.requireActive();
  const devs = pickDevices(Array.isArray(body?.devices) ? body.devices : []);
  const id = crypto.randomBytes(5).toString('hex');
  const items = [];
  for (const w of devs) {
    const shell = shellFor(w);
    const { id: jobId } = hub.submitJob({ title: `Training check · ${w.name}`, command: CHECK[shell], shell, target: w.id, timeout_s: 90 });
    items.push({ worker: w.id, name: w.name, jobId, shell, address: await addressOf(w).catch(() => null) });
  }
  checks.set(id, { at: now(), items });
  for (const k of [...checks.keys()].slice(0, Math.max(0, checks.size - 20))) checks.delete(k);
  return checkView(id);
}

function checkView(id) {
  const c = checks.get(String(id || ''));
  if (!c) throw httpError(404, 'That check has expired. Run it again.');
  const results = c.items.map((it) => {
    let j = null;
    try { j = hub.getJob(it.jobId); } catch { /* cleared */ }
    const facts = {};
    for (const m of String(j?.output || '').matchAll(/\[tether-check\] ([\w-]+)=(.*)/g)) facts[m[1]] = m[2].trim();
    const state = !j ? 'failed' : j.status === 'done' ? 'done' : j.status === 'failed' || j.status === 'cancelled' ? 'failed' : j.status === 'queued' ? 'waiting' : 'running';
    const has = (v) => v != null && v !== 'no' && v !== '';
    const tm = /^(\S+)\s+(True|False)$/i.exec(facts.torch || '');
    return {
      worker: it.worker, name: it.name, state, address: it.address,
      python: state === 'done' ? has(facts.python) : null, torchrun: state === 'done' ? has(facts.torchrun) : null,
      torch: state === 'done' ? (tm ? tm[1] : has(facts.torch) ? facts.torch : false) : null,
      cuda: state === 'done' ? (tm ? /true/i.test(tm[2]) : false) : null,
      nvidiaSmi: state === 'done' ? has(facts['nvidia-smi']) || facts['nvidia-smi'] === 'yes' : null,
      host: facts.host || null,
    };
  });
  return { id: String(id), at: c.at, done: results.every((r) => r.state === 'done' || r.state === 'failed'), results };
}

// ---------- routes ----------

export const routes = {
  'GET /api/training': async () => {
    hub.requireActive();
    tickAll();
    return {
      runs: [...runs].reverse().map(summary),
      devices: deviceList().map((w) => ({ id: w.id, name: w.name, online: !!w.online, platform: w.platform || null, local: !!w.local, busy: w.running || 0, paused: w.gate && w.gate.ok === false ? (w.gate.why || 'paused') : null })),
    };
  },
  'POST /api/training': async (req, res, body) => create(body),
  'GET /api/training/run': async (req, res, body, url) => {
    const run = need(url.searchParams.get('id'));
    tickRun(run);
    return view(run, true);
  },
  'POST /api/training/stop': async (req, res, body) => stop(need(body?.id)),
  'POST /api/training/delete': async (req, res, body) => remove(need(body?.id)),
  'POST /api/training/preflight': async (req, res, body) => preflight(body),
  'GET /api/training/preflight': async (req, res, body, url) => checkView(url.searchParams.get('id')),
};
