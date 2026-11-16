# Desk panel: build contract

Tethernet's **Desk panel** is PhoneBox's desk panel and touch Control Deck (MIT, © Ersin Koç,
github.com/ersinkoc/phonebox, commit `bd2f6260b45b1bfa5f75ba914a4cb1e2e5120cc4`) adapted to run inside Tethernet:
the panel and editor are served by the hub, and the hub answers the API the PhoneBox agent used to answer.

Reference source (read only, never shipped): `C:\AI_Projects\Tether\tools\phonebox-src`
- panel: `android/app/src/main/assets/www/**`
- editor: `agent/PhoneBox.Agent/settings.html`
- agent API and behaviour: `agent/PhoneBox.Agent/*.cs` (routes in `Program.cs`), catalogue in `widgets.json`/`templates.json`

## Where things live

| Path | What | Owner |
|---|---|---|
| `public/desk/panel/` | the panel (index.html, main.js, widgets/*.js, css, i18n.js) | panel worker |
| `public/desk/editor/` | the layout editor and desk settings (pages, widgets, shortcuts, rules, webhooks, general, Control Deck) | editor worker |
| `server/desk/index.js` | router: `handle(req, res, url, ctx)` for every `/api/desk/*` request | core worker |
| `server/desk/config.js` | the desk config (pages, shortcuts, rules, …) in Tethernet's settings table, with a version counter | core worker |
| `server/desk/core.js` and other `server/desk/*.js` not listed below | state, procs, volume/media endpoints, push/notify/goto, rules, proxy, command widgets, calendar, ping, catalog | core worker |
| `server/desk/native/` | the Windows helper (C# compiled in-process by PowerShell `Add-Type`, JSON lines over stdio) and its Node wrapper `native/index.js` | control-deck worker |
| `server/desk/controls.js`, `server/desk/integrations/*.js` | Control Deck commands and state, OBS, Docker/Podman, Home Assistant, device batteries, Spotify, radio | control-deck worker |
| `server/desk/ai.js` | AI quotas, CodexBar, sessions (`/work`), GitHub, Claude Code approvals | AI worker |
| `server/index.js`, `server/security.js`, `public/js/main.js`, `apps/android/**`, `NOTICE`, `README.md`, `docs/DESK.md` | integration (mounting, CSP, top-bar switch, Android bridge, docs) | lead |

Never edit a file another owner holds. If you need something from another part, use the interfaces below; if they are
not enough, say so in your report instead of editing their files.

## URLs

- Panel: `GET /desk/` (static, `public/desk/panel/index.html`), editor: `GET /desk/editor/`.
- API: `/api/desk/<agent path>`: the PhoneBox agent's `/api/<path>` with the same query parameters, methods and JSON
  shapes, so the panel and editor need only their API base changed (`/agent/api` → `/api/desk`; editor `/api` →
  `/api/desk`).
- Auth: the lead's mount in `server/index.js` lets a request through only with a signed-in Tethernet session
  (cookie; non-GET also same-origin), or for webhook routes (`/push*`, `/notify`, `/goto/*`, `/refresh`) also a
  Tethernet API key (`Authorization: Bearer tk_…`, `ai.authKey`). `ctx = { client, via: 'session'|'key', ip }`.
  Routes the agent kept "local only" (settings writes that store secrets, tests that reach out) require
  `ctx.local` (request from the hub computer itself, `auth.isLocal`).
- Body limit: 1 MB JSON (config with Custom HTML widgets), read by the router.

## Interfaces

### Router (`server/desk/index.js`, core worker)

```js
// every module exports: export const routes = [[method, /^\/path$/, async (req, res, m, url, ctx, body) => result]]
// result: a plain object → JSON 200. A handler that needs another status, headers, a binary or a stream writes res itself.
import { routes as core } from './core.js';
import { routes as controls } from './controls.js';
import { routes as ai } from './ai.js';
export async function handle(req, res, url, ctx) { /* match, read the body (≤1 MB JSON, or raw for push), call, SEND the response; 404 JSON if none */ }
// errors: throw Object.assign(new Error(msg), { status }) and server/index.js answers { error: msg } with that status
export function start() {}  // start monitors (ping, rules, calendar…), called once by server/index.js
export function stop() {}
```

### Config (`server/desk/config.js`, core worker)

```js
export function get()            // the whole config object (PhoneBox config.json shape), defaults merged in
export function version()        // number, bumps on every save (state.cfgVersion)
export function save(next)       // validates, stores (getSetting/setSetting 'desk.config'), bumps version, emits 'change'
export const events              // EventEmitter: 'change'
```

### Events / push (`server/desk/push.js`, core worker)

```js
export function emitEvent(kind, data)   // adds to the event log the panel polls (state.events / evSeq)
export function setValue(key, item)     // pushed values (webhooks, rules)
```

### Native helper (`server/desk/native/index.js`, control-deck worker)

```js
export async function call(method, args = {}, timeoutMs = 4000)   // → result, or throws Error(message)
export const available                                           // false off Windows or if the helper can't start
```

Methods the core worker relies on (control-deck worker must implement on Windows; on other OSes `call` throws and
callers fall back to null):
- `media.snapshot` → PhoneBox `media` object (MediaMonitor.cs shape) or null
- `media.action` `{ action: 'play'|'pause'|'toggle'|'next'|'prev'|'seek', ms? }`
- `media.art` → `{ mime, base64 } | null`
- `audio.snapshot` → PhoneBox `audio` object (AudioControl.cs shape)
- `audio.set` `{ level? (0–100), op?: 'mute'|'unmute'|'toggle'|'up'|'down' }`
- `keys.send` `{ combo }`, `keys.type` `{ text }` (shortcuts and macros)
- `privacy.snapshot` → `{ mic, camera }` in-use flags (PrivacyMonitor.cs)

Everything else the helper offers is the control-deck worker's own business.

### Tethernet modules you may import (read only)

- `../metrics.js`: `latest` (current sample: cpu, mem, gpus, net, disks…), `live`, `systemInfo()`, `topApps()`, `metrics` emitter ('tick')
- `../apps.js`: `listApps()`, `launch(id)`, `closeProcess(pid, force)`, `lockWorkstation()`, `ICON_DIR`
- `../power.js`: `MODES`, `setMode`, `plans`, `setPlan`
- `../db.js`: `db`, `getSetting`, `setSetting`; `../security.js`: `audit(actor, action, detail, ip)`
- `../hub.js`: `workers()` (other devices, for the Computers widget); `../ai.js`: `status()` (shared models)

## Rules for every worker

- Node 22+, ESM, no new npm dependencies (ask the lead in your report if one is unavoidable). Match Tethernet's style:
  small modules, comments say why, user-facing strings in plain English.
- Security: nothing new listens on the network; no command runs unless the signed-in user configured it (shortcut,
  command widget, task); power/kill/ending processes keep PhoneBox's opt-ins and hold-to-confirm; secrets (HA token,
  OBS password, Spotify) are never sent back to the panel; the feed proxy keeps PhoneBox's allowlist
  (`WidgetFeedProxy.cs`). Never weaken `server/security.js`.
- Off Windows or without an integration, return what PhoneBox returns in that case (null / empty / a setup state), never
  throw a 500.
- Tests: add checks under `test/desk*.test.mjs` (your own file, named in your brief) that run without the real
  integrations; register nothing in `test/run.mjs` (the lead does).
- Report: what you built, what you left out and why, files touched, how you tested.
