# Graph Report - tether  (2026-11-17)

## Corpus Check
- 172 files · ~239,242 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 30 file(s) not represented in the graph (top: (none) 7, .xml 7, .css 6)

## Summary
- 2855 nodes · 7227 edges · 127 communities (95 shown, 32 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 190 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `c6934d9c`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- main.js
- server/hub.js
- e2e-ai.test.mjs
- server/files.js
- ci.yml
- metrics.js
- server/ai.js
- tether-worker.js
- lib.js
- index.js
- mount
- artlookup.js
- integrations/tasks.js
- mount
- CLAUDE.md
- grid.js
- README.md
- Get-TetherGpus
- fan-helper.ps1
- mount
- $
- mount
- ref_node_path
- package.json
- input.js
- Tethernet
- updates
- Changelog
- Benchmarks
- Review (shark panel) — summary
- widgets/pc.js
- CODE_OF_CONDUCT.md
- createDistribute
- obs.js
- PreserveSig
- server/friends.js
- ai-quota.js
- MainActivity.kt
- basic.js
- h
- main.rs
- power.js
- main.go
- desk/config.js
- resources
- windows/package.json
- t
- default.json
- start.js
- tethernet
- tethernet/net
- DeskBridge
- dependencies
- screenshots.mjs
- Friends: connecting Tethernet hubs
- Keys
- Security policy
- 📱 Set up your phone
- 💻 Set up the PC
- docker.js
- api
- desk/ai.js
- h
- widgets/pc.js
- scripts
- tasks.js
- auth.js
- i18n.js
- ping.js
- CoreAudio.Mixer
- editor.js
- security.test.mjs
- Helper.Dispatch
- calendar.js
- portable.js
- IntPtr
- rules.js
- ai-work.js
- helper.cs
- core.js
- push.js
- MainActivity
- desk/pc.js
- BuiltInTailscale
- shortcuts.js
- server/terminal.js
- desk-ai.test.mjs
- Privacy.Scan
- charge.js
- desk/controls.js
- WebViewClient
- h
- temps.test.mjs
- radio.js
- spotify.js
- RemoteInput
- nowPlaying
- @lydell/node-pty
- db.js
- ha.js
- getSetting
- fan.test.mjs
- desk/fans.js
- Interfaces
- desk-controls.test.mjs
- e2e-providers.test.mjs
- Midi
- Remote desktop: build contract
- commands.js

## God Nodes (most connected - your core abstractions)
1. `$` - 221 edges
2. `h()` - 123 edges
3. `clear()` - 86 edges
4. `icon()` - 84 edges
5. `mount()` - 80 edges
6. `api()` - 77 edges
7. `toast()` - 70 edges
8. `h()` - 45 edges
9. `t()` - 42 edges
10. `create()` - 41 edges

## Surprising Connections (you probably didn't know these)
- `Native helper (`server/desk/native/index.js`, control-deck worker)` --references--> `audio()`  [INFERRED]
  docs/DESK.md → server/desk/controls.js
- `URLs` --references--> `authKey()`  [INFERRED]
  docs/DESK.md → server/ai.js
- `Tethernet modules you may import (read only)` --references--> `listApps()`  [INFERRED]
  docs/DESK.md → server/apps.js
- `Tethernet modules you may import (read only)` --references--> `lockWorkstation()`  [INFERRED]
  docs/DESK.md → server/apps.js
- `Tethernet modules you may import (read only)` --references--> `getSetting()`  [INFERRED]
  docs/DESK.md → server/db.js

## Import Cycles
- 2-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/fans.js -> public/desk/panel/main.js`
- 2-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/controls.js -> public/desk/panel/main.js`
- 2-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/stack.js -> public/desk/panel/main.js`
- 3-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/fans.js -> public/desk/panel/widgets/helpers.js -> public/desk/panel/main.js`
- 3-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/fans.js -> public/desk/panel/widgets/rings.js -> public/desk/panel/main.js`

## Communities (127 total, 32 thin omitted)

### Community 0 - "main.js"
Cohesion: 0.11
Nodes (37): stopAutoShare(), clear(), mark(), appOffs, authScreen(), boot(), connDots, cycleTheme() (+29 more)

### Community 1 - "server/hub.js"
Cohesion: 0.10
Nodes (37): appendOutput(), authWorker(), cancelJob(), checkSyncKey(), createWorker(), fans(), fansByWorker, finishJob() (+29 more)

### Community 2 - "e2e-ai.test.mjs"
Cohesion: 0.08
Nodes (22): cookie(), APP, bench(), pct(), procs, req(), TMP, anon (+14 more)

### Community 3 - "server/files.js"
Cohesion: 0.19
Nodes (23): BACKUP_DIR, backupStore(), cleanName(), download(), FILES_DIR, freeName(), httpError(), list() (+15 more)

### Community 4 - "ci.yml"
Cohesion: 0.15
Nodes (12): jobs, test, name, on, permissions, contents, run, uses (+4 more)

### Community 5 - "metrics.js"
Cohesion: 0.06
Nodes (45): computeGpu(), ENGINE_NAMES, engineName(), numOrNull(), nvidiaSensors(), parsePmon(), parseSmiQuery(), pollSmi() (+37 more)

### Community 6 - "server/ai.js"
Cohesion: 0.14
Nodes (29): authKey(), begin(), cfg(), chunk(), createKey(), dev(), devices, dispatch() (+21 more)

### Community 7 - "tether-worker.js"
Cohesion: 0.06
Nodes (55): ALLOWED_HOSTS, fetchFeed(), isPublicAddress(), lookup(), MAX_RESPONSE_BYTES, validTarget(), AI_KEYS, AI_MODELS (+47 more)

### Community 8 - "lib.js"
Cohesion: 0.22
Nodes (19): ApiError, pool(), putFile(), fileIcon(), mount(), applyTab(), entryRow(), go() (+11 more)

### Community 9 - "index.js"
Cohesion: 0.08
Nodes (39): bearerRoutes, BIG_BODY(), BODY_LIMIT, gridWss, handle(), ICONS, listen(), MIME (+31 more)

### Community 10 - "mount"
Cohesion: 0.06
Nodes (82): ARROWS, AUTO_STEPS, clamp(), COMBOS, ensureStylesheet(), G, hasTouch(), mount() (+74 more)

### Community 11 - "artlookup.js"
Cohesion: 0.23
Nodes (12): cache, coverId(), currentCover(), fetchCover(), norm(), pick(), resetForTest(), search() (+4 more)

### Community 12 - "integrations/tasks.js"
Cohesion: 0.16
Nodes (6): home(), jobs, killTree(), splitArgs(), start(), job

### Community 13 - "mount"
Cohesion: 0.25
Nodes (15): css(), socketUrl(), loadXterm(), mount(), attach(), endSession(), fitNow(), newSession() (+7 more)

### Community 15 - "grid.js"
Cohesion: 0.14
Nodes (24): session(), addModelDir(), bins(), carry(), err(), fail(), findBin(), freePort() (+16 more)

### Community 16 - "README.md"
Cohesion: 0.25
Nodes (5): Build, Tethernet apps, Things to know, Contributing, Architecture

### Community 22 - "fan-helper.ps1"
Cohesion: 0.33
Nodes (5): Invoke-FanRequest(), Read-ManualValue(), Read-PerfMode(), Set-Result(), Test-Reparse()

### Community 24 - "mount"
Cohesion: 0.17
Nodes (30): autoShareEnabled(), geoAvailable(), setAutoShare(), shareOnce(), startAutoShare(), ago(), distance(), initials() (+22 more)

### Community 25 - "$"
Cohesion: 0.03
Nodes (97): $, activeSet(), applyBrightness(), applyBurnIn(), applyDisplay(), approvals, approvalShown, artTint (+89 more)

### Community 26 - "mount"
Cohesion: 0.10
Nodes (50): loadAppIcons(), alpha(), chart(), build(), charts, mq, sizeOf(), style (+42 more)

### Community 27 - "ref_node_path"
Cohesion: 0.04
Nodes (38): child, env, [major, minor], root, ws@^8.22.1, ws, items, out (+30 more)

### Community 28 - "package.json"
Cohesion: 0.14
Nodes (13): bin, tethernet, description, engines, node, files, keywords, license (+5 more)

### Community 29 - "input.js"
Cohesion: 0.07
Nodes (31): devices, kindOf(), read(), routes, snapshot(), available, call(), CS (+23 more)

### Community 30 - "Tethernet"
Cohesion: 0.11
Nodes (18): ➕ Add more computers (optional), 🏗️ Architecture, 🌀 ASUS laptops: fans and fan profiles, ⚙️ Configuration, Contents, 🖥️ Desk panel and control deck, ✨ Features, 🔌 How it works (+10 more)

### Community 31 - "updates"
Cohesion: 0.29
Nodes (6): interval, updates, directory, package-ecosystem, schedule, version

### Community 32 - "Changelog"
Cohesion: 0.50
Nodes (3): 0.1.0, 0.2.0 — unreleased, Changelog

### Community 33 - "Benchmarks"
Cohesion: 0.50
Nodes (3): Benchmarks, Findings fixed because of the benchmarks, Open

### Community 34 - "Review (shark panel) — summary"
Cohesion: 0.50
Nodes (3): Fixed, Needs a decision / still open, Review (shark panel) — summary

### Community 35 - "widgets/pc.js"
Cohesion: 0.09
Nodes (22): bridge, gpuMem(), gpusOf(), PANEL_HEADERS, phoneBattery(), Q_STYLE, quotaProviders(), renderStatus() (+14 more)

### Community 39 - "createDistribute"
Cohesion: 0.15
Nodes (19): counts(), createDistribute(), ensureAlloc(), equalSplit(), itemCount(), normalize(), renderDevices(), renderRec() (+11 more)

### Community 40 - "obs.js"
Cohesion: 0.19
Nodes (19): authAnswer(), buildDeck(), deckAct(), deckAllowed(), deckSnapshot(), empty(), ensure(), obsCfg() (+11 more)

### Community 41 - "PreserveSig"
Cohesion: 0.10
Nodes (4): IAudioCaptureClient, IAudioClient, IAudioSessionControl2, ISimpleAudioVolume

### Community 42 - "server/friends.js"
Cohesion: 0.06
Nodes (67): Signed requests between hubs, accept(), b64u(), bye(), call(), check(), checkUrl(), cleanName() (+59 more)

### Community 43 - "ai-quota.js"
Cohesion: 0.11
Nodes (53): AGY_NAMES, askClaudeToRefresh(), claudeDelayMs(), claudeExtra(), CORE, displayName(), external, findAgy() (+45 more)

### Community 45 - "basic.js"
Cohesion: 0.07
Nodes (44): armButton(), averageColor(), color(), cssVar(), currentProcessesSort(), fillIcon(), fmtMem(), fmtValue() (+36 more)

### Community 46 - "h"
Cohesion: 0.18
Nodes (24): appIcon(), api(), append(), busy(), busyNow(), clock(), listeners, live (+16 more)

### Community 47 - "main.rs"
Cohesion: 0.08
Nodes (12): CREATE_NO_WINDOW, device_name(), free_port(), get_state(), hidden(), Hub, main(), open_hub() (+4 more)

### Community 49 - "power.js"
Cohesion: 0.17
Nodes (25): Tethernet modules you may import (read only), topApps(), ALLOW_FILE, askHelper(), elevateFan(), FAN_MODES, fanStatus(), FIRMWARE_KEYS (+17 more)

### Community 50 - "main.go"
Cohesion: 0.08
Nodes (4): main(), reportState(), IsTailnetHost(), Proxy

### Community 51 - "desk/config.js"
Cohesion: 0.08
Nodes (45): ACTIONS, blankToNull(), CAT, CLASS_DEFAULTS, COLS, counterpart(), DEFAULT_PAGES, DEFAULT_PING_HOST (+37 more)

### Community 52 - "resources"
Cohesion: 0.06
Nodes (30): app, security, windows, withGlobalTauri, build, frontendDist, bundle, active (+22 more)

### Community 54 - "windows/package.json"
Cohesion: 0.14
Nodes (14): description, devDependencies, @tauri-apps/cli@2.12.4, license, name, private, scripts, build (+6 more)

### Community 55 - "t"
Cohesion: 0.12
Nodes (32): buzz(), decide(), fmtClock(), fmtDur(), fmtHM(), fmtReset(), fmtTime(), haptic() (+24 more)

### Community 56 - "default.json"
Cohesion: 0.33
Nodes (5): description, identifier, permissions, $schema, windows

### Community 58 - "start.js"
Cohesion: 0.80
Nodes (4): heading(), maybeOpen(), showNet(), step()

### Community 66 - "dependencies"
Cohesion: 0.15
Nodes (13): dependencies, leaflet@^1.9.4, lucide-static@^1.67.0, qrcode@1.5.4, uplot@^1.6.32, @xterm/addon-fit@^0.11.0, @xterm/xterm@^6.0.0, leaflet (+5 more)

### Community 67 - "screenshots.mjs"
Cohesion: 0.20
Nodes (9): EDGE, kids, OUT, PAGES, ROOT, shoot(), sleep(), up() (+1 more)

### Community 68 - "Friends: connecting Tethernet hubs"
Cohesion: 0.22
Nodes (8): Friends: connecting Tethernet hubs, Handshake, Invite link, Known limits, Model, Reachability, Slice 2: running work on a friend's hub (not built), What a friend can do today

### Community 70 - "Security policy"
Cohesion: 0.40
Nodes (4): Reporting a vulnerability, Security policy, Things you should know, What Tethernet does to protect you

### Community 71 - "📱 Set up your phone"
Cohesion: 0.67
Nodes (3): Android: the Tethernet app (Tailscale built in), iPhone (or any phone with a browser), 📱 Set up your phone

### Community 72 - "💻 Set up the PC"
Cohesion: 0.67
Nodes (3): Option A: the Tethernet app (recommended, nothing else to install), Option B: plain Node.js (any PC, no installer), 💻 Set up the PC

### Community 73 - "docker.js"
Cohesion: 0.17
Nodes (20): act(), controlEnabled(), findClis(), firstLine(), fmt(), fmtBytes(), isPodman(), jsonItems() (+12 more)

### Community 74 - "api"
Cohesion: 0.14
Nodes (29): anyNeeds(), api(), applyState(), applyWork(), emit(), evDrain(), evMark(), evOffer() (+21 more)

### Community 75 - "desk/ai.js"
Cohesion: 0.11
Nodes (32): fail(), approvalItems(), ask(), configureHook(), cut(), decide(), detailOf(), handleHook() (+24 more)

### Community 76 - "h"
Cohesion: 0.21
Nodes (27): evSeq, h(), actionsView(), audioView(), button(), chooser(), create(), render() (+19 more)

### Community 77 - "widgets/pc.js"
Cohesion: 0.16
Nodes (22): ago(), API, cfg, chart(), D, DEFAULT_CFG, LOCALE, proxied() (+14 more)

### Community 78 - "scripts"
Cohesion: 0.17
Nodes (12): scripts, audit, bench, dev, pack:zip, start, test, test:ai (+4 more)

### Community 79 - "tasks.js"
Cohesion: 0.17
Nodes (23): baseWeight(), conditions(), describe(), gb(), KINDS, recommend(), toCounts(), toPercents() (+15 more)

### Community 80 - "auth.js"
Cohesion: 0.11
Nodes (28): URLs, allowedNetwork(), checkLocked(), clientIp(), failures, finishReset(), globalFails, hash() (+20 more)

### Community 81 - "i18n.js"
Cohesion: 0.31
Nodes (5): applyDom(), populateSelect(), resolveLang(), setLang(), t()

### Community 82 - "ping.js"
Cohesion: 0.19
Nodes (9): handle(), readBody(), ROUTES, start(), pingOnce(), sample(), samples, start() (+1 more)

### Community 83 - "CoreAudio.Mixer"
Cohesion: 0.09
Nodes (12): CoreAudio, IAudioEndpointVolume, IAudioMeterInformation, IAudioSessionEnumerator, IAudioSessionManager2, IMMDevice, IMMDeviceCollection, IMMDeviceEnumerator (+4 more)

### Community 84 - "editor.js"
Cohesion: 0.06
Nodes (98): actionFields(), ACTIONS, activeRules, addShortcut(), addWidget(), apiFetch(), appearanceEditor(), applyLanguageUi() (+90 more)

### Community 85 - "security.test.mjs"
Cohesion: 0.29
Nodes (5): [port, label, ...models], seen, [port, kind, label, keyArg, ...rest], seen, raw()

### Community 87 - "Helper.Dispatch"
Cohesion: 0.10
Nodes (6): Args, Helper, Listen, PolicyConfigCom, Session, Sound

### Community 88 - "calendar.js"
Cohesion: 0.13
Nodes (29): DAY_CODES, daysIn(), dow(), duration(), expand(), findZone(), fmtCache, lastGood (+21 more)

### Community 89 - "portable.js"
Cohesion: 0.16
Nodes (25): ALIAS, audioMixer(), audioSet(), audioSnapshot(), available, batteries(), call(), has (+17 more)

### Community 90 - "IntPtr"
Cohesion: 0.09
Nodes (8): Batteries, DEVMODE, DEVPROPKEY, Display, PHYSICAL_MONITOR, POINT, SP_DEVINFO_DATA, Windows

### Community 91 - "rules.js"
Cohesion: 0.13
Nodes (21): act(), active, allowed(), check(), clock(), compare(), evaluate(), extra (+13 more)

### Community 93 - "ai-work.js"
Cohesion: 0.13
Nodes (26): refresh(), start(), walk(), alive(), base(), candidates, codexCwd, codexDetails (+18 more)

### Community 95 - "core.js"
Cohesion: 0.13
Nodes (18): audio, fallbackRoutes, killAllowedError, media, nativeCall(), obs, obsSnapshot(), privacy (+10 more)

### Community 96 - "push.js"
Cohesion: 0.16
Nodes (17): changed(), clear(), emitter, flush(), getValue(), items, live(), log (+9 more)

### Community 98 - "desk/pc.js"
Cohesion: 0.30
Nodes (14): detail(), gpuInfo(), groups(), iconFile(), iconIndex(), integratedByName(), isProtected(), killName() (+6 more)

### Community 99 - "BuiltInTailscale"
Cohesion: 0.28
Nodes (3): BuiltInTailscale, NetworkCallback, State

### Community 100 - "shortcuts.js"
Cohesion: 0.29
Nodes (12): builtin(), execute(), home(), remembered, run(), runById(), start(), state() (+4 more)

### Community 101 - "server/terminal.js"
Cohesion: 0.29
Nodes (7): armOrphanTimer(), attach(), create(), kill(), killAll(), sessions, SHELLS

### Community 102 - "desk-ai.test.mjs"
Cohesion: 0.24
Nodes (9): APP, call(), DATA, HOME, pendingItems(), sleep(), srv, TMP (+1 more)

### Community 104 - "charge.js"
Cohesion: 0.33
Nodes (5): check(), decide(), haSwitch(), start(), switchPower()

### Community 105 - "desk/controls.js"
Cohesion: 0.08
Nodes (67): lockWorkstation(), act(), action(), actionResults, applyProfile(), audio(), call(), controlRadioMedia() (+59 more)

### Community 107 - "h"
Cohesion: 0.15
Nodes (42): connectQr(), openConnectDialog(), copyText(), h(), icon(), toast(), mount(), addMsg() (+34 more)

### Community 108 - "temps.test.mjs"
Cohesion: 0.18
Nodes (10): APP, cpuTemp(), FANDIR, hub, req(), sleep(), temps, timer (+2 more)

### Community 111 - "radio.js"
Cohesion: 0.11
Nodes (35): captureProfile(), listen(), cacheKey(), check(), cleanName(), countries(), directory(), DirectoryUnavailable (+27 more)

### Community 112 - "spotify.js"
Cohesion: 0.22
Nodes (23): setSetting(), access(), act(), api(), b64u(), begin(), clientId(), complete() (+15 more)

### Community 113 - "RemoteInput"
Cohesion: 0.10
Nodes (9): INPUT, InputUnion, KEYBDINPUT, Keys, MonitorEnumProc, MONITORINFOEX, MOUSEINPUT, RECT (+1 more)

### Community 114 - "nowPlaying"
Cohesion: 0.44
Nodes (8): fmt(), ICON, nowPlaying(), act(), paint(), poll(), tickBar(), svg()

### Community 116 - "db.js"
Cohesion: 0.08
Nodes (28): closeProcess(), favorites(), ICON_DIR, launch(), listApps(), runPs(), runPsCommand(), setFavorite() (+20 more)

### Community 117 - "ha.js"
Cohesion: 0.26
Nodes (16): base(), entitiesOf(), ha(), haCfg(), haWidgets(), message(), read(), routes (+8 more)

### Community 118 - "getSetting"
Cohesion: 0.15
Nodes (22): hasPasscode(), getSetting(), seedWeather(), DERP, devicesWithLocations(), geoGet, geolocate(), geoSet (+14 more)

### Community 119 - "fan.test.mjs"
Cohesion: 0.23
Nodes (10): APP, FANDIR, fanState(), req(), settled(), sleep(), stop(), TMP (+2 more)

### Community 120 - "desk/fans.js"
Cohesion: 0.32
Nodes (7): allowKill(), WIDGETS, widgets(), ORDER, routes, snapshot(), switchAllowed()

### Community 122 - "Interfaces"
Cohesion: 0.22
Nodes (8): Config (`server/desk/config.js`, core worker), Desk panel: build contract, Events / push (`server/desk/push.js`, core worker), Interfaces, Native helper (`server/desk/native/index.js`, control-deck worker), Router (`server/desk/index.js`, core worker), Rules for every worker, Where things live

### Community 123 - "desk-controls.test.mjs"
Cohesion: 0.23
Nodes (8): APP, cmd(), get(), post(), req(), sleep(), TMP, up()

### Community 124 - "e2e-providers.test.mjs"
Cohesion: 0.22
Nodes (7): APP, M, procs, SCRATCH, sleep(), TMP, waitFor()

### Community 128 - "Remote desktop: build contract"
Cohesion: 0.25
Nodes (7): Client → server (text JSON, all optional except where noted), Pipeline, Remote desktop: build contract, Rules for everyone, Server → client, WebSocket `/ws/remote`, Who builds what (never edit another owner's files)

### Community 129 - "commands.js"
Cohesion: 0.38
Nodes (5): get(), killTree(), results, runCommand(), running

## Knowledge Gaps
- **2 isolated node(s):** `tethernet/net`, `tethernet`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 810 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **32 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `paused()` connect `rules.js` to `t`?**
  _High betweenness centrality (0.151) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `$` (e.g. with `loadProcs()` and `netMax()`) actually correct?**
  _`$` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `tethernet/net`, `tethernet` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `main.js` be split into smaller, more focused modules?**
  _Cohesion score 0.112375533428165 - nodes in this community are weakly interconnected._
- **Why does `syncPauseUi()` connect `t` to `rules.js`?**
  _High betweenness centrality (0.151) - this node is a cross-community bridge._
- **Are the 17 inferred relationships involving `mount()` (e.g. with `loop()` and `onFullscreenChange()`) actually correct?**
  _`mount()` has 17 INFERRED edges - model-reasoned connections that need verification._
- **Should `server/hub.js` be split into smaller, more focused modules?**
  _Cohesion score 0.09878048780487805 - nodes in this community are weakly interconnected._