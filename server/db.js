import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'tether.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;

  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, created INTEGER, last_seen INTEGER, device TEXT);

  -- One row per 10 s: averages of the 2 s live ticks.
  CREATE TABLE IF NOT EXISTS samples (
    ts INTEGER PRIMARY KEY, cpu REAL, mem REAL, mem_total REAL,
    rx REAL, tx REAL, dread REAL, dwrite REAL, battery REAL
  );

  -- One row per app per minute, for apps that used something noticeable.
  CREATE TABLE IF NOT EXISTS app_samples (ts INTEGER, app TEXT, cpu REAL, mem REAL);
  CREATE INDEX IF NOT EXISTS app_samples_ts ON app_samples (ts);

  CREATE TABLE IF NOT EXISTS locations (
    device TEXT, ts INTEGER, lat REAL, lon REAL, accuracy REAL, source TEXT, label TEXT
  );
  CREATE INDEX IF NOT EXISTS locations_device_ts ON locations (device, ts);

  CREATE TABLE IF NOT EXISTS ipgeo (ip TEXT PRIMARY KEY, ts INTEGER, data TEXT);

  -- One row per GPU per 10 s. mem = dedicated + shared bytes in use.
  CREATE TABLE IF NOT EXISTS gpu_samples (ts INTEGER, gpu TEXT, util REAL, mem REAL);
  CREATE INDEX IF NOT EXISTS gpu_samples_ts ON gpu_samples (ts);

  -- Phone backup: one row per file already stored, keyed by the phone's own fingerprint (name|size|modified).
  CREATE TABLE IF NOT EXISTS backup_index (
    device TEXT, key TEXT, path TEXT, size INTEGER, sha256 TEXT, ts INTEGER, PRIMARY KEY (device, key)
  );
  CREATE INDEX IF NOT EXISTS backup_sha ON backup_index (sha256);

  -- Hub: workers are devices that run jobs; tokens are stored hashed.
  CREATE TABLE IF NOT EXISTS workers (
    id TEXT PRIMARY KEY, name TEXT, token_hash TEXT, platform TEXT, shells TEXT, created INTEGER,
    last_seen INTEGER, updated_at INTEGER, revoked INTEGER DEFAULT 0, local INTEGER DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS workers_token ON workers (token_hash);

  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY, title TEXT, command TEXT, shell TEXT, target TEXT, status TEXT, worker_id TEXT,
    created INTEGER, started INTEGER, finished INTEGER, exit_code INTEGER, output TEXT DEFAULT '',
    timeout_s INTEGER, updated_at INTEGER, origin TEXT
  );
  CREATE INDEX IF NOT EXISTS jobs_status ON jobs (status, created);
  CREATE INDEX IF NOT EXISTS jobs_updated ON jobs (updated_at);

  -- A task is one piece of work split across devices; each device's share is a job (a "shard").
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY, title TEXT, command TEXT, shell TEXT, kind TEXT, mode TEXT, signature TEXT,
    items INTEGER, plan TEXT, created INTEGER, updated_at INTEGER, origin TEXT, timeout_s INTEGER
  );
  CREATE INDEX IF NOT EXISTS tasks_created ON tasks (created);

  -- Who did what: sign-ins, passcode changes, anything that runs, launches, deletes or shares.
  CREATE TABLE IF NOT EXISTS audit (ts INTEGER, actor TEXT, ip TEXT, action TEXT, detail TEXT);
  CREATE INDEX IF NOT EXISTS audit_ts ON audit (ts);

  -- Keys for apps that use the AI gateway (stored hashed; the key itself is shown once).
  CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY, name TEXT, hash TEXT, created INTEGER, last_used INTEGER, revoked INTEGER DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS api_keys_hash ON api_keys (hash);

  -- One row per AI request that went through the gateway.
  CREATE TABLE IF NOT EXISTS ai_usage (
    ts INTEGER, client TEXT, worker_id TEXT, device TEXT, model TEXT, ms INTEGER, status INTEGER, bytes INTEGER
  );
  CREATE INDEX IF NOT EXISTS ai_usage_ts ON ai_usage (ts);

  -- What each device actually achieved on a kind of task (items per second), used to refine recommendations.
  CREATE TABLE IF NOT EXISTS task_stats (
    signature TEXT, worker_id TEXT, rate REAL, samples INTEGER, updated_at INTEGER, PRIMARY KEY (signature, worker_id)
  );
`);

// Columns added after the first release.
function addColumn(table, col, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
}
addColumn('app_samples', 'gpu', 'REAL');
addColumn('app_samples', 'gpu_mem', 'REAL');
addColumn('jobs', 'task_id', 'TEXT');
addColumn('jobs', 'shard', 'TEXT');
addColumn('jobs', 'input', 'TEXT');
addColumn('jobs', 'attempts', 'INTEGER DEFAULT 0');
addColumn('sessions', 'ua', 'TEXT');
addColumn('audit', 'prev', 'TEXT');
addColumn('audit', 'hash', 'TEXT');
addColumn('workers', 'profile', 'TEXT');
addColumn('workers', 'bench_requested', 'INTEGER DEFAULT 0');
db.exec('CREATE INDEX IF NOT EXISTS jobs_task ON jobs (task_id)');

const getStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
const setStmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');

export function getSetting(key, fallback = null) {
  const row = getStmt.get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}

export function setSetting(key, value) {
  setStmt.run(key, JSON.stringify(value));
}

const DAY = 86_400_000;
export const RETENTION_DAYS = 30;

export function prune() {
  const cutoff = Date.now() - RETENTION_DAYS * DAY;
  db.prepare('DELETE FROM samples WHERE ts < ?').run(cutoff);
  db.prepare('DELETE FROM app_samples WHERE ts < ?').run(cutoff);
  db.prepare('DELETE FROM gpu_samples WHERE ts < ?').run(cutoff);
  db.prepare('DELETE FROM ai_usage WHERE ts < ?').run(Date.now() - 14 * DAY);
  db.prepare('DELETE FROM audit WHERE ts < ?').run(Date.now() - 180 * DAY);
  db.prepare("DELETE FROM jobs WHERE status NOT IN ('queued','running') AND updated_at < ?").run(Date.now() - 30 * DAY);
  db.prepare('DELETE FROM locations WHERE ts < ?').run(Date.now() - 90 * DAY);
  db.prepare('DELETE FROM sessions WHERE last_seen < ?').run(Date.now() - 90 * DAY);
}
