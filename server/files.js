import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './config.js';
import { db } from './db.js';

export const FILES_DIR = path.join(DATA_DIR, 'files');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const TRASH_DIR = path.join(DATA_DIR, 'trash');
for (const d of [FILES_DIR, BACKUP_DIR, TRASH_DIR]) fs.mkdirSync(d, { recursive: true });

const httpError = (status, message) => Object.assign(new Error(message), { status });

/** Folders the apps can see. Everything is addressed as (root id, path inside root); nothing outside is reachable. */
export function roots() {
  const home = os.homedir();
  const list = [
    { id: 'files', name: 'Tethernet Files', path: FILES_DIR },
    { id: 'backups', name: 'Phone backups', path: BACKUP_DIR, readonly: true },
    ...['Downloads', 'Documents', 'Desktop', 'Pictures'].map((n) => ({ id: n.toLowerCase(), name: n, path: path.join(home, n) })),
  ];
  return list.filter((r) => fs.existsSync(r.path)).map((r) => ({ ...r, path: fs.realpathSync(r.path) }));
}

function rootById(id) {
  const r = roots().find((x) => x.id === id);
  if (!r) throw httpError(404, 'That folder isn’t shared.');
  return r;
}

const within = (base, p) => p === base || p.startsWith(base + path.sep);

/** Resolves (root, relative path) to a real path that cannot escape the root, symlinks included. */
function resolveIn(root, rel = '', { mustExist = true } = {}) {
  const full = path.resolve(root.path, String(rel).replace(/^[/\\]+/, ''));
  if (!within(root.path, full)) throw httpError(400, 'That path is outside the shared folder.');
  let probe = full;
  if (!fs.existsSync(probe)) {
    if (mustExist) throw httpError(404, 'That file or folder doesn’t exist.');
    probe = path.dirname(full);
  }
  if (!within(root.path, fs.realpathSync(probe))) throw httpError(400, 'That path is outside the shared folder.');
  return full;
}

const BAD_NAME = /[\\/:*?"<>|\u0000-\u001f]/;
export function cleanName(name) {
  name = String(name || '').trim();
  if (!name || name === '.' || name === '..' || BAD_NAME.test(name) || name.length > 200) throw httpError(400, 'That name can’t be used. Avoid \\ / : * ? " < > |');
  return name;
}

function freeName(dir, name) {
  if (!fs.existsSync(path.join(dir, name))) return name;
  const ext = path.extname(name), base = path.basename(name, ext);
  for (let i = 1; i < 10_000; i++) {
    const n = `${base} (${i})${ext}`;
    if (!fs.existsSync(path.join(dir, n))) return n;
  }
  throw httpError(409, 'Too many files with that name.');
}

export function listRoots() {
  return roots().map(({ id, name, readonly }) => ({ id, name, readonly: !!readonly }));
}

export async function list(rootId, rel) {
  const root = rootById(rootId);
  const dir = resolveIn(root, rel);
  const st = await fsp.stat(dir);
  if (!st.isDirectory()) throw httpError(400, 'That isn’t a folder.');
  const names = (await fsp.readdir(dir)).slice(0, 5000);
  const entries = (await Promise.all(names.map(async (name) => {
    try { const s = await fsp.stat(path.join(dir, name)); return { name, dir: s.isDirectory(), size: s.isDirectory() ? null : s.size, mtime: s.mtimeMs }; }
    catch { return null; } // locked or vanished
  }))).filter(Boolean);
  entries.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return { root: rootId, path: path.relative(root.path, dir).split(path.sep).join('/'), readonly: !!root.readonly, entries };
}

function writable(root) {
  if (root.readonly) throw httpError(403, `${root.name} is read-only here.`);
}

export async function mkdir(rootId, rel, name) {
  const root = rootById(rootId); writable(root);
  const dir = resolveIn(root, rel);
  const target = path.join(dir, cleanName(name));
  if (fs.existsSync(target)) throw httpError(409, 'Something with that name already exists.');
  await fsp.mkdir(target);
  return { ok: true };
}

export async function rename(rootId, rel, newName) {
  const root = rootById(rootId); writable(root);
  const from = resolveIn(root, rel);
  if (from === root.path) throw httpError(400, 'Can’t rename the shared folder itself.');
  const to = path.join(path.dirname(from), cleanName(newName));
  if (fs.existsSync(to)) throw httpError(409, 'Something with that name already exists.');
  await fsp.rename(from, to);
  return { ok: true };
}

/** Deleting moves things to Tethernet's own trash, kept 14 days, instead of erasing them. */
export async function remove(rootId, rel) {
  const root = rootById(rootId); writable(root);
  const from = resolveIn(root, rel);
  if (from === root.path) throw httpError(400, 'Can’t delete the shared folder itself.');
  const dest = path.join(TRASH_DIR, `${Date.now()}_${path.basename(from)}`);
  try { await fsp.rename(from, dest); }
  catch (e) {
    if (e.code !== 'EXDEV') throw e; // different drive: copy then remove
    await fsp.cp(from, dest, { recursive: true });
    await fsp.rm(from, { recursive: true, force: true });
  }
  return { ok: true, trashed: path.basename(dest) };
}

export function pruneTrash() {
  const cutoff = Date.now() - 14 * 86_400_000;
  for (const n of fs.readdirSync(TRASH_DIR)) {
    const ts = Number(n.split('_')[0]);
    if (ts && ts < cutoff) { try { fs.rmSync(path.join(TRASH_DIR, n), { recursive: true, force: true }); } catch (e) { console.warn('trash cleanup skipped', n, e.code || e.message); } } // locked files are retried next time
  }
}

/** Streams a file to the client, with Range support so big files and videos resume and seek. */
export async function download(req, res, rootId, rel, inline = false) {
  const root = rootById(rootId);
  const file = resolveIn(root, rel);
  const st = await fsp.stat(file);
  if (!st.isFile()) throw httpError(400, 'That’s a folder. Download a single file.');
  const name = path.basename(file);
  const headers = {
    'Content-Type': inline ? mimeOf(name) : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  };
  let start = 0, end = st.size - 1, status = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    if (m[1] === '') { start = Math.max(0, st.size - Number(m[2])); }
    else { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
    if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(status, headers);
  if (st.size === 0) return res.end();
  const rs = fs.createReadStream(file, { start, end }).on('error', () => res.destroy());
  res.on('close', () => rs.destroy()); // a phone that goes to sleep mid-download must not leak the file handle
  rs.pipe(res);
}

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg' };
const mimeOf = (n) => MIME[path.extname(n).toLowerCase()] || 'application/octet-stream';

/** Streams the request body to a temp file, then moves it into place. Returns size and sha256. */
export function receive(req, destDir, name, { overwrite = false } = {}) {
  return new Promise((resolve, reject) => {
    const final = overwrite ? name : freeName(destDir, name);
    if (!overwrite) { try { fs.closeSync(fs.openSync(path.join(destDir, final), 'wx')); } catch (e) { if (e.code === 'EEXIST') return resolve(receive(req, destDir, name, { overwrite })); } } // reserve the name so parallel uploads of the same file name don't overwrite each other
    const tmp = path.join(destDir, `.${crypto.randomBytes(6).toString('hex')}.part`);
    const hash = crypto.createHash('sha256');
    let size = 0, done = false;
    const out = fs.createWriteStream(tmp);
    const fail = async (err) => {
      if (done) return;
      done = true;
      out.destroy();
      await fsp.rm(tmp, { force: true });
      if (!overwrite) await fsp.rm(path.join(destDir, final), { force: true }).catch(() => {}); // drop the empty name reservation
      reject(err);
    };
    req.on('data', (c) => { size += c.length; hash.update(c); });
    req.on('aborted', () => fail(httpError(499, 'Upload cancelled.')));
    req.on('error', fail);
    out.on('error', fail);
    out.on('finish', async () => {
      if (done) return;
      const expect = Number(req.headers['content-length']);
      if (Number.isFinite(expect) && expect !== size) return fail(httpError(400, 'The upload was cut short. Try again.'));
      try {
        await fsp.rename(tmp, path.join(destDir, final)); // replaces the empty reservation
        done = true;
        resolve({ name: final, size, sha256: hash.digest('hex') });
      } catch (e) { fail(e); }
    });
    req.pipe(out);
  });
}

export async function upload(req, rootId, rel, name) {
  const root = rootById(rootId); writable(root);
  const dir = resolveIn(root, rel);
  const r = await receive(req, dir, cleanName(name));
  return { ok: true, name: r.name, size: r.size };
}

// ---------- phone backup ----------

const safeSeg = (s) => String(s || 'device').replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 60) || 'device';

/** Which of these files (identified by the phone's own fingerprint) has this device not backed up yet? */
export function backupMissing(device, files) {
  const has = db.prepare('SELECT 1 FROM backup_index WHERE device = ? AND key = ?');
  return files.filter((f) => !has.get(device, String(f.key))).map((f) => f.key);
}

export async function backupStore(req, device, { key, name, modified }) {
  if (!key) throw httpError(400, 'Missing file key.');
  const existing = db.prepare('SELECT path FROM backup_index WHERE device = ? AND key = ?').get(device, key);
  if (existing && fs.existsSync(existing.path)) { req.resume(); return { ok: true, skipped: true }; }
  const when = Number(modified) > 0 ? new Date(Number(modified)) : new Date();
  const dir = path.join(BACKUP_DIR, safeSeg(device), `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}`);
  await fsp.mkdir(dir, { recursive: true });
  const r = await receive(req, dir, cleanName(String(name || 'file').replace(BAD_NAME, '_')));
  const dupe = db.prepare('SELECT path FROM backup_index WHERE sha256 = ? AND size = ? LIMIT 1').get(r.sha256, r.size);
  const finalPath = path.join(dir, r.name);
  let kept = finalPath;
  if (dupe && fs.existsSync(dupe.path) && dupe.path !== finalPath) { await fsp.rm(finalPath, { force: true }); kept = dupe.path; } // same bytes already stored
  if (Number(modified) > 0 && kept === finalPath) { try { await fsp.utimes(finalPath, when, when); } catch {} }
  db.prepare('INSERT OR REPLACE INTO backup_index VALUES (?, ?, ?, ?, ?, ?)').run(device, key, kept, r.size, r.sha256, Date.now());
  return { ok: true, size: r.size, duplicate: kept !== finalPath };
}

export function backupSummary() {
  return db.prepare('SELECT device, COUNT(*) files, SUM(size) bytes, MAX(ts) last FROM backup_index GROUP BY device ORDER BY last DESC').all();
}
