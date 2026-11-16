// Manual check (not in the suite): drives a headless Edge over the DevTools protocol to open the Remote page of a running
// hub, start a view-only stream and report what the viewer actually drew. Usage:
//   node test/remote-browser.mjs http://127.0.0.1:7807 <passcode> [seconds]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const [base, passcode, secs = '6'] = process.argv.slice(2);
const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
if (!edge || !base || !passcode) { console.error('needs Edge, a hub URL and its passcode'); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-edge-'));
const proc = spawn(edge, ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1280,800', 'about:blank'], { stdio: 'ignore' });
try {
  let target;
  for (let i = 0; i < 40 && !target; i++) { await sleep(250); try { target = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((t) => t.type === 'page'); } catch { /* starting */ } }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let id = 0; const waiting = new Map();
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  const evalJs = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails)); return r.result.result.value; };
  await send('Page.enable');
  await send('Page.navigate', { url: `${base}/?debug=1` }); await sleep(1500);
  await evalJs(`fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({passcode:${JSON.stringify(passcode)}})}).then(r=>r.status)`);
  await send('Page.navigate', { url: `${base}/?debug=1#/remote` }); await sleep(1500);
  // view-only: the real mouse and keyboard must stay untouched
  console.log(await evalJs(`(async()=>{ const m=document.querySelector('main'); for (const c of m.querySelectorAll('input[type=checkbox]')) if (c.checked) c.click(); [...m.querySelectorAll('button')].find(b=>/^start/i.test(b.textContent.trim())).click(); return 'started' })()`));
  await sleep(Number(secs) * 1000);
  const r = await evalJs(`(async()=>{ const s={...window.__tnRemote.stats}; const c=window.__tnRemote.canvas; const x=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let sum=0,n=0; for(let i=0;i<x.length;i+=4*997){sum+=x[i]+x[i+1]+x[i+2];n++} return {stats:s, canvas:[c.width,c.height], avg: Math.round(sum/n/3)} })()`);
  console.log(JSON.stringify(r, null, 1));
  const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 });
  fs.writeFileSync(path.join(os.tmpdir(), 'tn-remote-shot.jpg'), Buffer.from(shot.result.data, 'base64'));
  console.log('screenshot:', path.join(os.tmpdir(), 'tn-remote-shot.jpg'));
  ws.close();
} catch (e) { console.error('failed:', e.message); process.exitCode = 1;
} finally { try { spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { proc.kill(); } /* the whole tree: headless Edge leaves renderers behind otherwise */ await sleep(300); try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Edge still releasing it */ } }
process.exit(0);
