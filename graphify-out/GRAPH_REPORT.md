# Graph Report - tether  (2026-11-16)

## Corpus Check
- 169 files · ~235,894 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 30 file(s) not represented in the graph (top: (none) 7, .xml 7, .css 6)

## Summary
- 2827 nodes · 7155 edges · 131 communities (100 shown, 31 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 189 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `dc7dd68e`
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
- e2e.test.mjs
- tiles.js
- mount
- CLAUDE.md
- grid.js
- README.md
- Get-TetherGpus
- fan-helper.ps1
- mount
- $
- mount
- ref_node_child_process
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
- str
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
- native/index.js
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
- lib.js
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
- grid.test.mjs
- desk/ai.js
- server/apps.js
- ha.js
- getSetting
- fan.test.mjs
- desk/fans.js
- friends.test.mjs
- Interfaces
- desk-controls.test.mjs
- e2e-providers.test.mjs
- Midi
- bench.mjs
- proxy.js
- Remote desktop: build contract
- commands.js
- remote-browser.mjs

## God Nodes (most connected - your core abstractions)
1. `$` - 221 edges
2. `h()` - 121 edges
3. `clear()` - 86 edges
4. `icon()` - 84 edges
5. `mount()` - 80 edges
6. `api()` - 73 edges
7. `toast()` - 67 edges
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

## Communities (131 total, 31 thin omitted)

### Community 0 - "main.js"
Cohesion: 0.11
Nodes (37): clear(), mark(), appOffs, authScreen(), boot(), connDots, cycleTheme(), errorLine() (+29 more)

### Community 1 - "server/hub.js"
Cohesion: 0.11
Nodes (36): appendOutput(), authWorker(), cancelJob(), checkSyncKey(), createWorker(), fans(), fansByWorker, finishJob() (+28 more)

### Community 2 - "e2e-ai.test.mjs"
Cohesion: 0.18
Nodes (10): anon, APP, procs, req(), SCRATCH, sess(), sleep(), TMP (+2 more)

### Community 3 - "server/files.js"
Cohesion: 0.07
Nodes (36): home(), jobs, killTree(), splitArgs(), start(), job, BACKUP_DIR, backupStore() (+28 more)

### Community 4 - "ci.yml"
Cohesion: 0.15
Nodes (12): jobs, test, name, on, permissions, contents, run, uses (+4 more)

### Community 5 - "metrics.js"
Cohesion: 0.06
Nodes (46): computeGpu(), ENGINE_NAMES, engineName(), numOrNull(), nvidiaSensors(), parsePmon(), parseSmiQuery(), pollSmi() (+38 more)

### Community 6 - "server/ai.js"
Cohesion: 0.14
Nodes (30): authKey(), begin(), cfg(), chunk(), createKey(), dev(), devices, dispatch() (+22 more)

### Community 7 - "tether-worker.js"
Cohesion: 0.07
Nodes (49): AI_KEYS, AI_MODELS, AI_PATHS, AI_SLOTS, aiEngines, aiLoop(), args, authHeaders() (+41 more)

### Community 8 - "lib.js"
Cohesion: 0.23
Nodes (20): api(), ApiError, pool(), putFile(), fileIcon(), mount(), applyTab(), entryRow() (+12 more)

### Community 9 - "index.js"
Cohesion: 0.06
Nodes (51): BIND, DATA_DIR, PORT, PUBLIC_DIR, ROOT, db, getStmt, prune() (+43 more)

### Community 10 - "mount"
Cohesion: 0.06
Nodes (82): ARROWS, AUTO_STEPS, clamp(), COMBOS, ensureStylesheet(), G, hasTouch(), mount() (+74 more)

### Community 11 - "e2e.test.mjs"
Cohesion: 0.24
Nodes (7): APP, jobDone(), procs, sleep(), TMP, up(), waitFor()

### Community 12 - "tiles.js"
Cohesion: 0.28
Nodes (7): DIR, download(), inflight, serve(), slot(), VERSION, waiting

### Community 13 - "mount"
Cohesion: 0.14
Nodes (23): alpha(), build(), charts, css(), mq, sizeOf(), style, tooltipPlugin() (+15 more)

### Community 15 - "grid.js"
Cohesion: 0.15
Nodes (23): session(), addModelDir(), bins(), carry(), err(), fail(), findBin(), freePort() (+15 more)

### Community 16 - "README.md"
Cohesion: 0.25
Nodes (5): Build, Tethernet apps, Things to know, Contributing, Architecture

### Community 22 - "fan-helper.ps1"
Cohesion: 0.39
Nodes (5): Invoke-FanRequest(), Read-ManualValue(), Read-PerfMode(), Set-Result(), Test-Reparse()

### Community 24 - "mount"
Cohesion: 0.16
Nodes (31): autoShareEnabled(), geoAvailable(), setAutoShare(), shareOnce(), startAutoShare(), stopAutoShare(), ago(), distance() (+23 more)

### Community 25 - "$"
Cohesion: 0.03
Nodes (97): $, activeSet(), applyBrightness(), applyBurnIn(), applyDisplay(), approvals, approvalShown, artTint (+89 more)

### Community 26 - "mount"
Cohesion: 0.13
Nodes (43): appIcon(), loadAppIcons(), chart(), COLORS, engineLine(), gpuColor(), gpuKind(), gpuMemory() (+35 more)

### Community 27 - "ref_node_child_process"
Cohesion: 0.11
Nodes (13): child, env, [major, minor], root, items, out, root, { version } (+5 more)

### Community 28 - "package.json"
Cohesion: 0.06
Nodes (42): bin, tethernet, dependencies, leaflet@^1.9.4, lucide-static@^1.67.0, @lydell/node-pty@1.2.0-beta.18, qrcode@1.5.4, uplot@^1.6.32 (+34 more)

### Community 29 - "input.js"
Cohesion: 0.12
Nodes (14): available, clamp(), createSession(), flush(), handle(), releaseHeld(), schedule(), fire() (+6 more)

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
Cohesion: 0.19
Nodes (16): counts(), createDistribute(), ensureAlloc(), equalSplit(), itemCount(), loadTask(), normalize(), renderDevices() (+8 more)

### Community 40 - "obs.js"
Cohesion: 0.18
Nodes (20): obsSnapshot(), authAnswer(), buildDeck(), deckAct(), deckAllowed(), deckSnapshot(), empty(), ensure() (+12 more)

### Community 41 - "PreserveSig"
Cohesion: 0.10
Nodes (4): IAudioCaptureClient, IAudioClient, IAudioSessionControl2, ISimpleAudioVolume

### Community 42 - "server/friends.js"
Cohesion: 0.06
Nodes (67): Signed requests between hubs, accept(), b64u(), bye(), call(), check(), checkUrl(), cleanName() (+59 more)

### Community 43 - "ai-quota.js"
Cohesion: 0.13
Nodes (32): AGY_NAMES, claudeDelayMs(), CORE, external, findAgy(), findAntigravityEndpoints(), getOverview(), keepClaude() (+24 more)

### Community 45 - "basic.js"
Cohesion: 0.07
Nodes (44): armButton(), averageColor(), color(), cssVar(), currentProcessesSort(), fillIcon(), fmtMem(), fmtValue() (+36 more)

### Community 46 - "h"
Cohesion: 0.24
Nodes (19): busy(), busyNow(), clock(), toast(), mount(), filtered(), launch(), load() (+11 more)

### Community 47 - "main.rs"
Cohesion: 0.08
Nodes (12): CREATE_NO_WINDOW, device_name(), free_port(), get_state(), hidden(), Hub, main(), open_hub() (+4 more)

### Community 49 - "power.js"
Cohesion: 0.18
Nodes (24): Tethernet modules you may import (read only), ALLOW_FILE, askHelper(), elevateFan(), FAN_MODES, fanStatus(), FIRMWARE_KEYS, httpError() (+16 more)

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

### Community 66 - "str"
Cohesion: 0.29
Nodes (18): claudeExtra(), displayName(), limit(), parseAntigravityLegacy(), parseAntigravityLimits(), parseAntigravityPlan(), parseClaudeLimits(), parseCodexBar() (+10 more)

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
Cohesion: 0.20
Nodes (20): ask(), configureHook(), cut(), detailOf(), handleHook(), head(), hookCommand(), hookInstalled() (+12 more)

### Community 76 - "h"
Cohesion: 0.21
Nodes (27): evSeq, h(), actionsView(), audioView(), button(), chooser(), create(), render() (+19 more)

### Community 77 - "widgets/pc.js"
Cohesion: 0.16
Nodes (22): ago(), API, cfg, chart(), D, DEFAULT_CFG, LOCALE, proxied() (+14 more)

### Community 78 - "native/index.js"
Cohesion: 0.16
Nodes (17): devices, kindOf(), read(), routes, snapshot(), available, call(), CS (+9 more)

### Community 79 - "tasks.js"
Cohesion: 0.17
Nodes (22): baseWeight(), conditions(), describe(), gb(), KINDS, recommend(), toCounts(), toPercents() (+14 more)

### Community 80 - "auth.js"
Cohesion: 0.11
Nodes (28): URLs, allowedNetwork(), checkLocked(), clientIp(), failures, finishReset(), globalFails, hash() (+20 more)

### Community 81 - "i18n.js"
Cohesion: 0.31
Nodes (5): applyDom(), populateSelect(), resolveLang(), setLang(), t()

### Community 82 - "ping.js"
Cohesion: 0.36
Nodes (5): pingOnce(), sample(), samples, start(), tick()

### Community 83 - "CoreAudio.Mixer"
Cohesion: 0.09
Nodes (12): CoreAudio, IAudioEndpointVolume, IAudioMeterInformation, IAudioSessionEnumerator, IAudioSessionManager2, IMMDevice, IMMDeviceCollection, IMMDeviceEnumerator (+4 more)

### Community 84 - "editor.js"
Cohesion: 0.06
Nodes (98): actionFields(), ACTIONS, activeRules, addShortcut(), addWidget(), apiFetch(), appearanceEditor(), applyLanguageUi() (+90 more)

### Community 85 - "security.test.mjs"
Cohesion: 0.15
Nodes (9): [port, label, ...models], seen, [port, kind, label, keyArg, ...rest], seen, APP, call(), raw(), srv (+1 more)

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
Nodes (20): act(), active, allowed(), check(), clock(), compare(), evaluate(), extra (+12 more)

### Community 93 - "ai-work.js"
Cohesion: 0.14
Nodes (21): isWin, walk(), alive(), base(), candidates, codexCwd, codexDetails, ghRun() (+13 more)

### Community 95 - "core.js"
Cohesion: 0.16
Nodes (16): audio, fallbackRoutes, killAllowedError, media, nativeCall(), obs, privacy, pushSet() (+8 more)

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
Cohesion: 0.23
Nodes (13): builtin(), execute(), home(), remembered, run(), runById(), start(), state() (+5 more)

### Community 101 - "lib.js"
Cohesion: 0.15
Nodes (12): append(), store, listeners, live, PROVIDER, providerName(), TABS, gb() (+4 more)

### Community 102 - "desk-ai.test.mjs"
Cohesion: 0.24
Nodes (9): APP, call(), DATA, HOME, pendingItems(), sleep(), srv, TMP (+1 more)

### Community 104 - "charge.js"
Cohesion: 0.33
Nodes (5): check(), decide(), haSwitch(), start(), switchPower()

### Community 105 - "desk/controls.js"
Cohesion: 0.08
Nodes (68): lockWorkstation(), act(), action(), actionResults, applyProfile(), audio(), call(), controlRadioMedia() (+60 more)

### Community 107 - "h"
Cohesion: 0.17
Nodes (35): connectQr(), openConnectDialog(), copyText(), h(), icon(), mount(), addMsg(), apply() (+27 more)

### Community 108 - "temps.test.mjs"
Cohesion: 0.18
Nodes (10): APP, cpuTemp(), FANDIR, hub, req(), sleep(), temps, timer (+2 more)

### Community 111 - "radio.js"
Cohesion: 0.12
Nodes (34): captureProfile(), listen(), cacheKey(), check(), cleanName(), countries(), directory(), DirectoryUnavailable (+26 more)

### Community 112 - "spotify.js"
Cohesion: 0.22
Nodes (23): setSetting(), access(), act(), api(), b64u(), begin(), clientId(), complete() (+15 more)

### Community 113 - "RemoteInput"
Cohesion: 0.10
Nodes (9): INPUT, InputUnion, KEYBDINPUT, Keys, MonitorEnumProc, MONITORINFOEX, MOUSEINPUT, RECT (+1 more)

### Community 114 - "grid.test.mjs"
Cohesion: 0.14
Nodes (9): cookie(), req(), req(), APP, hub, llamaless, req(), TMP (+1 more)

### Community 115 - "desk/ai.js"
Cohesion: 0.15
Nodes (19): fail(), approvalItems(), decide(), HOOK_PATH, markPanelSeen(), stop(), readJson(), refresh() (+11 more)

### Community 116 - "server/apps.js"
Cohesion: 0.25
Nodes (10): closeProcess(), favorites(), ICON_DIR, launch(), listApps(), runPs(), runPsCommand(), setFavorite() (+2 more)

### Community 117 - "ha.js"
Cohesion: 0.26
Nodes (16): base(), entitiesOf(), ha(), haCfg(), haWidgets(), message(), read(), routes (+8 more)

### Community 118 - "getSetting"
Cohesion: 0.14
Nodes (23): hasPasscode(), getSetting(), seedWeather(), nodeId, DERP, devicesWithLocations(), geoGet, geolocate() (+15 more)

### Community 119 - "fan.test.mjs"
Cohesion: 0.23
Nodes (10): APP, FANDIR, fanState(), req(), settled(), sleep(), stop(), TMP (+2 more)

### Community 120 - "desk/fans.js"
Cohesion: 0.18
Nodes (12): allowKill(), WIDGETS, widgets(), ORDER, routes, snapshot(), switchAllowed(), handle() (+4 more)

### Community 121 - "friends.test.mjs"
Cohesion: 0.22
Nodes (5): APP, procs, sleep(), TMP, up()

### Community 122 - "Interfaces"
Cohesion: 0.22
Nodes (8): Config (`server/desk/config.js`, core worker), Desk panel: build contract, Events / push (`server/desk/push.js`, core worker), Interfaces, Native helper (`server/desk/native/index.js`, control-deck worker), Router (`server/desk/index.js`, core worker), Rules for every worker, Where things live

### Community 123 - "desk-controls.test.mjs"
Cohesion: 0.23
Nodes (8): APP, cmd(), get(), post(), req(), sleep(), TMP, up()

### Community 124 - "e2e-providers.test.mjs"
Cohesion: 0.22
Nodes (7): APP, M, procs, SCRATCH, sleep(), TMP, waitFor()

### Community 126 - "bench.mjs"
Cohesion: 0.25
Nodes (6): APP, bench(), pct(), procs, TMP, chat()

### Community 127 - "proxy.js"
Cohesion: 0.27
Nodes (6): ALLOWED_HOSTS, fetchFeed(), isPublicAddress(), lookup(), MAX_RESPONSE_BYTES, validTarget()

### Community 128 - "Remote desktop: build contract"
Cohesion: 0.25
Nodes (7): Client → server (text JSON, all optional except where noted), Pipeline, Remote desktop: build contract, Rules for everyone, Server → client, WebSocket `/ws/remote`, Who builds what (never edit another owner's files)

### Community 129 - "commands.js"
Cohesion: 0.38
Nodes (5): get(), killTree(), results, runCommand(), running

### Community 130 - "remote-browser.mjs"
Cohesion: 0.33
Nodes (4): [base, passcode, secs = '6'], edge, proc, profile

## Knowledge Gaps
- **2 isolated node(s):** `tethernet/net`, `tethernet`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 803 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **31 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `paused()` connect `rules.js` to `t`?**
  _High betweenness centrality (0.149) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `$` (e.g. with `loadProcs()` and `netMax()`) actually correct?**
  _`$` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `tethernet/net`, `tethernet` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `main.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11379800853485064 - nodes in this community are weakly interconnected._
- **Why does `syncPauseUi()` connect `t` to `rules.js`?**
  _High betweenness centrality (0.148) - this node is a cross-community bridge._
- **Are the 17 inferred relationships involving `mount()` (e.g. with `loop()` and `onFullscreenChange()`) actually correct?**
  _`mount()` has 17 INFERRED edges - model-reasoned connections that need verification._
- **Should `server/hub.js` be split into smaller, more focused modules?**
  _Cohesion score 0.1064102564102564 - nodes in this community are weakly interconnected._