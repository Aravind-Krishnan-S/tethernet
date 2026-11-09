# Graph Report - tether  (2026-11-09)

## Corpus Check
- 100 files · ~75,635 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 24 file(s) not represented in the graph (top: .xml 7, (none) 6, .bat 3)

## Summary
- 1092 nodes · 2626 edges · 69 communities (49 shown, 20 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 35 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `497bafd8`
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
- auth.js
- e2e.test.mjs
- db.js
- mount
- CLAUDE.md
- server/apps.js
- Tether
- Get-TetherGpus
- fan-helper.ps1
- mount
- h
- mount
- ref_node_fs
- package.json
- icon
- server/terminal.js
- updates
- Changelog
- Benchmarks
- Review (shark panel) — summary
- e2e-providers.test.mjs
- CODE_OF_CONDUCT.md
- createDistribute
- server/security.js
- ref_node_child_process
- server/friends.js
- friends.test.mjs
- MainActivity.kt
- server/gpu.js
- clear
- main.rs
- power.js
- main.go
- tasks.js
- resources
- windows/package.json
- lib.js
- default.json
- start.js
- tethernet
- tethernet/net
- BuiltInTailscale.kt
- requireActive
- tiles.js
- ref_node_fs

## God Nodes (most connected - your core abstractions)
1. `h()` - 108 edges
2. `clear()` - 76 edges
3. `icon()` - 75 edges
4. `api()` - 72 edges
5. `toast()` - 63 edges
6. `mount()` - 38 edges
7. `mount()` - 31 edges
8. `ago()` - 28 edges
9. `mount()` - 25 edges
10. `mount()` - 24 edges

## Surprising Connections (you probably didn't know these)
- `Handshake` --references--> `h()`  [INFERRED]
  docs/FRIENDS.md → public/js/lib.js
- `Signed requests between hubs` --references--> `handshake()`  [INFERRED]
  docs/FRIENDS.md → server/friends.js
- `Signed requests between hubs` --references--> `ping()`  [INFERRED]
  docs/FRIENDS.md → server/friends.js
- `Signed requests between hubs` --references--> `bye()`  [INFERRED]
  docs/FRIENDS.md → server/friends.js
- `stepTwo()` --indirect_call--> `err()`  [INFERRED]
  public/js/main.js → server/ai.js

## Import Cycles
- None detected.

## Communities (69 total, 20 thin omitted)

### Community 0 - "main.js"
Cohesion: 0.11
Nodes (28): stopAutoShare(), mark(), appOffs, boot(), connDots, cycleTheme(), lockLaptop(), MORE (+20 more)

### Community 1 - "server/hub.js"
Cohesion: 0.13
Nodes (25): appendOutput(), fans(), fansByWorker, finishJob(), freshFans(), hubFetch(), JOB_COLS, lostOrRetry() (+17 more)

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
Nodes (20): appAcc, ASUS_MODES, gpuAcc, history(), insertApp, insertGpu, insertSample, lastAppWrite (+12 more)

### Community 6 - "server/ai.js"
Cohesion: 0.14
Nodes (30): authKey(), begin(), cfg(), chunk(), createKey(), dev(), devices, dispatch() (+22 more)

### Community 7 - "tether-worker.js"
Cohesion: 0.08
Nodes (39): AI_KEYS, AI_MODELS, AI_PATHS, AI_SLOTS, aiEngines, aiLoop(), args, authHeaders() (+31 more)

### Community 8 - "lib.js"
Cohesion: 0.23
Nodes (20): api(), ApiError, pool(), putFile(), fileIcon(), mount(), applyTab(), entryRow() (+12 more)

### Community 9 - "index.js"
Cohesion: 0.10
Nodes (26): bearerRoutes, BIG_BODY(), BODY_LIMIT, handle(), ICONS, listen(), MIME, NM (+18 more)

### Community 10 - "auth.js"
Cohesion: 0.09
Nodes (34): allowedNetwork(), checkLocked(), clientIp(), cookie(), failures, finishReset(), globalFails, hash() (+26 more)

### Community 11 - "e2e.test.mjs"
Cohesion: 0.24
Nodes (7): APP, jobDone(), procs, sleep(), TMP, up(), waitFor()

### Community 12 - "db.js"
Cohesion: 0.17
Nodes (11): BIND, DATA_DIR, PORT, PUBLIC_DIR, ROOT, db, getStmt, prune() (+3 more)

### Community 13 - "mount"
Cohesion: 0.36
Nodes (12): socketUrl(), mount(), attach(), endSession(), fitNow(), newSession(), paste(), refreshSessions() (+4 more)

### Community 15 - "server/apps.js"
Cohesion: 0.25
Nodes (9): closeProcess(), favorites(), ICON_DIR, launch(), listApps(), runPs(), runPsCommand(), setFavorite() (+1 more)

### Community 16 - "Tether"
Cohesion: 0.05
Nodes (32): Build, Tethernet apps, Things to know, Contributing, Architecture, Friends: connecting Tethernet hubs, Handshake, Invite link (+24 more)

### Community 24 - "mount"
Cohesion: 0.19
Nodes (28): autoShareEnabled(), geoAvailable(), setAutoShare(), shareOnce(), startAutoShare(), ago(), distance(), osIcon() (+20 more)

### Community 25 - "h"
Cohesion: 0.21
Nodes (18): icon(), gb(), mount(), codeBlock(), jobDetail(), loadJob(), refresh(), renderJobs() (+10 more)

### Community 26 - "mount"
Cohesion: 0.10
Nodes (47): loadAppIcons(), alpha(), chart(), build(), charts, css(), mq, sizeOf() (+39 more)

### Community 27 - "ref_node_fs"
Cohesion: 0.15
Nodes (8): [port, label, ...models], seen, [port, kind, label, keyArg, ...rest], seen, APP, raw(), srv, TMP

### Community 28 - "package.json"
Cohesion: 0.06
Nodes (42): bin, tethernet, dependencies, leaflet@^1.9.4, lucide-static@^1.67.0, @lydell/node-pty@1.2.0-beta.18, qrcode@1.5.4, uplot@^1.6.32 (+34 more)

### Community 29 - "icon"
Cohesion: 0.22
Nodes (24): busy(), busyNow(), clear(), clock(), toast(), mount(), filtered(), launch() (+16 more)

### Community 30 - "server/terminal.js"
Cohesion: 0.29
Nodes (7): armOrphanTimer(), attach(), create(), kill(), killAll(), sessions, SHELLS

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

### Community 35 - "e2e-providers.test.mjs"
Cohesion: 0.22
Nodes (7): APP, M, procs, SCRATCH, sleep(), TMP, waitFor()

### Community 39 - "createDistribute"
Cohesion: 0.22
Nodes (14): counts(), createDistribute(), ensureAlloc(), equalSplit(), itemCount(), normalize(), renderDevices(), renderRec() (+6 more)

### Community 40 - "server/security.js"
Cohesion: 0.19
Nodes (11): buckets, CSP, entryHash(), extraHosts, hostAllowed(), hostOnly(), lastHash, rateLimit() (+3 more)

### Community 41 - "ref_node_child_process"
Cohesion: 0.13
Nodes (11): child, env, [major, minor], root, APP, bench(), pct(), procs (+3 more)

### Community 42 - "server/friends.js"
Cohesion: 0.09
Nodes (61): Signed requests between hubs, getSetting(), setSetting(), accept(), b64u(), bye(), call(), check() (+53 more)

### Community 43 - "friends.test.mjs"
Cohesion: 0.20
Nodes (5): APP, procs, sleep(), TMP, up()

### Community 44 - "MainActivity.kt"
Cohesion: 0.08
Nodes (3): MainActivity, WebChromeClient, WebViewClient

### Community 45 - "server/gpu.js"
Cohesion: 0.22
Nodes (12): computeGpu(), ENGINE_NAMES, engineName(), nvidiaSensors(), resetGpu(), smi, vendorName(), cpuTimes() (+4 more)

### Community 46 - "clear"
Cohesion: 0.23
Nodes (21): connectQr(), openConnectDialog(), copyText(), h(), mount(), addMsg(), apply(), deviceCard() (+13 more)

### Community 47 - "main.rs"
Cohesion: 0.08
Nodes (12): CREATE_NO_WINDOW, device_name(), free_port(), get_state(), hidden(), Hub, main(), open_hub() (+4 more)

### Community 49 - "power.js"
Cohesion: 0.26
Nodes (14): ALLOW_FILE, FAN_MODES, fanStatus(), HELPER_DIR, httpError(), MODES, onWindows(), plans() (+6 more)

### Community 50 - "main.go"
Cohesion: 0.08
Nodes (4): main(), reportState(), IsTailnetHost(), Proxy

### Community 51 - "tasks.js"
Cohesion: 0.17
Nodes (22): baseWeight(), conditions(), describe(), gb(), KINDS, recommend(), toCounts(), toPercents() (+14 more)

### Community 52 - "resources"
Cohesion: 0.06
Nodes (30): app, security, windows, withGlobalTauri, build, frontendDist, bundle, active (+22 more)

### Community 54 - "windows/package.json"
Cohesion: 0.14
Nodes (14): description, devDependencies, @tauri-apps/cli@2.12.4, license, name, private, scripts, build (+6 more)

### Community 55 - "lib.js"
Cohesion: 0.16
Nodes (13): appIcon(), append(), bytes(), initials(), store, PROVIDER, TABS, histPanel() (+5 more)

### Community 56 - "default.json"
Cohesion: 0.33
Nodes (5): description, identifier, permissions, $schema, windows

### Community 58 - "start.js"
Cohesion: 0.83
Nodes (3): maybeOpen(), showNet(), step()

### Community 65 - "BuiltInTailscale.kt"
Cohesion: 0.15
Nodes (3): BuiltInTailscale, NetworkCallback, State

### Community 66 - "requireActive"
Cohesion: 0.27
Nodes (11): authWorker(), cancelJob(), checkSyncKey(), createWorker(), getJob(), httpError(), requireActive(), rerunJob() (+3 more)

### Community 67 - "tiles.js"
Cohesion: 0.28
Nodes (7): DIR, download(), inflight, serve(), slot(), VERSION, waiting

### Community 68 - "ref_node_fs"
Cohesion: 0.33
Nodes (4): items, out, root, { version }

## Knowledge Gaps
- **2 isolated node(s):** `tethernet/net`, `tethernet`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 386 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **20 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `h()` connect `clear` to `main.js`, `createDistribute`, `lib.js`, `mount`, `Tether`, `lib.js`, `mount`, `h`, `mount`, `icon`?**
  _High betweenness centrality (0.207) - this node is a cross-community bridge._
- **What connects `tethernet/net`, `tethernet` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `main.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11494252873563218 - nodes in this community are weakly interconnected._
- **Why does `history()` connect `metrics.js` to `index.js`, `clear`?**
  _High betweenness centrality (0.189) - this node is a cross-community bridge._
- **Should `server/hub.js` be split into smaller, more focused modules?**
  _Cohesion score 0.12807881773399016 - nodes in this community are weakly interconnected._
- **Why does `send()` connect `clear` to `metrics.js`?**
  _High betweenness centrality (0.189) - this node is a cross-community bridge._
- **Should `metrics.js` be split into smaller, more focused modules?**
  _Cohesion score 0.09486166007905138 - nodes in this community are weakly interconnected._