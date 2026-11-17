// Device-side model inventory. Owner: the "models" worker (see docs/HUB-AI.md).
//
// scan() is called synchronously by tether-worker.js every few minutes. It NEVER throws, never reads file contents
// (names, sizes and dates only), and stops after about 1.2 s. Walks are bounded: depth <= 4, <= 2000 entries per folder.
// What it returns for the network carries folder NAMES only, never a full path.
//
// scanFull() is the same walk for the hub PC itself: items also carry `_path` (full path) and `id`, which the hub uses to
// delete a file it found itself. `_path` never leaves the hub (modellib strips it before sending anything to a browser).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const MAX_DEPTH = 4, MAX_ENTRIES = 2000, MAX_ITEMS = 500, BUDGET_MS = 1200;
let ollamaBase = 'http://127.0.0.1:11434';
/** Tests only: where "Ollama" lives. */
export function setOllamaBase(url) { ollamaBase = url; ollamaTags = null; }
export const getOllamaBase = () => ollamaBase;

// ---------- name parsing ----------

const QUANT = /(?<![A-Za-z0-9])(IQ\d(?:_[A-Z0-9]+)*|Q\d(?:_[A-Z0-9]+)*|BF16|F16|F32)(?![A-Za-z0-9])/i;
const PARAMS = /(?<![A-Za-z0-9.])(\d{1,4}(?:\.\d{1,2})?)[bB](?![A-Za-z0-9])/;

/** "Qwen2.5-7B-Instruct-Q4_K_M.gguf" -> "Q4_K_M" (or null). */
export function quantOf(name) { const m = QUANT.exec(String(name)); return m ? m[1].toUpperCase() : null; }
/** "Qwen2.5-7B-Instruct" -> 7 (or null). Only when obvious. */
export function paramsOf(name) { const m = PARAMS.exec(String(name)); const n = m ? Number(m[1]) : NaN; return Number.isFinite(n) && n > 0 && n < 5000 ? n : null; }

const pathId = (p) => crypto.createHash('sha1').update(p).digest('hex').slice(0, 16);

// ---------- where models live ----------

/** Every folder GGUF files are looked for in. Pass `extra` for folders only the hub knows (its own models folder, user folders). */
export function modelRoots({ home = os.homedir(), extra = [], env = process.env } = {}) {
  const roots = [
    path.join(home, '.cache', 'lm-studio', 'models'), path.join(home, '.lmstudio', 'models'), path.join(home, 'models'),
    path.join(home, 'llama.cpp', 'models'), path.join(home, '.cache', 'huggingface', 'hub'),
    ...String(env.TETHER_MODEL_DIRS || '').split(path.delimiter).map((s) => s.trim()).filter(Boolean),
    ...(env.TETHER_DATA ? [path.join(env.TETHER_DATA, 'models')] : []),
    ...extra,
  ];
  const seen = new Set();
  return roots.map((r) => path.resolve(r)).filter((r) => { const k = process.platform === 'win32' ? r.toLowerCase() : r; if (seen.has(k)) return false; seen.add(k); return true; });
}

const SKIP = /^mmproj/i; // vision projectors are not chat models
const NOT_FIRST_PART = /-0000[2-9]-of-|-000[1-9]\d-of-/; // llama.cpp loads parts 2+ from part 1

function walk(root, deadline, onFile) {
  const stack = [[root, 0]];
  while (stack.length) {
    if (Date.now() > deadline) return;
    const [dir, depth] = stack.pop();
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    if (ents.length > MAX_ENTRIES) ents = ents.slice(0, MAX_ENTRIES);
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < MAX_DEPTH) stack.push([p, depth + 1]); } // symlinked folders are not followed (no loops)
      else if (e.isFile() || e.isSymbolicLink()) onFile(p, e);
    }
  }
}

/** Ollama's own manifests on disk (sync, so scan() can stay sync); the API list is merged in when it has answered. */
function ollamaFromDisk(home, env, deadline) {
  const out = [];
  const base = env.OLLAMA_MODELS || path.join(home, '.ollama', 'models');
  const manifests = path.join(base, 'manifests');
  walk(manifests, deadline, (file, ent) => {
    if (!ent.isFile()) return;
    try {
      const [host, ns, model, tag] = path.relative(manifests, file).split(path.sep);
      if (!tag) return;
      const name = host === 'registry.ollama.ai' && ns === 'library' ? `${model}:${tag}` : `${host}/${ns}/${model}:${tag}`;
      const man = JSON.parse(fs.readFileSync(file, 'utf8')); // a tiny manifest, not model data
      const size = (man.layers || []).reduce((a, l) => a + (Number(l.size) || 0), 0);
      out.push({ kind: 'ollama', name, sizeBytes: size, modifiedAt: fs.statSync(file).mtimeMs });
    } catch { /* skip */ }
  });
  return out;
}

let ollamaTags = null, ollamaAt = 0, ollamaBusy = false;
/** Fire-and-forget refresh of Ollama's /api/tags (the next scan sees it). Never throws. */
function refreshOllama() {
  if (ollamaBusy || Date.now() - ollamaAt < 20_000) return;
  ollamaBusy = true;
  fetch(`${ollamaBase}/api/tags`, { signal: AbortSignal.timeout(1000) }).then((r) => (r.ok ? r.json() : null)).then((j) => {
    ollamaAt = Date.now();
    ollamaTags = j && Array.isArray(j.models) ? j.models.slice(0, 200).map((m) => ({ name: String(m.name || m.model || '').slice(0, 200), size: Number(m.size) || 0, at: Date.parse(m.modified_at) || null })).filter((m) => m.name) : null;
  }).catch(() => { ollamaAt = Date.now(); }).finally(() => { ollamaBusy = false; });
}
/** For the hub's delete: the model names Ollama's API knows. */
export const ollamaNames = () => (ollamaTags || []).map((m) => m.name);
/** Awaitable refresh for the hub (it can wait; the worker cannot). */
export async function refreshOllamaNow() { ollamaAt = 0; refreshOllama(); for (let i = 0; i < 12 && ollamaBusy; i++) await new Promise((r) => setTimeout(r, 100)); }

// ---------- scans ----------

/** Full-path scan for the hub PC. Items have `_path` and `id`. Options exist so tests can point it at temp folders. */
export function scanFull({ home = os.homedir(), extraDirs = [], env = process.env, withOllama = true } = {}) {
  const deadline = Date.now() + BUDGET_MS;
  const items = [], seen = new Set(), dirs = [], roots = modelRoots({ home, extra: extraDirs, env });
  for (const root of roots) {
    let st; try { st = fs.statSync(root); } catch { continue; }
    if (!st.isDirectory()) continue;
    dirs.push(path.basename(root));
    walk(root, deadline, (file, ent) => {
      const base = path.basename(file);
      if (items.length >= MAX_ITEMS || !/\.gguf$/i.test(base) || SKIP.test(base) || NOT_FIRST_PART.test(base) || seen.has(file)) return;
      try {
        const s = fs.statSync(file); // follows a symlink (HF cache keeps files as links) but only reads metadata
        if (!s.isFile()) return;
        seen.add(file);
        const name = base.replace(/\.gguf$/i, '');
        items.push({ kind: 'gguf', name: base, sizeBytes: s.size, modifiedAt: s.mtimeMs, dir: path.basename(path.dirname(file)), quant: quantOf(name), paramsB: paramsOf(name), _path: file, id: pathId(file), _link: ent.isSymbolicLink() });
      } catch { /* skip */ }
    });
  }
  if (withOllama) {
    refreshOllama();
    const disk = ollamaFromDisk(home, env, deadline);
    const names = new Set(disk.map((o) => o.name));
    for (const t of ollamaTags || []) if (!names.has(t.name)) disk.push({ kind: 'ollama', name: t.name, sizeBytes: t.size, modifiedAt: t.at });
    for (const o of disk) if (items.length < MAX_ITEMS) items.push({ ...o, dir: 'Ollama', quant: quantOf(o.name), paramsB: paramsOf(o.name), id: `ollama:${o.name}` });
  }
  return { items, dirs, roots };
}

/** For tether-worker.js: what this device holds, with folder names only. Returns null if nothing was found or anything went wrong. */
export function scan() {
  try {
    const r = scanFull();
    if (!r.items.length && !r.dirs.length) return null;
    return {
      items: r.items.map(({ kind, name, sizeBytes, modifiedAt, dir, quant, paramsB }) => ({ kind, name, sizeBytes, modifiedAt, dir, quant, paramsB })),
      dirs: r.dirs,
    };
  } catch { return null; }
}
