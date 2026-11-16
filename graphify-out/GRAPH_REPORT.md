# Graph Report - tether  (2026-11-16)

## Corpus Check
- 158 files · ~218,282 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 29 file(s) not represented in the graph (top: (none) 7, .xml 7, .css 5)

## Summary
- 2591 nodes · 6597 edges · 130 communities (98 shown, 32 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 154 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `f25b147a`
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
- obs.js
- e2e.test.mjs
- ref_node_path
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
- api
- Tethernet
- updates
- Changelog
- Benchmarks
- Review (shark panel) — summary
- widgets/pc.js
- CODE_OF_CONDUCT.md
- copyText
- docker.js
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
- Windows
- api
- desk/ai.js
- h
- widgets/pc.js
- Midi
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
- IPolicyConfig
- desk-ai.test.mjs
- Privacy.Scan
- charge.js
- desk/controls.js
- WebViewClient
- mount
- commands.js
- radio.js
- spotify.js
- Keys
- grid.test.mjs
- desk/ai.js
- native/index.js
- ha.js
- getSetting
- fan.test.mjs
- desk/fans.js
- friends.test.mjs
- server/terminal.js
- desk-controls.test.mjs
- e2e-providers.test.mjs
- Interfaces
- bench.mjs
- ref_node_os
- batteries.js
- engine.js

## God Nodes (most connected - your core abstractions)
1. `$` - 221 edges
2. `h()` - 112 edges
3. `icon()` - 80 edges
4. `clear()` - 80 edges
5. `api()` - 73 edges
6. `toast()` - 63 edges
7. `h()` - 45 edges
8. `t()` - 42 edges
9. `create()` - 41 edges
10. `mount()` - 39 edges

## Surprising Connections (you probably didn't know these)
- `Native helper (`server/desk/native/index.js`, control-deck worker)` --references--> `audio()`  [INFERRED]
  docs/DESK.md → server/desk/controls.js
- `URLs` --references--> `authKey()`  [INFERRED]
  docs/DESK.md → server/ai.js
- `Tethernet modules you may import (read only)` --references--> `listApps()`  [INFERRED]
  docs/DESK.md → server/apps.js
- `Tethernet modules you may import (read only)` --references--> `lockWorkstation()`  [INFERRED]
  docs/DESK.md → server/apps.js
- `URLs` --references--> `isLocal()`  [INFERRED]
  docs/DESK.md → server/auth.js

## Import Cycles
- 2-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/fans.js -> public/desk/panel/main.js`
- 2-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/controls.js -> public/desk/panel/main.js`
- 2-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/stack.js -> public/desk/panel/main.js`
- 3-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/fans.js -> public/desk/panel/widgets/helpers.js -> public/desk/panel/main.js`
- 3-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/fans.js -> public/desk/panel/widgets/rings.js -> public/desk/panel/main.js`

## Communities (130 total, 32 thin omitted)

### Community 0 - "main.js"
Cohesion: 0.12
Nodes (36): stopAutoShare(), clear(), mark(), appOffs, authScreen(), boot(), connDots, cycleTheme() (+28 more)

### Community 1 - "server/hub.js"
Cohesion: 0.10
Nodes (37): appendOutput(), authWorker(), cancelJob(), checkSyncKey(), createWorker(), fans(), fansByWorker, finishJob() (+29 more)

### Community 2 - "e2e-ai.test.mjs"
Cohesion: 0.18
Nodes (10): anon, APP, procs, req(), SCRATCH, sess(), sleep(), TMP (+2 more)

### Community 3 - "server/files.js"
Cohesion: 0.19
Nodes (23): BACKUP_DIR, backupStore(), cleanName(), download(), FILES_DIR, freeName(), httpError(), list() (+15 more)

### Community 4 - "ci.yml"
Cohesion: 0.15
Nodes (12): jobs, test, name, on, permissions, contents, run, uses (+4 more)

### Community 5 - "metrics.js"
Cohesion: 0.09
Nodes (31): computeGpu(), ENGINE_NAMES, engineName(), nvidiaSensors(), resetGpu(), smi, vendorName(), appAcc (+23 more)

### Community 6 - "server/ai.js"
Cohesion: 0.14
Nodes (29): authKey(), begin(), cfg(), chunk(), createKey(), dev(), devices, dispatch() (+21 more)

### Community 7 - "tether-worker.js"
Cohesion: 0.06
Nodes (55): ALLOWED_HOSTS, fetchFeed(), isPublicAddress(), lookup(), MAX_RESPONSE_BYTES, validTarget(), AI_KEYS, AI_MODELS (+47 more)

### Community 8 - "lib.js"
Cohesion: 0.19
Nodes (21): ApiError, append(), store, pool(), putFile(), fileIcon(), mount(), applyTab() (+13 more)

### Community 9 - "index.js"
Cohesion: 0.08
Nodes (39): bearerRoutes, BIG_BODY(), BODY_LIMIT, gridWss, handle(), ICONS, listen(), MIME (+31 more)

### Community 10 - "obs.js"
Cohesion: 0.17
Nodes (21): obsSnapshot(), authAnswer(), buildDeck(), deckAct(), deckAllowed(), deckSnapshot(), empty(), ensure() (+13 more)

### Community 11 - "e2e.test.mjs"
Cohesion: 0.24
Nodes (7): APP, jobDone(), procs, sleep(), TMP, up(), waitFor()

### Community 12 - "ref_node_path"
Cohesion: 0.08
Nodes (29): closeProcess(), favorites(), ICON_DIR, launch(), listApps(), runPs(), runPsCommand(), setFavorite() (+21 more)

### Community 13 - "mount"
Cohesion: 0.25
Nodes (15): css(), socketUrl(), loadXterm(), mount(), attach(), endSession(), fitNow(), newSession() (+7 more)

### Community 15 - "grid.js"
Cohesion: 0.15
Nodes (23): session(), addModelDir(), bins(), carry(), err(), fail(), findBin(), freePort() (+15 more)

### Community 16 - "README.md"
Cohesion: 0.25
Nodes (5): Build, Tethernet apps, Things to know, Contributing, Architecture

### Community 22 - "fan-helper.ps1"
Cohesion: 0.48
Nodes (5): Invoke-FanRequest(), Read-ManualValue(), Read-PerfMode(), Set-Result(), Test-Reparse()

### Community 24 - "mount"
Cohesion: 0.18
Nodes (29): autoShareEnabled(), geoAvailable(), setAutoShare(), shareOnce(), startAutoShare(), ago(), distance(), initials() (+21 more)

### Community 25 - "$"
Cohesion: 0.03
Nodes (97): $, activeSet(), applyBrightness(), applyBurnIn(), applyDisplay(), approvals, approvalShown, artTint (+89 more)

### Community 26 - "mount"
Cohesion: 0.10
Nodes (50): loadAppIcons(), alpha(), chart(), build(), charts, mq, sizeOf(), style (+42 more)

### Community 27 - "ref_node_child_process"
Cohesion: 0.14
Nodes (9): items, out, root, { version }, APP, hub, req(), TMP (+1 more)

### Community 28 - "package.json"
Cohesion: 0.06
Nodes (42): bin, tethernet, dependencies, leaflet@^1.9.4, lucide-static@^1.67.0, @lydell/node-pty@1.2.0-beta.18, qrcode@1.5.4, uplot@^1.6.32 (+34 more)

### Community 29 - "api"
Cohesion: 0.31
Nodes (11): appIcon(), api(), listeners, live, mount(), filtered(), launch(), load() (+3 more)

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

### Community 39 - "copyText"
Cohesion: 0.15
Nodes (19): counts(), createDistribute(), ensureAlloc(), equalSplit(), itemCount(), normalize(), renderDevices(), renderRec() (+11 more)

### Community 40 - "docker.js"
Cohesion: 0.17
Nodes (20): act(), controlEnabled(), findClis(), firstLine(), fmt(), fmtBytes(), isPodman(), jsonItems() (+12 more)

### Community 41 - "PreserveSig"
Cohesion: 0.08
Nodes (5): IAudioCaptureClient, IAudioClient, IAudioEndpointVolume, IAudioSessionControl2, ISimpleAudioVolume

### Community 42 - "server/friends.js"
Cohesion: 0.11
Nodes (45): Signed requests between hubs, home(), jobs, killTree(), splitArgs(), start(), job, accept() (+37 more)

### Community 43 - "ai-quota.js"
Cohesion: 0.14
Nodes (31): AGY_NAMES, claudeDelayMs(), CORE, external, findAgy(), findAntigravityEndpoints(), getOverview(), keepClaude() (+23 more)

### Community 45 - "basic.js"
Cohesion: 0.07
Nodes (44): armButton(), averageColor(), color(), cssVar(), currentProcessesSort(), fillIcon(), fmtMem(), fmtValue() (+36 more)

### Community 46 - "h"
Cohesion: 0.18
Nodes (37): connectQr(), openConnectDialog(), busy(), busyNow(), clock(), copyText(), h(), icon() (+29 more)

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

### Community 66 - "str"
Cohesion: 0.26
Nodes (19): claudeExtra(), displayName(), limit(), parseAntigravityLegacy(), parseAntigravityLimits(), parseAntigravityPlan(), parseClaudeLimits(), parseCodexBar() (+11 more)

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

### Community 74 - "api"
Cohesion: 0.14
Nodes (29): anyNeeds(), api(), applyState(), applyWork(), emit(), evDrain(), evMark(), evOffer() (+21 more)

### Community 75 - "desk/ai.js"
Cohesion: 0.18
Nodes (20): ask(), configureHook(), cut(), detailOf(), handleHook(), head(), hookCommand(), hookInstalled() (+12 more)

### Community 76 - "h"
Cohesion: 0.21
Nodes (27): evSeq, h(), actionsView(), audioView(), button(), chooser(), create(), render() (+19 more)

### Community 77 - "widgets/pc.js"
Cohesion: 0.16
Nodes (22): ago(), API, cfg, chart(), D, DEFAULT_CFG, LOCALE, proxied() (+14 more)

### Community 79 - "tasks.js"
Cohesion: 0.26
Nodes (16): toCounts(), requireActive(), workers(), cancelTask(), createTask(), deleteTask(), derive(), getTask() (+8 more)

### Community 80 - "auth.js"
Cohesion: 0.12
Nodes (27): allowedNetwork(), checkLocked(), clientIp(), failures, finishReset(), globalFails, hash(), HELLO_ERRORS (+19 more)

### Community 81 - "i18n.js"
Cohesion: 0.31
Nodes (5): applyDom(), populateSelect(), resolveLang(), setLang(), t()

### Community 82 - "ping.js"
Cohesion: 0.36
Nodes (5): pingOnce(), sample(), samples, start(), tick()

### Community 83 - "CoreAudio.Mixer"
Cohesion: 0.14
Nodes (7): CoreAudio, IAudioMeterInformation, IAudioSessionEnumerator, IAudioSessionManager2, IMMDevice, IMMDeviceCollection, IMMDeviceEnumerator

### Community 84 - "editor.js"
Cohesion: 0.06
Nodes (98): actionFields(), ACTIONS, activeRules, addShortcut(), addWidget(), apiFetch(), appearanceEditor(), applyLanguageUi() (+90 more)

### Community 85 - "security.test.mjs"
Cohesion: 0.16
Nodes (8): [port, label, ...models], seen, [port, kind, label, keyArg, ...rest], seen, APP, raw(), srv, TMP

### Community 87 - "Helper.Dispatch"
Cohesion: 0.12
Nodes (5): Args, Helper, Listen, Session, Sound

### Community 88 - "calendar.js"
Cohesion: 0.13
Nodes (29): DAY_CODES, daysIn(), dow(), duration(), expand(), findZone(), fmtCache, lastGood (+21 more)

### Community 89 - "portable.js"
Cohesion: 0.16
Nodes (25): ALIAS, audioMixer(), audioSet(), audioSnapshot(), available, batteries(), call(), has (+17 more)

### Community 90 - "IntPtr"
Cohesion: 0.13
Nodes (7): Batteries, DEVMODE, DEVPROPKEY, Display, PHYSICAL_MONITOR, POINT, SP_DEVINFO_DATA

### Community 91 - "rules.js"
Cohesion: 0.13
Nodes (21): act(), active, allowed(), check(), clock(), compare(), evaluate(), extra (+13 more)

### Community 93 - "ai-work.js"
Cohesion: 0.15
Nodes (24): refresh(), home(), alive(), base(), candidates, codexCwd, codexDetails, currentSessions() (+16 more)

### Community 94 - "helper.cs"
Cohesion: 0.09
Nodes (6): TetherDesk, IPropertyStore, MMDeviceEnumeratorCom, PolicyConfigCom, PropKey, PropVariant

### Community 95 - "core.js"
Cohesion: 0.12
Nodes (20): audio, fallbackRoutes, killAllowedError, media, nativeCall(), obs, privacy, pushSet() (+12 more)

### Community 96 - "push.js"
Cohesion: 0.15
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

### Community 102 - "desk-ai.test.mjs"
Cohesion: 0.24
Nodes (9): APP, call(), DATA, HOME, pendingItems(), sleep(), srv, TMP (+1 more)

### Community 104 - "charge.js"
Cohesion: 0.33
Nodes (5): check(), decide(), haSwitch(), start(), switchPower()

### Community 105 - "desk/controls.js"
Cohesion: 0.08
Nodes (64): lockWorkstation(), act(), action(), actionResults, applyProfile(), audio(), call(), coreRun() (+56 more)

### Community 107 - "mount"
Cohesion: 0.23
Nodes (16): mount(), addMsg(), apply(), deviceCard(), fillDevices(), fillModels(), refresh(), refreshGrid() (+8 more)

### Community 108 - "commands.js"
Cohesion: 0.47
Nodes (5): get(), killTree(), results, runCommand(), running

### Community 111 - "radio.js"
Cohesion: 0.12
Nodes (35): controlRadioMedia(), effectiveMedia(), listen(), cacheKey(), check(), cleanName(), countries(), directory() (+27 more)

### Community 112 - "spotify.js"
Cohesion: 0.24
Nodes (22): setSetting(), access(), act(), api(), b64u(), begin(), clientId(), complete() (+14 more)

### Community 113 - "Keys"
Cohesion: 0.17
Nodes (5): INPUT, InputUnion, KEYBDINPUT, Keys, MOUSEINPUT

### Community 114 - "grid.test.mjs"
Cohesion: 0.14
Nodes (9): cookie(), req(), req(), APP, hub, llamaless, req(), TMP (+1 more)

### Community 115 - "desk/ai.js"
Cohesion: 0.16
Nodes (15): fail(), approvalItems(), decide(), HOOK_PATH, markPanelSeen(), start(), stop(), readJson() (+7 more)

### Community 116 - "native/index.js"
Cohesion: 0.26
Nodes (12): available, call(), CS, dllPath(), failAll(), pending, powershell(), ready() (+4 more)

### Community 117 - "ha.js"
Cohesion: 0.21
Nodes (19): captureProfile(), base(), entitiesOf(), ha(), haCfg(), haWidgets(), message(), read() (+11 more)

### Community 118 - "getSetting"
Cohesion: 0.13
Nodes (24): hasPasscode(), getSetting(), ROUTES, start(), seedWeather(), DERP, devicesWithLocations(), geoGet (+16 more)

### Community 119 - "fan.test.mjs"
Cohesion: 0.23
Nodes (10): APP, FANDIR, fanState(), req(), settled(), sleep(), stop(), TMP (+2 more)

### Community 120 - "desk/fans.js"
Cohesion: 0.32
Nodes (7): allowKill(), WIDGETS, widgets(), ORDER, routes, snapshot(), switchAllowed()

### Community 121 - "friends.test.mjs"
Cohesion: 0.22
Nodes (5): APP, procs, sleep(), TMP, up()

### Community 122 - "server/terminal.js"
Cohesion: 0.25
Nodes (7): armOrphanTimer(), attach(), create(), kill(), killAll(), sessions, SHELLS

### Community 123 - "desk-controls.test.mjs"
Cohesion: 0.23
Nodes (8): APP, cmd(), get(), post(), req(), sleep(), TMP, up()

### Community 124 - "e2e-providers.test.mjs"
Cohesion: 0.22
Nodes (7): APP, M, procs, SCRATCH, sleep(), TMP, waitFor()

### Community 125 - "Interfaces"
Cohesion: 0.20
Nodes (9): Config (`server/desk/config.js`, core worker), Desk panel: build contract, Events / push (`server/desk/push.js`, core worker), Interfaces, Native helper (`server/desk/native/index.js`, control-deck worker), Router (`server/desk/index.js`, core worker), Rules for every worker, URLs (+1 more)

### Community 126 - "bench.mjs"
Cohesion: 0.25
Nodes (6): APP, bench(), pct(), procs, TMP, chat()

### Community 127 - "ref_node_os"
Cohesion: 0.33
Nodes (4): child, env, [major, minor], root

### Community 128 - "batteries.js"
Cohesion: 0.47
Nodes (5): devices, kindOf(), read(), routes, snapshot()

### Community 129 - "engine.js"
Cohesion: 0.43
Nodes (7): baseWeight(), conditions(), describe(), gb(), KINDS, recommend(), toPercents()

## Knowledge Gaps
- **2 isolated node(s):** `tethernet/net`, `tethernet`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 735 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **32 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `paused()` connect `rules.js` to `t`?**
  _High betweenness centrality (0.168) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `$` (e.g. with `loadProcs()` and `netMax()`) actually correct?**
  _`$` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `tethernet/net`, `tethernet` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `main.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11711711711711711 - nodes in this community are weakly interconnected._
- **Why does `syncPauseUi()` connect `t` to `rules.js`?**
  _High betweenness centrality (0.168) - this node is a cross-community bridge._
- **Should `server/hub.js` be split into smaller, more focused modules?**
  _Cohesion score 0.09878048780487805 - nodes in this community are weakly interconnected._
- **Why does `$` connect `$` to `widgets/pc.js`, `api`, `h`, `basic.js`, `widgets/pc.js`, `editor.js`, `t`?**
  _High betweenness centrality (0.158) - this node is a cross-community bridge._