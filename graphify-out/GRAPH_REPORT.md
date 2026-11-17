# Graph Report - tether  (2026-11-17)

## Corpus Check
- 186 files · ~278,579 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 33 file(s) not represented in the graph (top: .css 9, (none) 7, .xml 7)

## Summary
- 3212 nodes · 8220 edges · 154 communities (120 shown, 34 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 234 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `1ac93ec8`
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
- server/friends.js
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
- docker.js
- PreserveSig
- server/friends.js
- ai-quota.js
- MainActivity.kt
- basic.js
- icon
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
- server/training.js
- screenshots.mjs
- Friends: connecting Tethernet hubs
- Keys
- Security policy
- 📱 Set up your phone
- 💻 Set up the PC
- IntPtr
- api
- ref_node_path
- h
- widgets/pc.js
- widgets/fans.js
- tasks.js
- auth.js
- i18n.js
- ping.js
- CoreAudio.Mixer
- editor.js
- createTraining
- Helper.Dispatch
- calendar.js
- training.test.mjs
- Display
- rules.js
- ai-work.js
- helper.cs
- core.js
- push.js
- MainActivity
- desk/pc.js
- BuiltInTailscale
- shortcuts.js
- desk/index.js
- hubhealth.js
- Windows
- charge.js
- desk/controls.js
- WebViewClient
- h
- temps.test.mjs
- radio.js
- spotify.js
- RemoteInput
- desk/lyrics.js
- IPolicyConfig
- db.js
- ha.js
- Keys
- fan.test.mjs
- desk-ai.test.mjs
- server/gpu.js
- server/terminal.js
- desk-controls.test.mjs
- docker.js
- Midi
- modellib.js
- desk/ai.js
- Remote desktop: build contract
- IAudioEndpointVolume
- e2e.test.mjs
- hub-health.test.mjs
- IMMDevice
- str
- security.test.mjs
- CoreAudio.FriendlyName
- Listen
- scripts
- views/health.js
- cookie
- models.test.mjs
- api
- training: what to build
- Batteries
- proxy.js
- e2e-providers.test.mjs
- friends.test.mjs
- Interfaces
- Privacy.Scan
- desk/fans.js
- tiles.js
- bench.mjs
- engine.js
- commands.js

## God Nodes (most connected - your core abstractions)
1. `$` - 222 edges
2. `h()` - 149 edges
3. `clear()` - 108 edges
4. `icon()` - 100 edges
5. `api()` - 93 edges
6. `mount()` - 80 edges
7. `toast()` - 77 edges
8. `h()` - 48 edges
9. `getSetting()` - 46 edges
10. `t()` - 42 edges

## Surprising Connections (you probably didn't know these)
- `Native helper (`server/desk/native/index.js`, control-deck worker)` --references--> `audio()`  [INFERRED]
  docs/DESK.md → server/desk/controls.js
- `Hub and AI tabs: build contract` --references--> `createModels()`  [INFERRED]
  docs/HUB-AI.md → public/js/views/models.js
- `models: what to build` --references--> `createModels()`  [INFERRED]
  docs/HUB-AI.md → public/js/views/models.js
- `Hub and AI tabs: build contract` --references--> `createTraining()`  [INFERRED]
  docs/HUB-AI.md → public/js/views/training.js
- `URLs` --references--> `authKey()`  [INFERRED]
  docs/DESK.md → server/ai.js

## Import Cycles
- 2-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/fans.js -> public/desk/panel/main.js`
- 2-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/controls.js -> public/desk/panel/main.js`
- 2-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/lyrics.js -> public/desk/panel/main.js`
- 2-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/stack.js -> public/desk/panel/main.js`
- 2-file cycle: `server/hub.js -> server/hubhealth.js -> server/hub.js`
- 3-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/fans.js -> public/desk/panel/widgets/helpers.js -> public/desk/panel/main.js`
- 3-file cycle: `public/desk/panel/main.js -> public/desk/panel/widgets/fans.js -> public/desk/panel/widgets/rings.js -> public/desk/panel/main.js`

## Communities (154 total, 34 thin omitted)

### Community 0 - "main.js"
Cohesion: 0.12
Nodes (33): stopAutoShare(), mark(), appOffs, authScreen(), boot(), connDots, cycleTheme(), errorLine() (+25 more)

### Community 1 - "server/hub.js"
Cohesion: 0.12
Nodes (28): appendOutput(), fans(), fansByWorker, finishJob(), freshFans(), hubFetch(), JOB_COLS, lostOrRetry() (+20 more)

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
Cohesion: 0.10
Nodes (24): resetGpu(), appAcc, ASUS_MODES, cpuTimes(), gpuAcc, handleTick(), history(), insertApp (+16 more)

### Community 6 - "server/ai.js"
Cohesion: 0.14
Nodes (29): authKey(), begin(), cfg(), chunk(), createKey(), dev(), devices, dispatch() (+21 more)

### Community 7 - "tether-worker.js"
Cohesion: 0.07
Nodes (49): AI_KEYS, AI_MODELS, AI_PATHS, AI_SLOTS, aiEngines, aiLoop(), args, authHeaders() (+41 more)

### Community 8 - "lib.js"
Cohesion: 0.19
Nodes (23): ApiError, append(), clear(), store, pool(), putFile(), fileIcon(), mount() (+15 more)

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
Cohesion: 0.15
Nodes (22): alpha(), build(), charts, css(), mq, sizeOf(), style, tooltipPlugin() (+14 more)

### Community 15 - "server/friends.js"
Cohesion: 0.18
Nodes (39): Signed requests between hubs, accept(), b64u(), bye(), call(), check(), checkUrl(), cleanName() (+31 more)

### Community 16 - "README.md"
Cohesion: 0.25
Nodes (5): Build, Tethernet apps, Things to know, Contributing, Architecture

### Community 22 - "fan-helper.ps1"
Cohesion: 0.33
Nodes (5): Invoke-FanRequest(), Read-ManualValue(), Read-PerfMode(), Set-Result(), Test-Reparse()

### Community 24 - "mount"
Cohesion: 0.19
Nodes (28): autoShareEnabled(), geoAvailable(), setAutoShare(), shareOnce(), startAutoShare(), ago(), distance(), osIcon() (+20 more)

### Community 25 - "$"
Cohesion: 0.03
Nodes (95): $, activeSet(), applyBrightness(), applyBurnIn(), applyDisplay(), approvals, approvalShown, artTint (+87 more)

### Community 26 - "mount"
Cohesion: 0.13
Nodes (42): loadAppIcons(), chart(), COLORS, engineLine(), gpuColor(), gpuKind(), gpuMemory(), gpuShortName() (+34 more)

### Community 27 - "ref_node_child_process"
Cohesion: 0.08
Nodes (17): child, env, [major, minor], root, items, out, root, { version } (+9 more)

### Community 28 - "package.json"
Cohesion: 0.08
Nodes (30): bin, tethernet, dependencies, leaflet@^1.9.4, lucide-static@^1.67.0, @lydell/node-pty@1.2.0-beta.18, qrcode@1.5.4, uplot@^1.6.32 (+22 more)

### Community 29 - "input.js"
Cohesion: 0.05
Nodes (56): devices, kindOf(), read(), routes, snapshot(), available, call(), CS (+48 more)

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

### Community 40 - "docker.js"
Cohesion: 0.17
Nodes (21): obsSnapshot(), authAnswer(), buildDeck(), deckAct(), deckAllowed(), deckSnapshot(), empty(), ensure() (+13 more)

### Community 41 - "PreserveSig"
Cohesion: 0.10
Nodes (4): IAudioCaptureClient, IAudioClient, IAudioSessionControl2, ISimpleAudioVolume

### Community 42 - "server/friends.js"
Cohesion: 0.08
Nodes (28): AuSplitter, Bits, findNal(), NAL, parseSps(), startCodes(), unescape(), buildArgs() (+20 more)

### Community 43 - "ai-quota.js"
Cohesion: 0.13
Nodes (31): AGY_NAMES, claudeDelayMs(), CORE, external, findAgy(), findAntigravityEndpoints(), getOverview(), keepClaude() (+23 more)

### Community 45 - "basic.js"
Cohesion: 0.08
Nodes (41): armButton(), averageColor(), chart(), color(), cssVar(), currentProcessesSort(), fillIcon(), fmtMem() (+33 more)

### Community 46 - "icon"
Cohesion: 0.14
Nodes (38): Rules for everyone, connectQr(), openConnectDialog(), busy(), busyNow(), clock(), copyText(), icon() (+30 more)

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
Nodes (44): ACTIONS, blankToNull(), CAT, CLASS_DEFAULTS, COLS, counterpart(), DEFAULT_PAGES, DEFAULT_PING_HOST (+36 more)

### Community 52 - "resources"
Cohesion: 0.06
Nodes (30): app, security, windows, withGlobalTauri, build, frontendDist, bundle, active (+22 more)

### Community 54 - "windows/package.json"
Cohesion: 0.14
Nodes (14): description, devDependencies, @tauri-apps/cli@2.12.4, license, name, private, scripts, build (+6 more)

### Community 55 - "t"
Cohesion: 0.13
Nodes (30): buzz(), decide(), fmtClock(), fmtDur(), fmtHM(), fmtReset(), fmtTime(), haptic() (+22 more)

### Community 56 - "default.json"
Cohesion: 0.33
Nodes (5): description, identifier, permissions, $schema, windows

### Community 58 - "start.js"
Cohesion: 0.80
Nodes (4): heading(), maybeOpen(), showNet(), step()

### Community 66 - "server/training.js"
Cohesion: 0.09
Nodes (53): absorb(), addressOf(), best(), bestIp(), buildCommand(), cancelAll(), CHECK, checks (+45 more)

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

### Community 73 - "IntPtr"
Cohesion: 0.15
Nodes (3): AppUi, LASTINPUTINFO, POINT

### Community 74 - "api"
Cohesion: 0.14
Nodes (29): anyNeeds(), api(), applyState(), applyWork(), emit(), evDrain(), evMark(), evOffer() (+21 more)

### Community 75 - "ref_node_path"
Cohesion: 0.15
Nodes (21): approvalItems(), ask(), configureHook(), cut(), detailOf(), handleHook(), head(), hookCommand() (+13 more)

### Community 76 - "h"
Cohesion: 0.21
Nodes (27): evSeq, h(), actionsView(), audioView(), button(), chooser(), create(), render() (+19 more)

### Community 77 - "widgets/pc.js"
Cohesion: 0.19
Nodes (19): ago(), cfg, D, DEFAULT_CFG, LOCALE, proxied(), safeFetch(), sizeCanvas() (+11 more)

### Community 78 - "widgets/fans.js"
Cohesion: 0.16
Nodes (16): API, media, W, create(), render(), create(), lyricsView(), build() (+8 more)

### Community 79 - "tasks.js"
Cohesion: 0.26
Nodes (16): toCounts(), requireActive(), workers(), cancelTask(), createTask(), deleteTask(), derive(), getTask() (+8 more)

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
Cohesion: 0.23
Nodes (3): CoreAudio, IAudioMeterInformation, IAudioSessionEnumerator

### Community 84 - "editor.js"
Cohesion: 0.06
Nodes (98): actionFields(), ACTIONS, activeRules, addShortcut(), addWidget(), apiFetch(), appearanceEditor(), applyLanguageUi() (+90 more)

### Community 85 - "createTraining"
Cohesion: 0.13
Nodes (30): COLORS, createTraining(), countGrid(), drawBody(), drawCharts(), drawDevices(), drawDevicesIfChanged(), drawGrid() (+22 more)

### Community 87 - "Helper.Dispatch"
Cohesion: 0.17
Nodes (3): Args, Helper, Sound

### Community 88 - "calendar.js"
Cohesion: 0.12
Nodes (30): current(), DAY_CODES, daysIn(), dow(), duration(), expand(), findZone(), fmtCache (+22 more)

### Community 89 - "training.test.mjs"
Cohesion: 0.11
Nodes (22): APP, ARGV, argvOf(), BIN, envOf(), getRun(), HOSTILE, hubProc (+14 more)

### Community 90 - "Display"
Cohesion: 0.17
Nodes (3): DEVMODE, Display, PHYSICAL_MONITOR

### Community 91 - "rules.js"
Cohesion: 0.13
Nodes (21): act(), active, allowed(), check(), clock(), compare(), evaluate(), extra (+13 more)

### Community 93 - "ai-work.js"
Cohesion: 0.15
Nodes (22): askClaudeToRefresh(), home(), run(), walk(), alive(), base(), candidates, codexCwd (+14 more)

### Community 94 - "helper.cs"
Cohesion: 0.09
Nodes (4): TetherDesk, IAudioSessionManager2, MMDeviceEnumeratorCom, PolicyConfigCom

### Community 95 - "core.js"
Cohesion: 0.11
Nodes (21): audio, fallbackRoutes, killAllowedError, media, nativeCall(), obs, privacy, pushSet() (+13 more)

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

### Community 101 - "desk/index.js"
Cohesion: 0.15
Nodes (22): hasPasscode(), getSetting(), seedWeather(), DERP, devicesWithLocations(), geoGet, geolocate(), geoSet (+14 more)

### Community 102 - "hubhealth.js"
Cohesion: 0.07
Nodes (53): health: what to build, adjust(), adjustFor(), allowJobs(), average(), clean(), cpusOf(), decorate() (+45 more)

### Community 104 - "charge.js"
Cohesion: 0.33
Nodes (5): check(), decide(), haSwitch(), start(), switchPower()

### Community 105 - "desk/controls.js"
Cohesion: 0.08
Nodes (64): lockWorkstation(), act(), action(), actionResults, applyProfile(), audio(), call(), coreRun() (+56 more)

### Community 107 - "h"
Cohesion: 0.21
Nodes (20): h(), mount(), addMsg(), apply(), deviceCard(), fillDevices(), fillModels(), refresh() (+12 more)

### Community 108 - "temps.test.mjs"
Cohesion: 0.18
Nodes (10): APP, cpuTemp(), FANDIR, hub, req(), sleep(), temps, timer (+2 more)

### Community 111 - "radio.js"
Cohesion: 0.12
Nodes (35): controlRadioMedia(), effectiveMedia(), listen(), cacheKey(), check(), cleanName(), countries(), directory() (+27 more)

### Community 112 - "spotify.js"
Cohesion: 0.24
Nodes (22): setSetting(), access(), act(), api(), b64u(), begin(), clientId(), complete() (+14 more)

### Community 113 - "RemoteInput"
Cohesion: 0.15
Nodes (5): MonitorEnumProc, MONITORINFOEX, MOUSEINPUT, RECT, RemoteInput

### Community 114 - "desk/lyrics.js"
Cohesion: 0.26
Nodes (11): cache, fetchLyrics(), get(), norm(), parseLrc(), pick(), resetForTest(), splitTrack() (+3 more)

### Community 116 - "db.js"
Cohesion: 0.11
Nodes (22): closeProcess(), favorites(), ICON_DIR, launch(), listApps(), runPs(), runPsCommand(), setFavorite() (+14 more)

### Community 117 - "ha.js"
Cohesion: 0.21
Nodes (19): captureProfile(), base(), entitiesOf(), ha(), haCfg(), haWidgets(), message(), read() (+11 more)

### Community 118 - "Keys"
Cohesion: 0.19
Nodes (4): INPUT, InputUnion, KEYBDINPUT, Keys

### Community 119 - "fan.test.mjs"
Cohesion: 0.23
Nodes (10): APP, FANDIR, fanState(), req(), settled(), sleep(), stop(), TMP (+2 more)

### Community 120 - "desk-ai.test.mjs"
Cohesion: 0.24
Nodes (9): APP, call(), DATA, HOME, pendingItems(), sleep(), srv, TMP (+1 more)

### Community 121 - "server/gpu.js"
Cohesion: 0.13
Nodes (20): computeGpu(), ENGINE_NAMES, engineName(), numOrNull(), nvidiaSensors(), parsePmon(), parseSmiQuery(), pollSmi() (+12 more)

### Community 122 - "server/terminal.js"
Cohesion: 0.25
Nodes (7): armOrphanTimer(), attach(), create(), kill(), killAll(), sessions, SHELLS

### Community 123 - "desk-controls.test.mjs"
Cohesion: 0.23
Nodes (8): APP, cmd(), get(), post(), req(), sleep(), TMP, up()

### Community 124 - "docker.js"
Cohesion: 0.17
Nodes (20): act(), controlEnabled(), findClis(), firstLine(), fmt(), fmtBytes(), isPodman(), jsonItems() (+12 more)

### Community 126 - "modellib.js"
Cohesion: 0.05
Nodes (75): models: what to build, session(), addModelDir(), bins(), carry(), err(), fail(), findBin() (+67 more)

### Community 127 - "desk/ai.js"
Cohesion: 0.16
Nodes (18): fail(), decide(), HOOK_PATH, start(), stop(), readJson(), refresh(), routes (+10 more)

### Community 128 - "Remote desktop: build contract"
Cohesion: 0.25
Nodes (7): Client → server (text JSON, all optional except where noted), Pipeline, Remote desktop: build contract, Rules for everyone, Server → client, WebSocket `/ws/remote`, Who builds what (never edit another owner's files)

### Community 130 - "e2e.test.mjs"
Cohesion: 0.24
Nodes (7): APP, jobDone(), procs, sleep(), TMP, up(), waitFor()

### Community 131 - "hub-health.test.mjs"
Cohesion: 0.11
Nodes (19): adj(), APP, at(), bad(), bat(), dataDir, day, dev() (+11 more)

### Community 132 - "IMMDevice"
Cohesion: 0.24
Nodes (3): IMMDevice, IMMDeviceCollection, IMMDeviceEnumerator

### Community 133 - "str"
Cohesion: 0.27
Nodes (19): claudeExtra(), displayName(), limit(), parseAntigravityLegacy(), parseAntigravityLimits(), parseAntigravityPlan(), parseClaudeLimits(), parseCodexBar() (+11 more)

### Community 134 - "security.test.mjs"
Cohesion: 0.15
Nodes (9): [port, label, ...models], seen, [port, kind, label, keyArg, ...rest], seen, APP, call(), raw(), srv (+1 more)

### Community 135 - "CoreAudio.FriendlyName"
Cohesion: 0.33
Nodes (3): IPropertyStore, PropKey, PropVariant

### Community 137 - "scripts"
Cohesion: 0.17
Nodes (12): scripts, audit, bench, dev, pack:zip, start, test, test:ai (+4 more)

### Community 138 - "views/health.js"
Cohesion: 0.17
Nodes (18): Hub and AI tabs: build contract, duration(), bolt(), createHealth(), load(), render(), DAY_LONG, DAYS (+10 more)

### Community 139 - "cookie"
Cohesion: 0.17
Nodes (9): cookie(), req(), APP, hub, req(), TMP, req(), req() (+1 more)

### Community 140 - "models.test.mjs"
Cohesion: 0.14
Nodes (13): APP, call(), dl(), fakeReq, FULL, HOME, log, MD (+5 more)

### Community 141 - "api"
Cohesion: 0.13
Nodes (34): appIcon(), api(), initials(), listeners, live, mount(), filtered(), launch() (+26 more)

### Community 142 - "training: what to build"
Cohesion: 0.29
Nodes (11): training: what to build, authWorker(), cancelJob(), checkSyncKey(), createWorker(), getJob(), httpError(), listJobs() (+3 more)

### Community 143 - "Batteries"
Cohesion: 0.35
Nodes (3): Batteries, DEVPROPKEY, SP_DEVINFO_DATA

### Community 144 - "proxy.js"
Cohesion: 0.27
Nodes (6): ALLOWED_HOSTS, fetchFeed(), isPublicAddress(), lookup(), MAX_RESPONSE_BYTES, validTarget()

### Community 145 - "e2e-providers.test.mjs"
Cohesion: 0.22
Nodes (7): APP, M, procs, SCRATCH, sleep(), TMP, waitFor()

### Community 146 - "friends.test.mjs"
Cohesion: 0.22
Nodes (5): APP, procs, sleep(), TMP, up()

### Community 147 - "Interfaces"
Cohesion: 0.22
Nodes (8): Config (`server/desk/config.js`, core worker), Desk panel: build contract, Events / push (`server/desk/push.js`, core worker), Interfaces, Native helper (`server/desk/native/index.js`, control-deck worker), Router (`server/desk/index.js`, core worker), Rules for every worker, Where things live

### Community 149 - "desk/fans.js"
Cohesion: 0.32
Nodes (7): allowKill(), WIDGETS, widgets(), ORDER, routes, snapshot(), switchAllowed()

### Community 150 - "tiles.js"
Cohesion: 0.28
Nodes (7): DIR, download(), inflight, serve(), slot(), VERSION, waiting

### Community 151 - "bench.mjs"
Cohesion: 0.25
Nodes (6): APP, bench(), pct(), procs, TMP, chat()

### Community 152 - "engine.js"
Cohesion: 0.43
Nodes (7): baseWeight(), conditions(), describe(), gb(), KINDS, recommend(), toPercents()

### Community 153 - "commands.js"
Cohesion: 0.43
Nodes (6): get(), killTree(), results, runCommand(), running, clamp()

## Knowledge Gaps
- **2 isolated node(s):** `tethernet/net`, `tethernet`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 886 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **34 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `$` connect `$` to `widgets/pc.js`, `api`, `h`, `basic.js`, `widgets/pc.js`, `widgets/fans.js`, `editor.js`, `t`?**
  _High betweenness centrality (0.144) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `$` (e.g. with `loadProcs()` and `netMax()`) actually correct?**
  _`$` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `tethernet/net`, `tethernet` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `main.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11764705882352941 - nodes in this community are weakly interconnected._
- **Why does `paused()` connect `rules.js` to `t`?**
  _High betweenness centrality (0.132) - this node is a cross-community bridge._
- **Should `server/hub.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11827956989247312 - nodes in this community are weakly interconnected._
- **Why does `syncPauseUi()` connect `t` to `rules.js`?**
  _High betweenness centrality (0.132) - this node is a cross-community bridge._