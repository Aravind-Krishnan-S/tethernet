# Graph Report - tether  (2026-11-16)

## Corpus Check
- 157 files · ~215,970 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 29 file(s) not represented in the graph (top: (none) 7, .xml 7, .css 5)

## Summary
- 2579 nodes · 6563 edges · 127 communities (95 shown, 32 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 154 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `92187279`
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
- ref_node_fs
- package.json
- api
- Tethernet
- updates
- Changelog
- Benchmarks
- Review (shark panel) — summary
- ref_node_os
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
- desk/index.js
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
- act
- tasks.js
- auth.js
- i18n.js
- ping.js
- CoreAudio.Mixer
- editor.js
- native/index.js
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
- desk/index.js
- desk/ai.js
- ai-util.js
- ha.js
- location.js
- fan.test.mjs
- scripts
- grid.test.mjs
- server/terminal.js
- desk-controls.test.mjs
- e2e-providers.test.mjs
- friends.test.mjs
- bench.mjs

## God Nodes (most connected - your core abstractions)
1. `$` - 220 edges
2. `h()` - 112 edges
3. `icon()` - 80 edges
4. `clear()` - 80 edges
5. `api()` - 73 edges
6. `toast()` - 63 edges
7. `h()` - 43 edges
8. `t()` - 42 edges
9. `mount()` - 39 edges
10. `create()` - 38 edges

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

## Communities (127 total, 32 thin omitted)

### Community 0 - "main.js"
Cohesion: 0.12
Nodes (36): stopAutoShare(), clear(), mark(), appOffs, authScreen(), boot(), connDots, cycleTheme() (+28 more)

### Community 1 - "server/hub.js"
Cohesion: 0.10
Nodes (35): appendOutput(), authWorker(), checkSyncKey(), createWorker(), fans(), fansByWorker, finishJob(), freshFans() (+27 more)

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
Nodes (38): bearerRoutes, BIG_BODY(), BODY_LIMIT, gridWss, handle(), ICONS, listen(), MIME (+30 more)

### Community 10 - "obs.js"
Cohesion: 0.19
Nodes (20): authAnswer(), buildDeck(), deckAct(), deckAllowed(), deckSnapshot(), empty(), ensure(), obsCfg() (+12 more)

### Community 11 - "e2e.test.mjs"
Cohesion: 0.13
Nodes (12): items, out, root, { version }, APP, jobDone(), procs, sleep() (+4 more)

### Community 12 - "ref_node_path"
Cohesion: 0.09
Nodes (27): closeProcess(), ICON_DIR, launch(), listApps(), runPs(), runPsCommand(), BIND, DATA_DIR (+19 more)

### Community 13 - "mount"
Cohesion: 0.25
Nodes (15): css(), socketUrl(), loadXterm(), mount(), attach(), endSession(), fitNow(), newSession() (+7 more)

### Community 15 - "grid.js"
Cohesion: 0.13
Nodes (28): favorites(), setFavorite(), session(), getSetting(), setSetting(), addModelDir(), bins(), carry() (+20 more)

### Community 16 - "README.md"
Cohesion: 0.25
Nodes (5): Build, Tethernet apps, Things to know, Contributing, Architecture

### Community 24 - "mount"
Cohesion: 0.18
Nodes (29): autoShareEnabled(), geoAvailable(), setAutoShare(), shareOnce(), startAutoShare(), ago(), distance(), initials() (+21 more)

### Community 25 - "$"
Cohesion: 0.03
Nodes (94): $, activeSet(), applyBrightness(), applyBurnIn(), applyDisplay(), approvals, approvalShown, artTint (+86 more)

### Community 26 - "mount"
Cohesion: 0.10
Nodes (50): loadAppIcons(), alpha(), chart(), build(), charts, mq, sizeOf(), style (+42 more)

### Community 27 - "ref_node_fs"
Cohesion: 0.16
Nodes (8): [port, label, ...models], seen, [port, kind, label, keyArg, ...rest], seen, APP, raw(), srv, TMP

### Community 28 - "package.json"
Cohesion: 0.08
Nodes (30): bin, tethernet, dependencies, leaflet@^1.9.4, lucide-static@^1.67.0, @lydell/node-pty@1.2.0-beta.18, qrcode@1.5.4, uplot@^1.6.32 (+22 more)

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

### Community 35 - "ref_node_os"
Cohesion: 0.15
Nodes (8): child, env, [major, minor], root, APP, hub, req(), TMP

### Community 39 - "copyText"
Cohesion: 0.15
Nodes (19): counts(), createDistribute(), ensureAlloc(), equalSplit(), itemCount(), normalize(), renderDevices(), renderRec() (+11 more)

### Community 40 - "docker.js"
Cohesion: 0.17
Nodes (20): act(), controlEnabled(), findClis(), firstLine(), fmt(), fmtBytes(), isPodman(), jsonItems() (+12 more)

### Community 41 - "PreserveSig"
Cohesion: 0.09
Nodes (4): IAudioCaptureClient, IAudioClient, IAudioSessionControl2, ISimpleAudioVolume

### Community 42 - "server/friends.js"
Cohesion: 0.11
Nodes (45): Signed requests between hubs, home(), jobs, killTree(), splitArgs(), start(), job, accept() (+37 more)

### Community 43 - "ai-quota.js"
Cohesion: 0.14
Nodes (31): AGY_NAMES, claudeDelayMs(), CORE, external, findAgy(), findAntigravityEndpoints(), getOverview(), keepClaude() (+23 more)

### Community 45 - "basic.js"
Cohesion: 0.08
Nodes (42): armButton(), averageColor(), chart(), color(), cssVar(), currentProcessesSort(), fillIcon(), fmtMem() (+34 more)

### Community 46 - "h"
Cohesion: 0.18
Nodes (37): connectQr(), openConnectDialog(), busy(), busyNow(), clock(), copyText(), h(), icon() (+29 more)

### Community 47 - "main.rs"
Cohesion: 0.08
Nodes (12): CREATE_NO_WINDOW, device_name(), free_port(), get_state(), hidden(), Hub, main(), open_hub() (+4 more)

### Community 49 - "power.js"
Cohesion: 0.18
Nodes (22): Tethernet modules you may import (read only), topApps(), ALLOW_FILE, elevateFan(), FAN_MODES, fanStatus(), httpError(), INSTALLER (+14 more)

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
Cohesion: 0.13
Nodes (30): buzz(), decide(), fmtClock(), fmtDur(), fmtHM(), fmtReset(), fmtTime(), haptic() (+22 more)

### Community 56 - "default.json"
Cohesion: 0.33
Nodes (5): description, identifier, permissions, $schema, windows

### Community 58 - "start.js"
Cohesion: 0.80
Nodes (4): heading(), maybeOpen(), showNet(), step()

### Community 66 - "desk/index.js"
Cohesion: 0.32
Nodes (7): allowKill(), WIDGETS, widgets(), ORDER, routes, snapshot(), switchAllowed()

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
Cohesion: 0.15
Nodes (28): anyNeeds(), api(), applyState(), applyWork(), emit(), evDrain(), evMark(), evOffer() (+20 more)

### Community 75 - "desk/ai.js"
Cohesion: 0.18
Nodes (20): ask(), configureHook(), cut(), detailOf(), handleHook(), head(), hookCommand(), hookInstalled() (+12 more)

### Community 76 - "h"
Cohesion: 0.21
Nodes (27): evSeq, h(), actionsView(), audioView(), button(), chooser(), create(), render() (+19 more)

### Community 77 - "widgets/pc.js"
Cohesion: 0.07
Nodes (47): ago(), API, bridge, cfg, D, DEFAULT_CFG, gpuMem(), gpusOf() (+39 more)

### Community 78 - "act"
Cohesion: 0.16
Nodes (36): act(), action(), applyProfile(), audio(), call(), controlRadioMedia(), ensureTicker(), invalidate() (+28 more)

### Community 79 - "tasks.js"
Cohesion: 0.17
Nodes (24): baseWeight(), conditions(), describe(), gb(), KINDS, recommend(), toCounts(), toPercents() (+16 more)

### Community 80 - "auth.js"
Cohesion: 0.08
Nodes (38): Config (`server/desk/config.js`, core worker), Desk panel: build contract, Events / push (`server/desk/push.js`, core worker), Interfaces, Native helper (`server/desk/native/index.js`, control-deck worker), Router (`server/desk/index.js`, core worker), Rules for every worker, URLs (+30 more)

### Community 81 - "i18n.js"
Cohesion: 0.31
Nodes (5): applyDom(), populateSelect(), resolveLang(), setLang(), t()

### Community 82 - "ping.js"
Cohesion: 0.36
Nodes (5): pingOnce(), sample(), samples, start(), tick()

### Community 83 - "CoreAudio.Mixer"
Cohesion: 0.14
Nodes (8): CoreAudio, IAudioEndpointVolume, IAudioMeterInformation, IAudioSessionEnumerator, IAudioSessionManager2, IMMDevice, IMMDeviceCollection, IMMDeviceEnumerator

### Community 84 - "editor.js"
Cohesion: 0.06
Nodes (98): actionFields(), ACTIONS, activeRules, addShortcut(), addWidget(), apiFetch(), appearanceEditor(), applyLanguageUi() (+90 more)

### Community 85 - "native/index.js"
Cohesion: 0.16
Nodes (17): devices, kindOf(), read(), routes, snapshot(), available, call(), CS (+9 more)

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
Cohesion: 0.09
Nodes (9): Batteries, DEVMODE, DEVPROPKEY, Display, Midi, MIDIOUTCAPS, PHYSICAL_MONITOR, POINT (+1 more)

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
Cohesion: 0.13
Nodes (19): audio, fallbackRoutes, killAllowedError, media, nativeCall(), obs, obsSnapshot(), privacy (+11 more)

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
Nodes (34): lockWorkstation(), actionResults, coreRun(), describe(), DEVICE_OPS, duck, effectiveMedia(), execute() (+26 more)

### Community 107 - "mount"
Cohesion: 0.23
Nodes (16): mount(), addMsg(), apply(), deviceCard(), fillDevices(), fillModels(), refresh(), refreshGrid() (+8 more)

### Community 108 - "commands.js"
Cohesion: 0.38
Nodes (5): get(), killTree(), results, runCommand(), running

### Community 111 - "radio.js"
Cohesion: 0.12
Nodes (34): captureProfile(), listen(), cacheKey(), check(), cleanName(), countries(), directory(), DirectoryUnavailable (+26 more)

### Community 112 - "spotify.js"
Cohesion: 0.24
Nodes (20): access(), act(), api(), b64u(), begin(), clientId(), complete(), connected() (+12 more)

### Community 113 - "Keys"
Cohesion: 0.17
Nodes (5): INPUT, InputUnion, KEYBDINPUT, Keys, MOUSEINPUT

### Community 114 - "desk/index.js"
Cohesion: 0.23
Nodes (12): handle(), readBody(), ROUTES, start(), seedWeather(), devicesWithLocations(), deviceForIp(), loadStatus() (+4 more)

### Community 115 - "desk/ai.js"
Cohesion: 0.16
Nodes (15): fail(), approvalItems(), decide(), HOOK_PATH, markPanelSeen(), start(), stop(), readJson() (+7 more)

### Community 116 - "ai-util.js"
Cohesion: 0.26
Nodes (19): claudeExtra(), displayName(), limit(), parseAntigravityLegacy(), parseAntigravityLimits(), parseAntigravityPlan(), parseClaudeLimits(), parseCodexBar() (+11 more)

### Community 117 - "ha.js"
Cohesion: 0.28
Nodes (15): base(), entitiesOf(), ha(), haCfg(), haWidgets(), message(), read(), routes (+7 more)

### Community 118 - "location.js"
Cohesion: 0.22
Nodes (12): DERP, geoGet, geolocate(), geoSet, hostOf(), insert, isPublic(), latestBySource (+4 more)

### Community 119 - "fan.test.mjs"
Cohesion: 0.23
Nodes (10): APP, FANDIR, fanState(), req(), settled(), sleep(), stop(), TMP (+2 more)

### Community 120 - "scripts"
Cohesion: 0.17
Nodes (12): scripts, audit, bench, dev, pack:zip, start, test, test:ai (+4 more)

### Community 121 - "grid.test.mjs"
Cohesion: 0.14
Nodes (9): cookie(), req(), req(), APP, hub, llamaless, req(), TMP (+1 more)

### Community 122 - "server/terminal.js"
Cohesion: 0.29
Nodes (7): armOrphanTimer(), attach(), create(), kill(), killAll(), sessions, SHELLS

### Community 123 - "desk-controls.test.mjs"
Cohesion: 0.23
Nodes (8): APP, cmd(), get(), post(), req(), sleep(), TMP, up()

### Community 124 - "e2e-providers.test.mjs"
Cohesion: 0.22
Nodes (7): APP, M, procs, SCRATCH, sleep(), TMP, waitFor()

### Community 125 - "friends.test.mjs"
Cohesion: 0.22
Nodes (5): APP, procs, sleep(), TMP, up()

### Community 126 - "bench.mjs"
Cohesion: 0.25
Nodes (6): APP, bench(), pct(), procs, TMP, chat()

## Knowledge Gaps
- **2 isolated node(s):** `tethernet/net`, `tethernet`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 733 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **32 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `paused()` connect `rules.js` to `t`?**
  _High betweenness centrality (0.162) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `$` (e.g. with `loadProcs()` and `netMax()`) actually correct?**
  _`$` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `tethernet/net`, `tethernet` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `main.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11711711711711711 - nodes in this community are weakly interconnected._
- **Why does `syncPauseUi()` connect `t` to `rules.js`?**
  _High betweenness centrality (0.162) - this node is a cross-community bridge._
- **Should `server/hub.js` be split into smaller, more focused modules?**
  _Cohesion score 0.10256410256410256 - nodes in this community are weakly interconnected._
- **Why does `$` connect `$` to `api`, `h`, `basic.js`, `widgets/pc.js`, `editor.js`, `t`?**
  _High betweenness centrality (0.158) - this node is a cross-community bridge._