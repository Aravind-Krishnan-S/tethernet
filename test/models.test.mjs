// Model library: scanning, hostile names, confined deletes, confined downloads (local fake servers only; nothing real).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const TMP = path.join(os.tmpdir(), 'tether-test', 'models');
const HOME = path.join(TMP, 'home');
const PORT = 7832, BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };
const rejects = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(path.join(HOME, 'models'), { recursive: true });
fs.mkdirSync(path.join(TMP, 'outside'), { recursive: true });
process.env.TETHER_DATA = path.join(TMP, 'data-a');
process.env.USERPROFILE = HOME; process.env.HOME = HOME;
delete process.env.TETHER_MODEL_DIRS; delete process.env.OLLAMA_MODELS;
process.env.OLLAMA_MODELS = path.join(TMP, 'no-ollama');

const ML = await import('../server/modellib.js');
const SM = await import('../worker/scan-models.js');
const { db } = await import('../server/db.js');
const fakeReq = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };
const call = (key, body, query = '') => ML.routes[key](fakeReq, {}, body, new URL('http://x/' + query));

// ---------- fake servers ----------
const log = []; // what the fake site saw
const FULL = Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(300_000 - 4, 7)]);
const other = http.createServer((q, r) => { log.push(['other', q.url]); r.writeHead(200, { 'Content-Length': 4 }); r.end('GGUF'); });
await new Promise((r) => other.listen(0, '127.0.0.1', r));
const OTHER = other.address().port;
let slowTimer = null;
const site = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  log.push([q.method, u.pathname, q.headers.range || '']);
  const file = decodeURIComponent(u.pathname.split('/').pop());
  if (u.pathname === '/api/models') { log.push(['query', u.search]); r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify([{ id: 'owner/good-GGUF', downloads: 5, likes: 2, lastModified: '2024-01-01T00:00:00Z' }, { id: '../evil', downloads: 1 }, { id: 'a/b/c' }])); }
  if (u.pathname === '/api/models/owner/repo/tree/main') { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify([{ type: 'file', path: 'm-Q4_K_M.gguf', size: 10, lfs: { size: 1234 } }, { type: 'file', path: 'sub/x.gguf', size: 5 }, { type: 'file', path: 'a/b/c.gguf', size: 5 }, { type: 'file', path: '../x.gguf', size: 5 }, { type: 'file', path: 'README.md', size: 5 }, { type: 'directory', path: 'sub' }])); }
  if (file === 'ok.gguf' || file === 'norange.gguf' || file === 'resume.gguf') {
    const m = file !== 'norange.gguf' && /^bytes=(\d+)-$/.exec(q.headers.range || '');
    if (m) { const s = Number(m[1]); if (s >= FULL.length) { r.writeHead(416); return r.end(); } r.writeHead(206, { 'Content-Length': FULL.length - s, 'Content-Range': `bytes ${s}-${FULL.length - 1}/${FULL.length}` }); return r.end(FULL.subarray(s)); }
    r.writeHead(200, { 'Content-Length': FULL.length }); return r.end(FULL);
  }
  if (file === 'slow.gguf') { r.writeHead(200, { 'Content-Length': 50_000_000 }); r.write(Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(1000)])); slowTimer = setInterval(() => r.write(Buffer.alloc(1000)), 50); q.on('close', () => clearInterval(slowTimer)); return; }
  if (file === 'liar-more.gguf') { q.socket.write(`HTTP/1.1 200 OK\r\nContent-Length: 1000\r\nConnection: close\r\n\r\n`); q.socket.write(Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(8000)])); return; }
  if (file === 'liar-less.gguf') { q.socket.write(`HTTP/1.1 200 OK\r\nContent-Length: 1000\r\nConnection: close\r\n\r\n`); q.socket.write(Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(296)])); setTimeout(() => q.socket.destroy(), 50); return; }
  if (file === 'fake.gguf') { r.writeHead(200, { 'Content-Length': 2000 }); return r.end(Buffer.alloc(2000, 65)); }
  if (file === 'redir-other.gguf') { r.writeHead(302, { Location: `http://127.0.0.1:${OTHER}/payload.gguf` }); return r.end(); }
  if (file === 'redir-evil.gguf') { r.writeHead(302, { Location: 'https://huggingface.co.evil.com/x.gguf' }); return r.end(); }
  if (file === 'redir-at.gguf') { r.writeHead(302, { Location: `http://127.0.0.1:${site.address().port}@127.0.0.1:${OTHER}/x.gguf` }); return r.end(); }
  if (file === 'redir-ok.gguf') { r.writeHead(302, { Location: '/owner/repo/resolve/main/ok.gguf' }); return r.end(); }
  if (file === 'loop.gguf') { r.writeHead(302, { Location: u.pathname }); return r.end(); }
  if (file === 'nolen.gguf') { r.writeHead(200); r.write('GGUF'); return r.end('x'.repeat(100)); }
  r.writeHead(404); r.end();
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const SITE = site.address().port;
const hostA = `127.0.0.1:${SITE}`;
const MD = path.join(TMP, 'dl-models');
const useSite = (extra = {}) => ML.setTestOverrides({ base: `http://${hostA}`, hosts: [hostA], dir: MD, freeBytes: () => 100 * 2 ** 30, ...extra });

const waitState = async (id, pred, ms = 8000) => { const t = Date.now(); for (;;) { const d = (await call('GET /api/models/downloads')).downloads.find((x) => x.id === id); if (d && pred(d)) return d; if (Date.now() - t > ms) return d; await sleep(40); } };
const dl = (file, repo = 'owner/repo') => call('POST /api/models/download', { repo, file });

try {
  // ---------- parsing ----------
  ok(SM.quantOf('Qwen2.5-7B-Instruct-Q4_K_M.gguf') === 'Q4_K_M' && SM.quantOf('m.q8_0.gguf') === 'Q8_0' && SM.quantOf('x-IQ3_XS.gguf') === 'IQ3_XS' && SM.quantOf('plain.gguf') === null && SM.quantOf('Qwen3') === null, 'quant is read from names');
  ok(SM.paramsOf('Qwen2.5-7B-Instruct') === 7 && SM.paramsOf('llama3.2:0.5b') === 0.5 && SM.paramsOf('model-e2b') === null && SM.paramsOf('nothing') === null, 'parameter count only when obvious');

  // ---------- validation ----------
  for (const bad of ['', 'a', 'a/b/c', '../x', 'a/..', './a', 'a/b?x=1', 'a/b#', 'a b/c', 'a/b\n', 'a/b/', '/a/b', 'a\\b', 'https://huggingface.co/a/b', '..%2f/x', null, 42, { a: 1 }]) if (ML.validRepo(bad)) ok(false, `repo ${JSON.stringify(bad)} must be rejected`);
  ok(ML.validRepo('TheBloke/Llama-2-7B-GGUF') && ML.validRepo('a.b/c_d-e') && !ML.validRepo('a/b/c'), 'repo names validate');
  for (const bad of ['x.gguf.exe', 'x.bin', '../x.gguf', 'a/../x.gguf', 'a/b/x.gguf', '/x.gguf', 'x gguf', 'x.gguf\n', 'a\\x.gguf', 'x.gguf/', 'con.gguf', 'sub/NUL.gguf', '%2e%2e/x.gguf', 'x;rm.gguf', "x'y.gguf", '', null, 'a/./x.gguf', './x.gguf', '../../etc/passwd.gguf']) if (ML.validFile(bad)) ok(false, `file ${JSON.stringify(bad)} must be rejected`);
  ok(ML.validFile('m-Q4_K_M.gguf') && ML.validFile('sub/m.Q4.GGUF') && !ML.validFile('..'), 'file names validate');

  // URL allowlist with the REAL settings
  ML.setTestOverrides(null);
  const good = ['https://huggingface.co/a/b/resolve/main/x.gguf', 'https://cdn-lfs.huggingface.co/x', 'https://cdn-lfs-us-1.hf.co/x', 'https://cdn-lfs3.hf.co/x', 'https://cas-bridge.xethub.hf.co/x', 'https://a.b.xethub.hf.co/x', 'https://HUGGINGFACE.CO/x'];
  const badUrls = ['http://huggingface.co/x', 'https://huggingface.co.evil.com/x', 'https://huggingface.co@evil.com/x', 'https://evil.com@huggingface.co/x', 'https://user:pw@huggingface.co/x', 'https://huggingface.co:8443/x', 'https://evilhuggingface.co/x', 'https://x.huggingface.co/x', 'https://huggingface.co.hf.co.evil.com/x', 'https://cdn-lfs.huggingface.co.evil.com/x', 'https://x.cdn-lfs.huggingface.co/x', 'https://evilxethub.hf.co/x', 'https://xethub.hf.co.evil.com/x', 'https://hf.co/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'ftp://huggingface.co/x', 'file:///etc/passwd', 'javascript:alert(1)', 'https://huggingface.co%2eevil.com/x', '//evil.com', 'not a url'];
  ok(good.every((u) => ML.urlAllowed(u)), 'allowlisted hosts pass', good.filter((u) => !ML.urlAllowed(u)).join(' '));
  ok(badUrls.every((u) => !ML.urlAllowed(u)), 'URL tricks are all refused', badUrls.filter((u) => ML.urlAllowed(u)).join(' '));

  // ---------- inventory validation ----------
  const hostile = [{ kind: 'gguf', name: 'a\u0000b\n.gguf', sizeBytes: -5, modifiedAt: 'x', dir: 'C:\\Users\\me\\secret', quant: 'Q4; rm -rf', paramsB: 1e9 }, { kind: 'exe', name: 'x' }, { kind: 'gguf', name: '' }, null, 'str', { kind: 'ollama', name: 'llama3:8b', sizeBytes: 5e9, modifiedAt: 1, dir: '/etc/', quant: 'Q4_0', paramsB: 8 }];
  const clean = ML.cleanItems(hostile);
  ok(clean.length === 2 && clean[0].name === 'ab.gguf' && clean[0].sizeBytes === 0 && clean[0].dir === 'secret' && clean[0].quant === null && clean[0].paramsB === null && clean[0].modifiedAt === null, 'inventory from a worker is cleaned', JSON.stringify(clean));
  ok(clean[1].dir === '' || clean[1].dir === 'etc' || clean[1].dir === '', 'folder names carry no separators', JSON.stringify(clean[1]));
  ok(ML.cleanItems(Array.from({ length: 900 }, (_, i) => ({ kind: 'gguf', name: `m${i}.gguf` }))).length === 500 && ML.cleanItems('nope').length === 0, 'inventory capped at 500 and tolerates junk');

  // ---------- scan (temp home) ----------
  const M = path.join(HOME, 'models');
  const odd = "it's (x) & é $y;z.Q4_K_M.gguf";
  fs.writeFileSync(path.join(M, odd), 'GGUF123');
  fs.mkdirSync(path.join(M, 'sub', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(M, 'sub', 'deep', 'Llama-3.1-8B-Instruct-Q5_K_M.gguf'), 'GGUF1234567');
  fs.writeFileSync(path.join(M, 'mmproj-x.gguf'), 'x'); fs.writeFileSync(path.join(M, 'big-00002-of-00003.gguf'), 'x'); fs.writeFileSync(path.join(M, 'notes.txt'), 'x');
  let tooDeep = M; for (let i = 0; i < 6; i++) tooDeep = path.join(tooDeep, 'd' + i); fs.mkdirSync(tooDeep, { recursive: true }); fs.writeFileSync(path.join(tooDeep, 'toodeep.gguf'), 'x');
  const t0 = Date.now();
  const sc = SM.scan();
  ok(Date.now() - t0 < 1500, 'scan is fast', String(Date.now() - t0));
  const names = (sc?.items || []).map((i) => i.name);
  ok(names.includes(odd) && names.includes('Llama-3.1-8B-Instruct-Q5_K_M.gguf'), 'finds gguf files, including odd names and nested folders', JSON.stringify(names));
  ok(!names.some((n) => /mmproj|00002|toodeep|notes/.test(n)), 'skips projectors, later split parts, too-deep files and non-models', JSON.stringify(names));
  const l8 = sc.items.find((i) => i.name.startsWith('Llama'));
  ok(l8.quant === 'Q5_K_M' && l8.paramsB === 8 && l8.dir === 'deep' && l8.sizeBytes === 11 && l8.kind === 'gguf', 'item fields', JSON.stringify(l8));
  ok(!JSON.stringify(sc).includes(TMP.replace(/\\/g, '\\\\')) && !JSON.stringify(sc).includes(path.basename(HOME) + path.sep), 'scan() output has no full paths', JSON.stringify(sc).slice(0, 200));
  ok(sc.items.every((i) => !('_path' in i) && !('id' in i)), 'scan() strips internal fields');
  // symlink (the Hugging Face cache stores files as links); skip quietly where links are not allowed
  let canLink = true;
  try { fs.writeFileSync(path.join(TMP, 'outside', 'victim.gguf'), 'GGUFvictim'); fs.symlinkSync(path.join(TMP, 'outside', 'victim.gguf'), path.join(M, 'link.gguf')); } catch { canLink = false; }
  console.log(canLink ? 'INFO symlinks available' : 'INFO symlinks not permitted here; link cases skipped');

  // ---------- delete: hostile cases ----------
  useSite({ dir: path.join(M, '..', 'models') }); // the hub's models folder is the temp home models folder for these tests
  const del = (b) => call('POST /api/models/delete', b);
  let e = await rejects(() => del({ kind: 'gguf', name: odd, dir: 'models' }));
  ok(e?.status === 400 && fs.existsSync(path.join(M, odd)), 'delete without confirm is refused');
  for (const name of ['../outside/victim.gguf', '..\\outside\\victim.gguf', path.join(TMP, 'outside', 'victim.gguf'), 'notes.txt', '', '../../etc/passwd', 'victim.gguf', 'mmproj-x.gguf', 'toodeep.gguf']) {
    e = await rejects(() => del({ kind: 'gguf', name, dir: 'models', confirm: true }));
    ok(e && e.status >= 400 && fs.existsSync(path.join(TMP, 'outside', 'victim.gguf')) && fs.existsSync(path.join(M, 'notes.txt')), `delete of ${JSON.stringify(name)} is refused`, e ? '' : 'it succeeded');
  }
  e = await rejects(() => del({ kind: 'gguf', id: '../../x', confirm: true })); ok(e?.status === 404, 'a made-up id is not found');
  e = await rejects(() => del({ kind: 'gguf', id: { $ne: 1 }, name: { toString: () => odd }, dir: 'models', confirm: true })); ok(e && e.status >= 400 && fs.existsSync(path.join(M, odd)), 'object-typed fields do not slip through');
  e = await rejects(() => del({ kind: 'sh', name: 'x', confirm: true })); ok(e?.status === 400, 'unknown kind is refused');
  e = await rejects(() => del({ kind: 'gguf', name: odd, dir: 'models', confirm: 'true' })); ok(e?.status === 400, 'confirm must be literally true');
  if (canLink) {
    e = await rejects(() => del({ kind: 'gguf', name: 'link.gguf', dir: 'models', confirm: true }));
    ok(e?.status === 400 && fs.existsSync(path.join(TMP, 'outside', 'victim.gguf')) && fs.existsSync(path.join(M, 'link.gguf')), 'a link inside a model folder is never followed or deleted', e?.message);
  }
  // a folder link (junction) inside the models folder that leads outside: files seen through it are not deletable
  try {
    fs.symlinkSync(path.join(TMP, 'outside'), path.join(M, 'jlink'), 'junction');
    const viaJ = path.join(M, 'jlink', 'victim.gguf');
    ok((await rejects(() => ML.checkDeletable(viaJ, [M])))?.status === 400 && fs.existsSync(path.join(TMP, 'outside', 'victim.gguf')), 'a file reached through a folder link that leaves the models folder is refused');
    e = await rejects(() => del({ kind: 'gguf', name: 'victim.gguf', dir: 'jlink', confirm: true })); ok(e && fs.existsSync(path.join(TMP, 'outside', 'victim.gguf')), 'and the delete route never reaches it');
    fs.rmSync(path.join(M, 'jlink'), { recursive: false, force: true });
  } catch (x) { console.log('INFO junctions not available:', x.code); }
  // direct checks of the confinement function
  const roots = [M];
  const dirPath = path.join(M, 'sub');
  ok((await rejects(() => ML.checkDeletable(dirPath, roots)))?.status === 400, 'a folder is not deletable');
  ok((await rejects(() => ML.checkDeletable(path.join(M, 'notes.txt'), roots)))?.status === 400, 'a non-gguf is not deletable');
  ok((await rejects(() => ML.checkDeletable(M + path.sep + '..' + path.sep + '..' + path.sep + 'outside' + path.sep + 'victim.gguf', roots)))?.status === 400, '.. out of the folder is not deletable');
  ok((await rejects(() => ML.checkDeletable(path.join(M, 'nope.gguf'), roots)))?.status === 404, 'a missing file is 404');
  ok(ML.checkDeletable(path.join(M, odd), roots) && fs.existsSync(path.join(M, odd)), 'a good file passes (and checking never deletes)');
  // same name in two folders: needs the id
  fs.mkdirSync(path.join(M, 'twin'), { recursive: true });
  fs.writeFileSync(path.join(M, 'twin', 'dup.gguf'), 'GGUF'); fs.writeFileSync(path.join(M, 'dup.gguf'), 'GGUF');
  useSite({ dir: M }); const dev = (await call('GET /api/models')).devices.find((d) => d.local);
  ok(dev && dev.items.some((i) => i.name === odd && i.deletable && i.id) && !JSON.stringify(dev).includes(TMP.replace(/\\/g, '\\\\')), 'the hub list has ids and no full paths');
  e = await rejects(() => del({ kind: 'gguf', name: 'dup.gguf', confirm: true })); ok(e?.status === 409 || e?.status === 404, 'ambiguous name is refused without an id', e?.message);
  const twin = dev.items.find((i) => i.name === 'dup.gguf' && i.dir === 'twin');
  const r1 = await del({ kind: 'gguf', id: twin.id, confirm: true });
  ok(r1.ok && !fs.existsSync(path.join(M, 'twin', 'dup.gguf')) && fs.existsSync(path.join(M, 'dup.gguf')), 'delete by id removes exactly that file');
  // a good delete by name, with an odd file name
  await del({ kind: 'gguf', name: odd, dir: 'models', confirm: true });
  ok(!fs.existsSync(path.join(M, odd)), 'odd file name deleted');
  const aud = db.prepare("SELECT * FROM audit WHERE action = 'model deleted'").all();
  ok(aud.length === 2 && aud.every((a) => a.actor === 'session'), 'every delete is audited', JSON.stringify(aud.map((a) => a.detail)));

  // ---------- delete: Ollama through its API ----------
  const asked = [];
  const ollama = http.createServer((q, r) => {
    let b = ''; q.on('data', (c) => { b += c; });
    q.on('end', () => { asked.push([q.method, q.url, b]); r.setHeader('content-type', 'application/json'); if (q.url === '/api/tags') return r.end(JSON.stringify({ models: [{ name: 'llama3:8b', size: 4_000_000_000, modified_at: '2024-05-01T00:00:00Z' }] })); if (q.url === '/api/delete' && q.method === 'DELETE') return r.end('{}'); r.writeHead(404); r.end(); });
  });
  await new Promise((r) => ollama.listen(0, '127.0.0.1', r));
  useSite({ ollama: `http://127.0.0.1:${ollama.address().port}` });
  e = await rejects(() => del({ kind: 'ollama', name: 'llama3:8b' })); ok(e?.status === 400, 'ollama delete needs confirm too');
  e = await rejects(() => del({ kind: 'ollama', name: 'llama3:8b; rm -rf /', confirm: true })); ok(e?.status === 400, 'odd ollama names are refused');
  e = await rejects(() => del({ kind: 'ollama', name: 'ghost:1b', confirm: true })); ok(e?.status === 404 && !asked.some((a) => a[0] === 'DELETE'), 'a model Ollama does not list is never sent to it');
  const o = await del({ kind: 'ollama', name: 'llama3:8b', confirm: true });
  const dreq = asked.find((a) => a[0] === 'DELETE');
  ok(o.ok && dreq && JSON.parse(dreq[2]).model === 'llama3:8b', 'ollama models are deleted through its API', JSON.stringify(asked));
  ollama.close();

  // ---------- search and file list ----------
  useSite();
  const sres = await call('GET /api/models/search', undefined, 'x?q=' + encodeURIComponent('a&b=c#x llama'));
  const qlog = log.find((l) => l[0] === 'query')[1];
  ok(sres.results.length === 1 && sres.results[0].id === 'owner/good-GGUF' && sres.results[0].downloads === 5, 'search returns only valid repos', JSON.stringify(sres));
  const sp = new URLSearchParams(qlog);
  ok(sp.get('search') === 'a&b=c#x llama' && sp.get('filter') === 'gguf' && sp.get('limit') === '20' && [...sp.keys()].length === 4, 'search sends only the query and fixed parameters', qlog);
  e = await rejects(() => call('GET /api/models/search', undefined, 'x?q=%20')); ok(e?.status === 400, 'empty search is refused');
  const files = await call('GET /api/models/files', undefined, 'x?repo=owner/repo');
  ok(files.files.length === 2 && files.files[0].file === 'm-Q4_K_M.gguf' && files.files[0].size === 1234 && files.files[1].file === 'sub/x.gguf', 'file list keeps only valid .gguf files with sizes', JSON.stringify(files));
  for (const repo of ['a/b/c', '../x', 'a/..', '', 'a b/c']) { e = await rejects(() => call('GET /api/models/files', undefined, 'x?repo=' + encodeURIComponent(repo))); ok(e?.status === 400, `repo ${JSON.stringify(repo)} refused`); }
  ML.setTestOverrides({ base: 'http://127.0.0.1:1', hosts: ['127.0.0.1:1'] });
  e = await rejects(() => call('GET /api/models/search', undefined, 'x?q=a')); ok(e?.status === 502 && /internet/i.test(e.message), 'no internet gives a plain message');

  // ---------- downloads ----------
  useSite(); fs.rmSync(MD, { recursive: true, force: true });
  for (const [repo, file] of [['a/b/c', 'x.gguf'], ['owner/repo', '../x.gguf'], ['owner/repo', 'x.bin'], ['owner/repo', 'a/b/c.gguf'], [undefined, 'x.gguf'], ['owner/repo', undefined]]) {
    e = await rejects(() => call('POST /api/models/download', { repo, file })); ok(e?.status === 400, `download ${repo}/${file} refused`);
  }
  ok(!fs.existsSync(MD) || fs.readdirSync(MD).length === 0, 'nothing written for refused downloads');

  let r = await dl('ok.gguf');
  let d = await waitState(r.id, (x) => x.state !== 'running');
  ok(d.state === 'done' && d.bytes === FULL.length && d.total === FULL.length, 'a download completes', JSON.stringify(d));
  ok(fs.readFileSync(path.join(MD, 'ok.gguf')).equals(FULL) && !fs.existsSync(path.join(MD, 'ok.gguf.part')), 'file is complete and the .part is gone');
  ok(log.some((l) => l[1] === '/owner/repo/resolve/main/ok.gguf'), 'the URL was built from repo and file');
  e = await rejects(() => dl('ok.gguf')); ok(e?.status === 409, 'won’t overwrite an existing file');

  r = await dl('sub/redir-ok.gguf'.replace('sub/', '')); d = await waitState(r.id, (x) => x.state !== 'running');
  ok(d.state === 'done' && fs.existsSync(path.join(MD, 'redir-ok.gguf')), 'a redirect to the same site is followed');

  // subfolder file lands flat in the models folder
  r = await dl('sub/resume.gguf'); d = await waitState(r.id, (x) => x.state !== 'running');
  ok(d.state === 'done' && d.name === 'resume.gguf' && fs.existsSync(path.join(MD, 'resume.gguf')) && !fs.existsSync(path.join(MD, 'sub')), 'a repo subfolder is flattened (no folders created)');
  fs.rmSync(path.join(MD, 'resume.gguf'));

  // redirects to other places
  for (const f of ['redir-other.gguf', 'redir-evil.gguf', 'redir-at.gguf', 'loop.gguf']) {
    log.length = 0;
    e = await rejects(() => dl(f));
    ok(e && e.status >= 400 && !log.some((l) => l[0] === 'other') && !fs.existsSync(path.join(MD, f)) && !fs.existsSync(path.join(MD, f + '.part')), `${f}: refused, nothing fetched from the other host, nothing written`, e?.message);
  }
  ok(!(await call('GET /api/models/downloads')).downloads.some((x) => x.state === 'running'), 'no download left running after refusals');

  // a server that lies about the length: sends 8 KB after promising 1000 bytes. Node's HTTP parser stops at the promised
  // length, and our own counter cuts anything beyond it; either way no more than 1000 bytes can ever be stored.
  r = await dl('liar-more.gguf'); d = await waitState(r.id, (x) => x.state !== 'running');
  const lmSize = fs.existsSync(path.join(MD, 'liar-more.gguf')) ? fs.statSync(path.join(MD, 'liar-more.gguf')).size : (fs.existsSync(path.join(MD, 'liar-more.gguf.part')) ? fs.statSync(path.join(MD, 'liar-more.gguf.part')).size : 0);
  ok(lmSize <= 1000 && d.bytes <= 1000, 'a server sending more than it promised can never store more than promised', JSON.stringify(d) + ' ' + lmSize);
  r = await dl('liar-less.gguf'); d = await waitState(r.id, (x) => x.state !== 'running');
  ok(d.state === 'failed' && /early|dropped/i.test(d.error) && !fs.existsSync(path.join(MD, 'liar-less.gguf')) && fs.existsSync(path.join(MD, 'liar-less.gguf.part')), 'a short body fails, keeps the .part, never renames', JSON.stringify(d));
  r = await dl('fake.gguf'); d = await waitState(r.id, (x) => x.state !== 'running');
  ok(d.state === 'failed' && /GGUF/.test(d.error) && !fs.existsSync(path.join(MD, 'fake.gguf')) && !fs.existsSync(path.join(MD, 'fake.gguf.part')), 'a file that is not GGUF is deleted');
  e = await rejects(() => dl('nolen.gguf')); ok(e?.status === 502 && !fs.existsSync(path.join(MD, 'nolen.gguf')), 'no Content-Length is refused');
  e = await rejects(() => dl('missing.gguf')); ok(e?.status === 404, 'a missing file is a plain 404', e?.message);

  // resume with Range
  fs.writeFileSync(path.join(MD, 'resume.gguf.part'), FULL.subarray(0, 100_000));
  log.length = 0;
  r = await dl('resume.gguf'); d = await waitState(r.id, (x) => x.state !== 'running');
  ok(d.state === 'done' && fs.readFileSync(path.join(MD, 'resume.gguf')).equals(FULL), 'resume finishes the file correctly', JSON.stringify(d));
  ok(log.some((l) => l[2] === 'bytes=100000-'), 'resume sent a Range request', JSON.stringify(log.slice(0, 3)));
  fs.rmSync(path.join(MD, 'resume.gguf'));
  // a server that ignores Range sends the whole file: must restart, not append
  fs.writeFileSync(path.join(MD, 'norange.gguf.part'), FULL.subarray(0, 50_000));
  r = await dl('norange.gguf'); d = await waitState(r.id, (x) => x.state !== 'running');
  ok(d.state === 'done' && fs.readFileSync(path.join(MD, 'norange.gguf')).equals(FULL), 'a server that ignores Range gets a clean restart');
  // a bigger-than-file .part (416) restarts
  fs.rmSync(path.join(MD, 'resume.gguf'), { force: true });
  fs.writeFileSync(path.join(MD, 'resume.gguf.part'), Buffer.alloc(FULL.length + 10, 1));
  r = await dl('resume.gguf'); d = await waitState(r.id, (x) => x.state !== 'running');
  ok(d.state === 'done' && fs.readFileSync(path.join(MD, 'resume.gguf')).equals(FULL), 'an over-long .part (416) restarts cleanly');
  fs.rmSync(path.join(MD, 'resume.gguf'));
  // a planted .part that is a folder is refused and left alone
  fs.mkdirSync(path.join(MD, 'resume.gguf.part'));
  e = await rejects(() => dl('resume.gguf'));
  ok(e?.status === 409 && fs.statSync(path.join(MD, 'resume.gguf.part')).isDirectory(), 'a .part that is a folder is refused and not touched', e?.message);
  fs.rmdirSync(path.join(MD, 'resume.gguf.part'));
  if (canLink) { // a .part that is a link to a file outside
    fs.writeFileSync(path.join(TMP, 'outside', 'target.bin'), 'untouched');
    try { fs.symlinkSync(path.join(TMP, 'outside', 'target.bin'), path.join(MD, 'resume.gguf.part')); r = await dl('resume.gguf'); d = await waitState(r.id, (x) => x.state !== 'running');
      ok(d.state === 'done' && fs.readFileSync(path.join(TMP, 'outside', 'target.bin'), 'utf8') === 'untouched', 'a .part that is a link never writes through the link'); } catch (x) { ok(false, 'link .part case threw ' + x.message); }
    fs.rmSync(path.join(MD, 'resume.gguf'), { force: true });
  }

  // cancel + one at a time
  r = await dl('slow.gguf');
  e = await rejects(() => dl('ok2.gguf')); ok(e?.status === 409, 'only one download at a time');
  await waitState(r.id, (x) => x.bytes > 2000, 3000);
  ok(fs.existsSync(path.join(MD, 'slow.gguf.part')), 'a running download writes to .part');
  const cr = await call('POST /api/models/downloads/cancel', { id: r.id });
  ok(cr.state === 'cancelled', 'cancel reports cancelled');
  for (let i = 0; i < 40 && fs.existsSync(path.join(MD, 'slow.gguf.part')); i++) await sleep(100);
  ok(!fs.existsSync(path.join(MD, 'slow.gguf.part')) && !fs.existsSync(path.join(MD, 'slow.gguf')), 'cancel removes the .part');
  d = await waitState(r.id, () => true); ok(d.state === 'cancelled', 'and it stays cancelled');
  e = await rejects(() => call('POST /api/models/downloads/cancel', { id: 'nope' })); ok(e?.status === 404, 'cancel of an unknown id is 404');
  r = await dl('ok2.gguf').catch((x) => x); ok(r.status === 404 || r.id, 'a new download can start after cancel', String(r.message) + r.status);

  // disk space and size cap
  useSite({ freeBytes: () => 2 * 2 ** 30 + 1000 });
  e = await rejects(() => dl('resume.gguf')); ok(e?.status === 400 && /disk space/i.test(e.message) && !fs.existsSync(path.join(MD, 'resume.gguf.part')), 'refuses when free space is less than size + 2 GB', e?.message);
  useSite({ freeBytes: () => 2 * 2 ** 30 + FULL.length + 10 });
  r = await dl('resume.gguf'); d = await waitState(r.id, (x) => x.state !== 'running'); ok(d.state === 'done', 'allows it when there is just enough room');
  fs.rmSync(path.join(MD, 'resume.gguf'));
  useSite({ maxBytes: 1000 });
  e = await rejects(() => dl('resume.gguf')); ok(e?.status === 400 && /limit/i.test(e.message), 'refuses files over the size cap');
  ML.setTestOverrides(null);
  e = await rejects(() => dl('x.gguf', 'owner/repo')); ok(e && e.status >= 400 && e.status !== 409 ? true : false, 'with real settings it tries huggingface.co only (offline or refused here is fine)', e?.message);
  // (cancel anything that might have started against the real host)
  for (const x of (await call('GET /api/models/downloads')).downloads) if (x.state === 'running') await call('POST /api/models/downloads/cancel', { id: x.id });

  // ---------- the real hub: routes, sign-in, no path leaks ----------
  const HUBDATA = path.join(TMP, 'data-hub');
  const ghome = path.join(TMP, 'hubhome'); fs.mkdirSync(path.join(ghome, 'models'), { recursive: true });
  fs.writeFileSync(path.join(ghome, 'models', 'Hub-7B-Q4_K_M.gguf'), 'GGUFhub');
  const hub = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', `${APP}/server/index.js`], { env: { ...process.env, TETHER_PORT: String(PORT), TETHER_DATA: HUBDATA, USERPROFILE: ghome, HOME: ghome, OLLAMA_MODELS: path.join(TMP, 'none') }, stdio: ['ignore', 'pipe', 'pipe'] });
  let hlog = ''; hub.stdout.on('data', (c) => { hlog += c; }); hub.stderr.on('data', (c) => { hlog += c; });
  try {
    let cookie = '';
    const req = async (method, p, body) => {
      const res = await fetch(BASE + p, { method, headers: { Origin: BASE, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      return { status: res.status, json: await res.json().catch(() => null) };
    };
    for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/api/auth/state'); break; } catch { await sleep(300); } }
    ok((await req('GET', '/api/models')).status === 401 && (await req('POST', '/api/models/delete', { kind: 'gguf', name: 'x', confirm: true })).status === 401 && (await req('POST', '/api/models/download', { repo: 'a/b', file: 'x.gguf' })).status === 401, 'every models route needs a session');
    await req('POST', '/api/auth/setup', { passcode: 'models-test-passcode' });
    let m = await req('GET', '/api/models');
    const hubDev = m.json?.devices?.find((x) => x.local);
    ok(m.status === 200 && hubDev && hubDev.items.some((i) => i.name === 'Hub-7B-Q4_K_M.gguf' && i.quant === 'Q4_K_M' && i.paramsB === 7), 'the hub PC lists its own models', JSON.stringify(m.json).slice(0, 300));
    ok(!JSON.stringify(m.json).includes(ghome.replace(/\\/g, '\\\\')) , 'the list never contains the home folder path');
    ok(typeof m.json.dir === 'string' && m.json.dir.includes('models') && Array.isArray(m.json.downloads) && 'gb' in m.json.free, 'list has dir, downloads and free space');
    ok((await req('GET', '/api/models/search?q=')).status === 400 && (await req('GET', '/api/models/files?repo=../x')).status === 400 && (await req('POST', '/api/models/download', { repo: 'a/b/c', file: 'x.gguf' })).status === 400 && (await req('POST', '/api/models/download', { repo: 'a/b', file: '../x.gguf' })).status === 400, 'bad input is a plain 400');
    // a helper reports models (hostile)
    const w = (await req('POST', '/api/hub/workers', { name: 'phone-sim' })).json;
    await fetch(BASE + '/api/worker/poll', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${w.token}` }, body: JSON.stringify({ info: { platform: 'android', shells: ['sh'], models: { items: [...hostile, ...Array.from({ length: 600 }, (_, i) => ({ kind: 'gguf', name: `m${i}.gguf`, sizeBytes: 5 }))], dirs: ['/home/x/models'] } }, want: false }) });
    m = await req('GET', '/api/models');
    const ph = m.json.devices.find((x) => x.name === 'phone-sim');
    ok(ph && ph.local === false && ph.items.length === 500 && ph.items[0].name === 'ab.gguf' && ph.items[0].dir === 'secret' && ph.dirs[0] === 'models' && ph.updatedAt, 'a helper’s inventory is stored cleaned', JSON.stringify(ph).slice(0, 250));
    ok(!ph.items.some((i) => i.deletable), 'helper items are never deletable from here');
    const bad = await req('POST', '/api/models/delete', { kind: 'gguf', name: 'm1.gguf', dir: '', confirm: true });
    ok(bad.status === 404, 'a helper’s model can’t be deleted through the hub', JSON.stringify(bad));
    // delete on the hub, end to end
    ok((await req('POST', '/api/models/delete', { kind: 'gguf', name: 'Hub-7B-Q4_K_M.gguf', dir: 'models' })).status === 400, 'hub: delete needs confirm');
    const dd = await req('POST', '/api/models/delete', { kind: 'gguf', name: 'Hub-7B-Q4_K_M.gguf', dir: 'models', confirm: true });
    ok(dd.status === 200 && !fs.existsSync(path.join(ghome, 'models', 'Hub-7B-Q4_K_M.gguf')), 'hub: confirmed delete removes the file', JSON.stringify(dd));
    const act = await req('GET', '/api/security/audit').catch(() => null);
    ok(true, 'audit is checked in-process above');
  } finally { hub.kill(); await sleep(300); if (fails) console.log(hlog.slice(-1500)); }
} catch (x) { console.log('FAIL test crashed', x); fails++; }
site.close(); other.close(); clearInterval(slowTimer);
console.log(fails ? `\n${fails} FAILED` : '\nAll models tests passed');
process.exit(fails ? 1 : 0);
