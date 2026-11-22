# Four design versions of Tethernet: build contract

Four complete, separate versions of the app, each in its own git worktree and branch, each shipped as its own Windows installer
so they can be installed side by side and compared. The proposal they come from: the "Tethernet Design Directions" page (A to D
below). Each worker builds ONE version, only inside its own worktree.

| Version | Worktree (your only working folder) | Branch | Windows app name | Default port | Your test/screenshot port |
|---|---|---|---|---|---|
| **A** Control Room | `C:\AI_Projects\Tether\variants\a-control-room` | `design/a-control-room` | Tethernet A Control Room | 7781 | 7891 |
| **B** Home Base | `C:\AI_Projects\Tether\variants\b-home-base` | `design/b-home-base` | Tethernet B Home Base | 7782 | 7892 |
| **C** Instrument | `C:\AI_Projects\Tether\variants\c-instrument` | `design/c-instrument` | Tethernet C Instrument | 7783 | 7893 |
| **D** Continuity | `C:\AI_Projects\Tether\variants\d-continuity` | `design/d-continuity` | Tethernet D Continuity | 7784 | 7894 |

The lead has already set each worktree up (own name, port and app identity in `apps/windows/src-tauri`, `node_modules` linked).
Do not touch `apps/windows/src-tauri`. The lead builds the installers.

## Hard rules

1. **Every feature stays.** Live, Files, Hub (health, jobs, split tasks, training), AI (chat, sharing, big models, models,
   connect), Remote desktop, Terminal, Apps, History, Devices (map, Tailscale account), Friends, Security, Setup guide, the Desk
   panel and editor, sign-in and reset screens, Lock and Screen off. You may regroup, rename and restyle them; nothing may
   disappear or stop working. Every existing `/#/route` must still open (old links keep working: map them to the new place).
2. **Presentation and structure only.** Do not change server behaviour. A tiny new route is acceptable only when a feature in your
   brief truly needs it (say so in your report). Do not change request or response shapes of existing routes.
3. **No new dependencies, no downloads.** The page's CSP is `default-src 'self'` style (no external fonts, scripts, images or
   connections). Fonts: system stacks, or fonts you can draw yourself (canvas or SVG). Icons: the existing sprite (`icon('name')`;
   the available names are the `ICONS` list in `server/index.js`, lucide names from `node_modules/lucide-static/icons/`; you may
   add names to that one list). No inline scripts or handlers, no eval.
4. **Both themes, phone and computer.** Dark and light (`data-theme`, `prefers-color-scheme`, the existing theme toggle), phone
   width 390 px and desktop 1280 px, 44 px touch targets, visible focus, `prefers-reduced-motion` respected, plain-English copy.
5. **Stay in your worktree.** Never edit files outside your worktree folder, never touch the main checkout
   (`C:\AI_Projects\Tether\tether`) or another variant, never touch the user's running Tethernet (port 7777) or any real data.
   Do not install packages, do not run the Windows installer, do not trigger permission prompts.
6. **Do not run the test suites** (they use fixed ports that would collide between the four of you); the lead runs them per
   worktree afterwards. Do `node --check` on server files and `node --input-type=module --check < file` on browser files you change.
7. **Look at it.** Run the screenshot tool from your worktree and view the PNGs with the Read tool, fix what you see, repeat until
   every main screen looks right at both sizes and in both themes (the tool shows the default theme; to see the other one set
   `localStorage` theme through the app's own toggle code or `data-theme` in a quick evaluate; or temporarily emulate
   `prefers-color-scheme`). Tool: `node test/ui-shots.mjs . <outDir> <yourTestPort> live,hub,ai,devices,files,security,desk`
   (run it from your worktree; it starts its own hub from that folder, signs in, saves `<route>-desktop.png` and `<route>-phone.png`,
   prints JS errors, and cleans up). Use `<outDir>` = `C:\AI_Projects\Tether\variants\shots\<your letter>`. It is real data from the
   PC it runs on (fine to look at).
8. **Commit** your work to your own branch in your worktree when it is finished (and at sensible checkpoints):
   `git add -A && git commit -m "<what>" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"`. Never commit to or switch another branch, never push.
9. Run `graphify query "<question>"` (from your worktree) before your first search of Tethernet code and read raw files only at the
   lines it located. After code changes you may skip `graphify update`.

## What the existing app looks like (so you can change it deliberately)

- Shell and routing: `public/js/main.js` (sidebar `SIDEBAR` list, phone `TABS` and `MORE` lists, `VIEWS` table, top bar, auth screens),
  `public/index.html`, styles in `public/css/app.css` (tokens at the top: `--page --panel --raised --ink --ink-2 --line --focus
  --good --bad --r`...), per-feature css files in `public/css/`.
- Views: `public/js/views/*.js` (each `mount(main)` returns a cleanup function). Shared helpers: `public/js/lib.js`
  (`h`, `icon`, `api`, `toast`, `busy`, `store`...), charts `public/js/charts.js`, state `public/js/state.js`.
- Desk panel: `public/desk/panel/` (`main.js`, `style.css`, `widgets/*.js`), editor `public/desk/editor/`.
- Live data comes from `/ws/live` (see `public/js/state.js`), devices from `/api/hub/status`, `/api/devices`, `/api/hub/health`.

## Report back (concise)

What you built, what you left out and why, files touched, the screens you checked (and any you could not), and anything the lead
must know before building the installer (for example a new icon name, a new route, a size or startup concern).

---

## A · Control Room (OPERATE, power use at a computer)

Idea: a cockpit. A slim icon rail, a command bar that does everything, one inspector panel that every list opens into, and a status
bar with the PC's vital signs. Dense, quiet chrome, monospaced aligned numbers, colour only when something needs attention.
References: Linear (command menu), Vercel (list plus detail, status dots), Raycast (keyboard actions), Grafana (dense live panels).

- **Navigation (7 places):** Overview · Machines · Work · Files · AI · Remote · Activity, plus Settings at the bottom of the rail.
  Machines = Live + Devices + Apps + processes (tabs inside). Work = Hub: jobs, split tasks, training runs, health. Activity =
  History + security audit + sessions + friends' requests. Security, Friends, Setup guide, Terminal live under Settings or Machines
  (your choice, but each must be reachable in at most two steps and keep its `/#/route`).
- **Command bar** (`Ctrl+K` or `/`, a search button in the top bar; on phones a search icon): fuzzy search over destinations and
  actions: "lock", "screen off", "open Files", "run a job", "sign out", theme toggle, each device ("open AK"), recent commands.
  Arrow keys, Enter, Esc, grouped results, shows the shortcut hints.
- **Inspector**: a right-hand panel (a bottom sheet on phones) that opens when you pick a process, job, device or training run,
  and shows the same layout: title, status, key numbers, actions. Reuse for as many lists as you can.
- **Status bar** along the bottom on computers (a compact strip under the top bar on phones): CPU, GPU % and temp, RAM, network,
  battery, tailnet state, running jobs; each clickable to its place.
- **Look:** canvas `#0D1117`, panel `#161B22`, text `#E6EDF3`, action blue `#1F6FEB`, healthy green `#3FB950`, attention amber
  `#D29922`, critical red. Light theme: near-white `#F6F8FA` with the same hues. Interface font stack Inter then Segoe UI; every
  number in `ui-monospace` / "Cascadia Mono" with `font-variant-numeric: tabular-nums`. 8 px grid, 6 px radius, 1 px hairlines,
  almost no shadows, status shown by small dots and pills.
- **Done when:** the rail, command bar (working), inspector (at least for processes, jobs, devices) and status bar exist on every
  screen, the Overview shows one live row per device, and everything else still works.

## B · Home Base (OPERATE, everyday use, phone first)

Idea: your devices as tiles grouped like rooms. Tap a tile for that device's sheet with everything about it. Scenes run several
actions at once. References: Home Assistant (sections and tile cards), Apple Home (rooms, scenes), Phone Link, KDE Connect.

- **Navigation:** phone bottom bar: Home · Activity · **[ + ]** · Files · You; computer: the same as a left rail or top tabs.
  `[ + ]` opens a sheet: send a file, run a job, start a training run, share a model, open remote desktop, open the terminal.
  Activity = jobs, transfers, history, alerts in one feed. You = account, Tailscale accounts, security, friends, setup guide.
- **Home:** greeting + one-line status ("AK is charging, 2 jobs running"), scene chips, then device tiles in groups (This PC,
  Phones and tablets, Servers, Friends' devices; groups can be renamed and tiles reordered by drag, remembered in `store`). Each
  tile: name, state dot, one live number, one quick action (lock, wake, open). Include health at a glance (battery, temp).
- **Device sheet** (route `/#/device/<id>`, also opened from tiles): tabs Overview (live stats, fans, power), Files, Apps, Remote,
  Terminal, Power (lock, screen off, power mode, fan profile), Health (availability policy). Reuse the existing view code by
  mounting it inside the sheet where practical; otherwise link to the existing route pre-filtered to that device.
- **Scenes:** user-defined named buttons that run a list of actions (set fan profile, screen off, lock, keep awake, run a saved
  command). Stored in `store`/a setting; start with three examples the user can edit or delete: Focus, Train, Leaving. Use the
  existing routes for each action.
- **Look:** warm porcelain `#F7F3EE` canvas, white tiles with soft 16 px radius, ink `#1D2433`; one hue per device kind: computer
  `#3B6EF5`, phone `#F59E0B`, server `#10B981`, friend `#8B5CF6`. Dark theme `#14161C` canvas with `#1D2029` tiles. Font:
  system stack with a rounded feel (`ui-rounded`, "Segoe UI Variable", system-ui), 700 weight greetings, 16 px body.
- **Done when:** Home with grouped tiles and scenes works, the device sheet reaches Files/Apps/Remote/Terminal/Power/Health, the
  `[ + ]` sheet works, and every old route still opens.

## C · Instrument (EXPERIENCE, identity, the desk)

Idea: a piece of desk hardware. Pure black, white readings, square modules with hairline borders, dot-matrix numerals for big
readings, one red reserved for alerts and live states. The Desk panel is the flagship and the app borrows its look.
References: Nothing OS (dot matrix, monochrome, red signal), Teenage Engineering, Stream Deck, iStat Menus.

- **Apply to both** the main app (`public/css`, shell, views) and the Desk panel (`public/desk/panel/style.css` and widgets).
- **Dot-matrix numerals without a font:** write a small module (for example `public/js/dotmatrix.js`) that draws digits and a few
  symbols (`: . % ° - /` and letters you need such as A-Z for short labels) as a 5x7 dot grid in SVG or canvas, sized by CSS,
  colour from the current text colour, optional segmented meter component (a row of square cells that fill). Use it for the big
  readings only (clock, CPU/GPU/RAM %, temperatures, volume); keep all long text in the plain label font.
- **Navigation:** the app opens on the Desk-style panel (modules: clock, now playing, CPU, GPU, RAM, network, keys) and the old
  sections are reached by long-press or a menu key; the left rail/bottom bar is a thin strip of square icon keys. A one-line
  alert strip at the top shows problems with red dots.
- **Look:** canvas `#000000` (light theme: `#FFFFFF`, the exact negative), module `#1A1A1A`, hairline `#2E2E2E`, reading `#FFFFFF`,
  label `#999999`, signal red `#FF3030`, at most one red element per screen. 1 px borders, 0 radius cards (pill buttons allowed),
  no gradients, no shadows, no bounce or spring easing, labels uppercase with 0.08em letter-spacing in a monospace stack
  (`"Space Mono"`, "Cascadia Mono", ui-monospace). Left-align headings.
- **Done when:** the main shell and at least Live, Hub, AI, Files, Devices, Security and the Desk panel (all pages, the media
  card, the clock) wear the Instrument look in both themes, dot-matrix readings work and update live, and everything still works.
  Dense screens (Files, Terminal, tables) may use a plainer reading mode but the same palette.

## D · Continuity (OPERATE, native on each platform)

Idea: stop looking like one web page everywhere. On Windows it looks like a Windows 11 app, on Android like a Material 3 app, in a
browser a neutral middle. All colour comes from a seed and is spread into tonal steps. References: Fluent 2 (NavigationView, Mica),
Material 3 (dynamic colour, navigation bar), Apple Continuity, Parsec.

- **Platform skins** chosen from the user agent (`public/js/platform.js`, sets `data-platform="windows|android|other"` on the root):
  - Windows: left NavigationView pane (collapsible, selected item with a 3 px accent pill), title area with the page name,
    cards with 8 px radius and a translucent "Mica" feel (layered `rgba` surfaces, no blur required), Segoe UI Variable type
    scale (caption 12, body 14, subtitle 20, title 28), command-bar buttons at the top of pages.
  - Android (and phones in general): Material 3: large top app bar that collapses on scroll, a navigation bar at the bottom with
    a pill indicator (Home, Files, Remote, AI, More), tonal filled cards (28 px / 16 px radii), FAB for the main action.
  - Other: a neutral blend.
- **Dynamic colour:** a seed colour (default Tethernet blue `#5598E7`) is expanded into tonal steps (tones 10, 20, 30, 40, 80, 90,
  95, 98 plus neutral and secondary variants) by a small pure function (`public/js/tonal.js`, HCT-like or HSL-based, tested by eye)
  and exposed as CSS custom properties for light and dark. Settings choice: Tethernet blue, "match my album art" (use the album
  art colour the Desk already extracts, via `/api/desk/art` when playing), or a custom colour picker; remember in `store`.
- **Quick actions:** a "Quick actions" flyout (button in the top bar, and a Windows-style flyout card) with Lock, Screen off,
  Send clipboard, Fan profile, Power mode. (The Windows tray menu and Android Quick Settings tiles are native work that is out
  of scope for you; mention them in your report as follow-ups.)
- **Navigation:** the existing sections, regrouped into six: Home (Live), Files, Remote, AI, Hub, More (Devices, Apps, History,
  Terminal, Friends, Security, Setup). Keep every `/#/route`.
- **Done when:** the Windows skin (desktop width) and the Material skin (phone width) both look right in both themes, the tonal
  palette drives all colour, the seed chooser works, Quick actions works, and everything still works.
