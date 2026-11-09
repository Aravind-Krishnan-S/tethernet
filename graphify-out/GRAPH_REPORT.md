# Graph Report - tether  (2026-11-09)

## Corpus Check
- 101 files · ~84,190 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 25 file(s) not represented in the graph (top: (none) 7, .xml 7, .bat 3)

## Summary
- 1166 nodes · 2806 edges · 76 communities (56 shown, 20 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 39 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `b394cac0`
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
- grid.js
- README.md
- Get-TetherGpus
- fan-helper.ps1
- mount
- h
- mount
- ref_node_fs
- package.json
- api
- Tethernet
- updates
- Changelog
- Benchmarks
- Review (shark panel) — summary
- e2e-providers.test.mjs
- CODE_OF_CONDUCT.md
- createDistribute
- server/security.js
- ref_node_path
- server/friends.js
- friends.test.mjs
- MainActivity.kt
- server/gpu.js
- h
- main.rs
- power.js
- main.go
- grid.test.mjs
- resources
- windows/package.json
- toast
- default.json
- start.js
- tethernet
- tethernet/net
- BuiltInTailscale.kt
- location.js
- screenshots.mjs
- Friends: connecting Tethernet hubs
- bench.mjs
- Security policy
- 📱 Set up your phone
- 💻 Set up the PC
- ref_node_fs
- tailscale.js
- getSetting

## God Nodes (most connected - your core abstractions)
1. `h()` - 110 edges
2. `clear()` - 78 edges
3. `icon()` - 77 edges
4. `api()` - 73 edges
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
- `send()` --indirect_call--> `history()`  [INFERRED]
  public/js/views/ai.js → server/metrics.js

## Import Cycles
- None detected.

## Communities (76 total, 20 thin omitted)

### Community 0 - "main.js"
Cohesion: 0.11
Nodes (28): stopAutoShare(), mark(), appOffs, boot(), connDots, cycleTheme(), lockLaptop(), MORE (+20 more)

### Community 1 - "server/hub.js"
Cohesion: 0.07
Nodes (58): baseWeight(), conditions(), describe(), gb(), KINDS, recommend(), toCounts(), toPercents() (+50 more)

### Community 2 - "e2e-ai.test.mjs"
Cohesion: 0.18
Nodes (10): anon, APP, procs, req(), SCRATCH, sess(), sleep(), TMP (+2 more)

### Community 3 - "server/files.js"
Cohesion: 0.12
Nodes (30): BACKUP_DIR, backupStore(), cleanName(), download(), FILES_DIR, freeName(), httpError(), list() (+22 more)

### Community 4 - "ci.yml"
Cohesion: 0.15
Nodes (12): jobs, test, name, on, permissions, contents, run, uses (+4 more)

### Community 5 - "metrics.js"
Cohesion: 0.09
Nodes (20): appAcc, ASUS_MODES, gpuAcc, history(), insertApp, insertGpu, insertSample, lastAppWrite (+12 more)

### Community 6 - "server/ai.js"
Cohesion: 0.14
Nodes (29): authKey(), begin(), cfg(), chunk(), createKey(), dev(), devices, dispatch() (+21 more)

### Community 7 - "tether-worker.js"
Cohesion: 0.07
Nodes (49): AI_KEYS, AI_MODELS, AI_PATHS, AI_SLOTS, aiEngines, aiLoop(), args, authHeaders() (+41 more)

### Community 8 - "lib.js"
Cohesion: 0.22
Nodes (19): ApiError, pool(), putFile(), fileIcon(), mount(), applyTab(), entryRow(), go() (+11 more)

### Community 9 - "index.js"
Cohesion: 0.09
Nodes (28): bearerRoutes, BIG_BODY(), BODY_LIMIT, gridWss, handle(), ICONS, listen(), MIME (+20 more)

### Community 10 - "auth.js"
Cohesion: 0.13
Nodes (25): allowedNetwork(), checkLocked(), clientIp(), failures, finishReset(), globalFails, hash(), HELLO_ERRORS (+17 more)

### Community 11 - "e2e.test.mjs"
Cohesion: 0.24
Nodes (7): APP, jobDone(), procs, sleep(), TMP, up(), waitFor()

### Community 12 - "db.js"
Cohesion: 0.11
Nodes (20): closeProcess(), ICON_DIR, launch(), listApps(), runPs(), runPsCommand(), BIND, DATA_DIR (+12 more)

### Community 13 - "mount"
Cohesion: 0.36
Nodes (12): socketUrl(), mount(), attach(), endSession(), fitNow(), newSession(), paste(), refreshSessions() (+4 more)

### Community 15 - "grid.js"
Cohesion: 0.16
Nodes (21): session(), bins(), carry(), fail(), findBin(), freePort(), helpers, lendable() (+13 more)

### Community 16 - "README.md"
Cohesion: 0.25
Nodes (5): Build, Tethernet apps, Things to know, Contributing, Architecture

### Community 24 - "mount"
Cohesion: 0.19
Nodes (28): autoShareEnabled(), geoAvailable(), setAutoShare(), shareOnce(), startAutoShare(), ago(), distance(), osIcon() (+20 more)

### Community 25 - "h"
Cohesion: 0.21
Nodes (19): clear(), gb(), mount(), codeBlock(), jobDetail(), loadJob(), refresh(), renderJobs() (+11 more)

### Community 26 - "mount"
Cohesion: 0.10
Nodes (45): alpha(), chart(), build(), charts, css(), mq, sizeOf(), style (+37 more)

### Community 27 - "ref_node_fs"
Cohesion: 0.16
Nodes (8): [port, label, ...models], seen, [port, kind, label, keyArg, ...rest], seen, APP, raw(), srv, TMP

### Community 28 - "package.json"
Cohesion: 0.06
Nodes (42): bin, tethernet, dependencies, leaflet@^1.9.4, lucide-static@^1.67.0, @lydell/node-pty@1.2.0-beta.18, qrcode@1.5.4, uplot@^1.6.32 (+34 more)

### Community 29 - "api"
Cohesion: 0.37
Nodes (12): api(), busyNow(), clock(), mount(), friendRow(), load(), renderRequests(), viewDevices() (+4 more)

### Community 30 - "Tethernet"
Cohesion: 0.12
Nodes (17): ➕ Add more computers (optional), 🏗️ Architecture, 🌀 ASUS laptops: fans and fan profiles, ⚙️ Configuration, Contents, ✨ Features, 🔌 How it works, 📄 License (+9 more)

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
Cohesion: 0.19
Nodes (16): counts(), createDistribute(), ensureAlloc(), equalSplit(), itemCount(), loadTask(), normalize(), renderDevices() (+8 more)

### Community 40 - "server/security.js"
Cohesion: 0.21
Nodes (10): buckets, CSP, entryHash(), extraHosts, hostAllowed(), hostOnly(), lastHash, recentAudit() (+2 more)

### Community 41 - "ref_node_path"
Cohesion: 0.16
Nodes (9): child, env, [major, minor], root, items, out, root, { version } (+1 more)

### Community 42 - "server/friends.js"
Cohesion: 0.18
Nodes (39): Signed requests between hubs, accept(), b64u(), bye(), call(), check(), checkUrl(), cleanName() (+31 more)

### Community 43 - "friends.test.mjs"
Cohesion: 0.22
Nodes (5): APP, procs, sleep(), TMP, up()

### Community 44 - "MainActivity.kt"
Cohesion: 0.09
Nodes (3): MainActivity, WebChromeClient, WebViewClient

### Community 45 - "server/gpu.js"
Cohesion: 0.22
Nodes (12): computeGpu(), ENGINE_NAMES, engineName(), nvidiaSensors(), resetGpu(), smi, vendorName(), cpuTimes() (+4 more)

### Community 46 - "h"
Cohesion: 0.21
Nodes (26): connectQr(), openConnectDialog(), copyText(), h(), icon(), mount(), addMsg(), apply() (+18 more)

### Community 47 - "main.rs"
Cohesion: 0.08
Nodes (12): CREATE_NO_WINDOW, device_name(), free_port(), get_state(), hidden(), Hub, main(), open_hub() (+4 more)

### Community 49 - "power.js"
Cohesion: 0.26
Nodes (14): ALLOW_FILE, FAN_MODES, fanStatus(), HELPER_DIR, httpError(), MODES, onWindows(), plans() (+6 more)

### Community 50 - "main.go"
Cohesion: 0.08
Nodes (4): main(), reportState(), IsTailnetHost(), Proxy

### Community 51 - "grid.test.mjs"
Cohesion: 0.14
Nodes (9): cookie(), req(), req(), APP, hub, llamaless, req(), TMP (+1 more)

### Community 52 - "resources"
Cohesion: 0.06
Nodes (30): app, security, windows, withGlobalTauri, build, frontendDist, bundle, active (+22 more)

### Community 54 - "windows/package.json"
Cohesion: 0.14
Nodes (14): description, devDependencies, @tauri-apps/cli@2.12.4, license, name, private, scripts, build (+6 more)

### Community 55 - "toast"
Cohesion: 0.14
Nodes (23): appIcon(), loadAppIcons(), append(), busy(), bytes(), initials(), store, toast() (+15 more)

### Community 56 - "default.json"
Cohesion: 0.33
Nodes (5): description, identifier, permissions, $schema, windows

### Community 58 - "start.js"
Cohesion: 0.83
Nodes (3): maybeOpen(), showNet(), step()

### Community 65 - "BuiltInTailscale.kt"
Cohesion: 0.15
Nodes (3): BuiltInTailscale, NetworkCallback, State

### Community 66 - "location.js"
Cohesion: 0.22
Nodes (12): DERP, geoGet, geolocate(), geoSet, hostOf(), insert, isPublic(), latestBySource (+4 more)

### Community 67 - "screenshots.mjs"
Cohesion: 0.20
Nodes (9): EDGE, kids, OUT, PAGES, ROOT, shoot(), sleep(), up() (+1 more)

### Community 68 - "Friends: connecting Tethernet hubs"
Cohesion: 0.22
Nodes (8): Friends: connecting Tethernet hubs, Handshake, Invite link, Known limits, Model, Reachability, Slice 2: running work on a friend's hub (not built), What a friend can do today

### Community 69 - "bench.mjs"
Cohesion: 0.25
Nodes (6): APP, bench(), pct(), procs, TMP, chat()

### Community 70 - "Security policy"
Cohesion: 0.40
Nodes (4): Reporting a vulnerability, Security policy, Things you should know, What Tethernet does to protect you

### Community 71 - "📱 Set up your phone"
Cohesion: 0.67
Nodes (3): Android: the Tethernet app (Tailscale built in), iPhone (or any phone with a browser), 📱 Set up your phone

### Community 72 - "💻 Set up the PC"
Cohesion: 0.67
Nodes (3): Option A: the Tethernet app (recommended, nothing else to install), Option B: plain Node.js (any PC, no installer), 💻 Set up the PC

### Community 73 - "ref_node_fs"
Cohesion: 0.24
Nodes (7): DIR, download(), inflight, serve(), slot(), VERSION, waiting

### Community 74 - "tailscale.js"
Cohesion: 0.31
Nodes (9): listSessions(), summariseAgent(), devicesWithLocations(), deviceForIp(), loadStatus(), run(), selfDevice(), status() (+1 more)

### Community 75 - "getSetting"
Cohesion: 0.31
Nodes (9): favorites(), setFavorite(), hasPasscode(), getSetting(), setSetting(), addModelDir(), err(), setLlamaDir() (+1 more)

## Knowledge Gaps
- **2 isolated node(s):** `tethernet/net`, `tethernet`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 415 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **20 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `h()` connect `h` to `main.js`, `Friends: connecting Tethernet hubs`, `createDistribute`, `lib.js`, `mount`, `toast`, `mount`, `h`, `mount`, `api`?**
  _High betweenness centrality (0.242) - this node is a cross-community bridge._
- **What connects `tethernet/net`, `tethernet` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `main.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11494252873563218 - nodes in this community are weakly interconnected._
- **Why does `history()` connect `metrics.js` to `index.js`, `h`?**
  _High betweenness centrality (0.233) - this node is a cross-community bridge._
- **Should `server/hub.js` be split into smaller, more focused modules?**
  _Cohesion score 0.06746031746031746 - nodes in this community are weakly interconnected._
- **Why does `send()` connect `h` to `metrics.js`?**
  _High betweenness centrality (0.233) - this node is a cross-community bridge._
- **Should `server/files.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11522048364153627 - nodes in this community are weakly interconnected._