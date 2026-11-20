<div align="center">

<img src="public/mark.svg" width="72" alt="Tethernet logo">

# Tethernet

**Your own private dashboard for all your devices.** See and control your PC from your phone, move files, split
heavy work across your computers, and share the AI models running on one device with all the others, over a
private network that only your devices can join.

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node.js 22.13+](https://img.shields.io/badge/node-%E2%89%A522.13-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Windows](https://img.shields.io/badge/hub-Windows%2010%2F11-0078D6?logo=windows&logoColor=white)](#-set-up-the-pc)
[![Android](https://img.shields.io/badge/app-Android%208%2B-3DDC84?logo=android&logoColor=white)](#-set-up-your-phone)
[![Tailscale](https://img.shields.io/badge/network-Tailscale-242424?logo=tailscale&logoColor=white)](https://tailscale.com)
[![Tests](https://github.com/Aravind-Krishnan-S/tethernet/actions/workflows/ci.yml/badge.svg)](https://github.com/Aravind-Krishnan-S/tethernet/actions/workflows/ci.yml)
[![Self-hosted](https://img.shields.io/badge/cloud-none%2C%20self--hosted-8A2BE2)](#-security-and-privacy)

<img src="docs/images/live.png" width="78%" alt="Live view on a laptop"> <img src="docs/images/phone-live.png" width="19%" alt="Live view on a phone">

<sub>Screenshots from a real setup; device names, addresses and places are blurred.</sub>

</div>

---

## Contents

- [What is it?](#-what-is-it) · [Features](#-features) · [How it works](#-how-it-works)
- **Setup:** [The PC](#-set-up-the-pc) · [Your phone](#-set-up-your-phone) · [More computers](#-add-more-computers-optional) · [ASUS laptops](#-asus-laptops-fans-and-fan-profiles)
- [Using it](#-using-it) · [Security and privacy](#-security-and-privacy) · [Troubleshooting](#-troubleshooting)
- **For developers:** [Run from source](#-run-from-source) · [Configuration](#-configuration) · [Architecture](#-architecture) · [Project layout](#-project-layout) · [Tests](#-tests)

---

## 🧭 What is it?

Tethernet turns one of your computers into a **hub**. Every other device you own (your phone, a second PC, a
tablet) can open the hub's page and see what that computer is doing and control it, from anywhere: home, work or
mobile data.

Nothing goes through a cloud service run by us. Your devices talk to each other directly over
**[Tailscale](https://tailscale.com)**, a free private network (a "tailnet") that only devices signed in to your
account can join. Tethernet's apps have Tailscale **built in**, so you don't install anything else.

> **In one sentence:** install Tethernet on your PC, install the Tethernet app on your phone, sign both in to the
> same free Tailscale account, and your phone becomes a remote control and window into your PC.

---

## ✨ Features

<table>
<tr><td width="50%">

**📈 Live monitor**: CPU, memory, network, disk, battery, fans and every GPU (NVIDIA and integrated) every 2
seconds, with the apps and processes using them. Close or end a process from your phone.

**🕓 History**: 1 hour to 30 days of the same numbers, including per-app GPU use. Tap a moment to see which apps
were busy then.

**⚡ Power and cooling**: see and switch the Windows power mode and power plan; on ASUS laptops, also the fan
profile (Silent / Performance / Turbo).

**🧩 Apps and 🖥️ Terminal**: launch anything from the Start menu, close windows, or open a PowerShell / Command
Prompt in the browser (with Esc, Tab, Ctrl and arrow keys on phones).

**📁 Files and phone backup**: browse, upload and download files on the PC; back up photos and videos from your
phone (only new ones are sent).

</td><td width="50%">

**🗺️ Devices**: every device on your private network with online state and a map (GPS, Windows location, or an
estimate). One tap gives directions in Google or Apple Maps.

**🧮 Hub and task splitting**: run a command on any of your devices, or split one big job across several by
percentage. Tethernet can measure each device and recommend the split.

**🤖 Shared local AI**: Ollama, LM Studio, llama.cpp, KoboldCpp, Jan, vLLM, LocalAI, GPT4All and any
OpenAI-compatible engine on any of your devices become one OpenAI-style address (`/v1`) that every device and app
can use.

**🧩 Big models across devices**: run a model too big for any one of your devices. Its layers are spread over the
RAM and GPUs of the devices you pick (using llama.cpp), and every app sees it as one model, `grid:<name>`, on the same
`/v1` address.

**🖱️ Remote desktop**: see and control the PC's screen from your phone or any browser, as a smooth hardware-encoded video
stream (about 60 fps; typically 30–80 ms behind on your own network or a direct Tailscale path, never zero, but it never queues
up old frames). Mouse, touch (direct or trackpad style), keyboard, a phone keyboard and a key tray. Needs
[ffmpeg](https://ffmpeg.org) on the PC (`winget install Gyan.FFmpeg`) and a secure page (the Tethernet app, or `localhost`).
Turn it off, or make it view-only, with `POST /api/remote/settings`; every session is in the audit log.

**🖥️ Desk panel**: turn any phone or tablet into a full-screen desk dashboard and touch control deck for your
computer: 115 widgets (clocks, weather, system stats, media, AI quotas and sessions, GitHub, Home Assistant, OBS, Docker
and more), Stream Deck-style keys, an audio mixer, mic and output switching, brightness, power plans, macros and
webhooks. Switch to it from the **Desk panel** button in the top bar; design the pages in the built-in editor.
Players that give Windows no album cover (Apple Music for Windows) get one looked up in Apple's public iTunes Search from the
song title and artist only; set `TETHER_NO_ART_LOOKUP=1` to switch that off.

**🤝 Friends**: connect your hub to a friend's hub with a one-time link. They see nothing unless you allow it
(off / ask me each time / always), and every look is logged.

**🔒 Lock and security**: lock the PC in one tap; passcode, signed-in devices, activity log with tamper detection.

</td></tr>
</table>

<details>
<summary><b>📸 More screenshots</b></summary>

| Hub: run and split work | AI: shared engines and chat |
|---|---|
| ![Hub](docs/images/hub.png) | ![AI](docs/images/ai.png) |
| **Devices and map** | **Friends** |
| ![Devices](docs/images/devices.png) | ![Friends](docs/images/friends.png) |
| **History** | **Apps** |
| ![History](docs/images/history.png) | ![Apps](docs/images/apps.png) |
| **Security** | **Setup guide** |
| ![Security](docs/images/security.png) | ![Setup guide](docs/images/setup.png) |

<p align="center"><img src="docs/images/phone-devices.png" width="30%" alt="Devices on a phone"> <img src="docs/images/phone-more.png" width="30%" alt="More menu on a phone"></p>

</details>

---

## 🔌 How it works

```mermaid
flowchart LR
    subgraph tailnet["🔐 Your private network (Tailscale): only your devices"]
        direction LR
        Phone["📱 Phone<br/>Tethernet app"]
        Laptop["💻 PC running the hub<br/>Tethernet app"]
        PC2["🖥️ Other PC<br/>worker (optional)"]
    end
    Phone -- "https://your-pc.….ts.net<br/>monitor · control · files · AI chat" --> Laptop
    Laptop -- "jobs and shares of a split task" --> PC2
    PC2 -- "results · its AI models" --> Laptop
    Laptop -. "map tiles only" .-> OSM[(OpenStreetMap)]
```

- The **hub** is the PC that runs Tethernet. It keeps the data (history, files, settings) and serves the web page.
- Every device opens the hub's address, `https://<name>.<your-tailnet>.ts.net`. Tailscale encrypts everything end
  to end and gives that address a real HTTPS certificate.
- Other computers can run a small **worker** so the hub can send them jobs and use their AI engines.

---

## 💻 Set up the PC

You need a Windows 10 or 11 PC and a free [Tailscale account](https://login.tailscale.com/start) (sign up with
Google, Microsoft, GitHub or an email).

### Option A: the Tethernet app (recommended, nothing else to install)

1. **Download** `Tethernet_<version>_x64-setup.exe` from the [latest release](https://github.com/Aravind-Krishnan-S/tethernet/releases/latest)
   (or [build it yourself](apps/README.md)).
2. **Run it.** It installs for your user only; no administrator rights are needed.
   > Windows may say *"Windows protected your PC"* because the installer isn't code-signed yet. Click
   > **More info › Run anyway**. (On PCs with **Smart App Control** turned on, unsigned apps are blocked entirely;
   > use Option B on those.)
3. Tethernet opens and shows two steps:
   - **Private network (Tailscale)**: click **Sign in to Tailscale**, sign in in your browser, and approve.
   - **Hub**: starts on its own.
4. **Turn on HTTPS once** for your network: open the [Tailscale admin › DNS](https://login.tailscale.com/admin/dns)
   page, find **HTTPS Certificates**, and click **Enable**. (Phones need HTTPS to share their location.)
5. Tethernet opens its main page. The first time, **create a passcode** (10+ characters; a few random words work
   well). Every other device asks for it once.

Tethernet now lives in the system tray (bottom-right, near the clock) and **starts with Windows**. Closing the window
keeps it running; right-click the tray icon for *Open*, *Sign in to Tailscale*, *Start with Windows* and *Quit*.

### Option B: plain Node.js (any PC, no installer)

For PCs that block unsigned apps, or if you prefer to see exactly what runs:

1. Install [Node.js](https://nodejs.org) 22.13 or newer, and the [Tailscale app](https://tailscale.com/download).
   Sign in to Tailscale.
2. Download `tethernet-<version>-node.zip` from the [latest release](https://github.com/Aravind-Krishnan-S/tethernet/releases/latest) (or this repository's green
   **Code › Download ZIP**) and unzip it.
3. Double-click **`start.bat`**. The first run installs what it needs; leave the window open.
4. Open **http://localhost:7777** on the PC and create a passcode.
5. To reach it from other devices, turn on HTTPS (step 4 above), then in PowerShell run:
   ```bash
   tailscale serve --bg 7777
   ```
6. Optional: double-click **`autostart.bat`** to start Tethernet when you sign in to Windows
   (`autostart.bat remove` undoes it).

Developers: `npx tethernet` or `npm install && npm start` also work (see [Run from source](#-run-from-source)).

---

## 🔑 Switching Tailscale accounts

Open **Devices**: the **Tailscale account** panel at the top shows which account this computer is signed in to. With the
Tethernet app's built-in Tailscale you can switch to an account you used before, **add another account** (a sign-in link
appears; open it, sign in, and the panel updates by itself), sign out, or remove an account from the list. With the Tailscale
app installed instead, the list comes from `tailscale switch --list` and switching works the same way (add and remove accounts
in the Tailscale app). Switching leaves the current network and joins the other one, so phones that reach Tethernet through
the old account must be signed in to the new one. Only a signed-in Tethernet session can change this, every change is in the
audit log, and the built-in Tailscale's account controls answer only to the hub (a secret the app creates on every start).

## 📱 Set up your phone

### Android: the Tethernet app (Tailscale built in)

1. Install `Tethernet_<version>_android.apk` from the [latest release](https://github.com/Aravind-Krishnan-S/tethernet/releases/latest) (allow
   *Install unknown apps* for your browser or file manager when asked).
2. Open **Tethernet** and tap **Sign in to Tailscale**. Use the **same account** as the PC.
3. On the PC, click **Open on phone** (bottom of the sidebar) and **scan the QR code** with your phone's camera. Choose
   *Open with Tethernet*. Or type the address it shows.
4. Enter your passcode. Done.

> Already use the Tailscale app on your phone? That works too: on the app's address screen, tap **Use the Tailscale
> app instead**.

### iPhone (or any phone with a browser)

1. Install the [Tailscale app](https://tailscale.com/download) and sign in with the same account. Turn it on.
2. On the PC, click **Open on phone** and scan the QR code with the camera. The page opens in Safari.
3. Enter your passcode. Tip: **Share › Add to Home Screen** makes it open like an app.

```mermaid
sequenceDiagram
    actor You
    participant PC as PC (Tethernet)
    participant TS as Tailscale (your account)
    participant Phone as Phone (Tethernet app)
    You->>PC: Install, sign in to Tailscale, set passcode
    PC->>TS: joins your private network
    You->>Phone: Install, sign in to the same account
    Phone->>TS: joins your private network
    You->>Phone: Scan "Open on phone" QR code
    Phone->>PC: https://your-pc.….ts.net (encrypted, private)
    PC-->>Phone: Sign-in page → your dashboard
```

---

## 🖥️ Desk panel and control deck

Open it from the **Desk panel** button (sidebar on a computer, top bar on a phone), or go to `/desk/` on your hub
address. It runs full screen and keeps the screen on in the Android app. Swipe between pages, tap the page dots for an
overview (with **Exit** and **Edit layout**), and use the volume keys to flip pages on Android.

- **Edit layout** opens the editor (`/desk/editor/`): drag and resize widgets on a 12 × 6 grid, start from 30 templates,
  set themes, accent colour and appearance presets, and add shortcuts, rules and webhooks.
- **Control deck** widgets act on the computer: they only run the shortcuts, tasks and profiles you configured in the
  editor. Power buttons and listening to the PC's audio are off until you turn them on, and need a long press.
- **Webhooks** (scripts, CI, Home Assistant) use a Tethernet API key from **AI › Connect**:
  `POST /api/desk/push/{key}`, `/api/desk/notify`, `/api/desk/goto/{page}`.
- Windows gets the full control deck (audio, media, brightness, keys, windows, displays); other systems use whichever
  tools are installed (`playerctl`, `wpctl`/`pactl`, …).

The desk panel is adapted from [PhoneBox](https://github.com/ersinkoc/phonebox) (MIT, © Ersin Koç); see `NOTICE`.

---

## ➕ Add more computers (optional)

To run jobs on, split work with, or use the AI models of another computer:

1. On the hub, open **Hub › Add a device**, give it a name, and copy the command shown.
2. On the other computer (Windows, Mac, Linux; Android through [Termux](https://termux.dev)), install Node.js 18+
   and Tailscale, then run the copied command. It looks like:
   ```bash
   node tether-worker.js --hub https://your-pc.tailxxxx.ts.net --token tw_…
   ```
3. The device appears under **Hub**. Run a job on it, or **Split a task across devices**.

A worker is a single file with no dependencies. iPhones can submit and watch jobs but can't run them (iOS doesn't
allow background programs).

### 🧩 Run one big model across several devices

When a model doesn't fit in any single device's memory, the devices can hold it together. The hub runs it; the
others each hold some of its layers.

```mermaid
flowchart LR
  App["Your app / Tethernet chat"] -->|"/v1 · model grid:…"| Hub
  subgraph Hub["Hub PC"]
    LS["llama-server<br/>(uses the hub's GPU)"]
  end
  LS <-->|"worker's own signed-in connection"| H1["Laptop 2<br/>rpc-server: RAM or GPU"]
  LS <-->|"worker's own signed-in connection"| H2["Desktop<br/>rpc-server: RAM or GPU"]
```

1. **Get llama.cpp** from [its releases page](https://github.com/ggml-org/llama.cpp/releases) on every device taking
   part, **the same release on all of them**. Windows with an NVIDIA GPU: the `win-cuda-12.4-x64` zip plus the
   `cudart` zip, unzipped into one folder. Other GPUs: `win-vulkan-x64`. No GPU: `win-cpu-x64`. Mac and Linux zips are
   there too.
2. **On the hub**, open **AI › Big models** and enter the llama.cpp folder.
3. **On each helper**, start its worker with two extra options (Node.js 22 or newer):
   ```bash
   node tether-worker.js --hub https://your-pc.tailxxxx.ts.net --token tw_… --share-grid --llama-dir C:\llama.cpp
   ```
4. Back in **AI › Big models**, pick the model file, tick the devices, and press **Start**. Tethernet shows whether it
   should fit. Models come from Ollama's downloads, LM Studio's folder, or any GGUF folder.
5. When it says **Running**, chat with it, or use it from any app (Open WebUI, coding agents, scripts) at
   `https://your-pc.tailxxxx.ts.net/v1` with an API key and the model name `grid:<name>`.

Good to know:

- **Speed:** each extra device adds a little network delay to every word, so use a fast or wired connection.
  Splitting is for models that otherwise **can't run at all**, not for making a small model faster.
- **First start is slow:** each helper is sent its share of the model once and keeps a copy (llama.cpp's cache),
  so later starts are quick.
- **Safety:** llama.cpp's helper program has no password, so Tethernet only ever runs it on each helper's own
  `127.0.0.1`. The hub reaches it through a connection the helper's worker opens with its own token. Nothing is opened
  to the network, and helpers lend memory only while a model you started is running.

---

## 🌀 ASUS laptops: fans and fan profiles

Tethernet was built on an ASUS ROG laptop and has extra support for ASUS hardware. **None of it is required:**
everything else works on any Windows PC, and the ASUS parts simply stay hidden or read-only elsewhere.

| What | On ASUS laptops | On other PCs |
|---|---|---|
| **Fan mode chip** (Live) | Read from Armoury Crate's saved setting, no admin needed | Hidden |
| **Fan speeds** (Live, Hub) | Optional admin helper reads the ASUS ACPI interface (the same one Armoury Crate and G-Helper use) | Linux `/sys/class/hwmon`, or [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) if it's running; otherwise "not available" |
| **Fan profile switch** (Silent / Performance / Turbo) | Optional, only if you allow it (see below) | Not available |
| **Power mode and plan** | Works (ASUS names its plans after the fan mode) | Works |

**Fan helper (optional, needs administrator once).** Windows only lets administrators talk to the ASUS fan interface,
so Tethernet uses a tiny separate helper that runs as SYSTEM:

```powershell
# in PowerShell opened "as administrator", inside the Tethernet folder
powershell -ExecutionPolicy Bypass -File scripts\install-fan-helper.ps1                 # read fan speeds only
powershell -ExecutionPolicy Bypass -File scripts\install-fan-helper.ps1 -AllowFanMode   # also allow switching the fan profile
powershell -ExecutionPolicy Bypass -File scripts\install-fan-helper.ps1 -Remove         # undo everything
```

Or, on the PC itself, open **Live › Change › Allow fan control…**: Tethernet explains why and asks Windows for
permission. **You give permission once.** It stays on, also after a restart or an update of Tethernet, until you turn
it off with **Turn off…** in the same place (one more Windows prompt; fan speeds keep showing). If the Windows prompt
never appears, the panel says so and shows the exact command to paste into an administrator PowerShell. The helper's
script lives in a folder only administrators can change, it accepts exactly three words (`silent`, `balanced`,
`turbo`) and ignores anything else, and Tethernet itself always runs as a normal user.

**Temperatures:** the GPU's temperature comes from the NVIDIA driver. Windows itself gives a normal program no CPU
temperature, so on ASUS laptops the same helper also reads the laptop's own CPU sensor (the one Armoury Crate and
G-Helper show) and Tethernet shows it on the Live page (CPU row) and in the desk panel's Processor card. Without the
helper there's simply no CPU temperature.

The profile switch has four buttons: **Silent**, **Performance**, **Turbo** and **Manual**, the same ones the ASUS fan
key cycles through. The switch follows the fan key too: press it and the highlighted profile changes. **Manual** uses
the manual profile you already set up in Armoury Crate. Its firmware value differs between laptop models, so Tethernet
doesn't guess it: press the fan key until Manual is selected, then choose **Learn Manual** once (Live › Change). The
helper remembers the number your laptop itself reported and writes back only that number. If your model doesn't report
Manual as a separate mode, Learn Manual says so, and Manual stays in Armoury Crate.

The same fan speeds and profile switch are also a single **Fans** card for the [desk panel](#️-desk-panel-and-control-deck).

**Known limits:** the fan-mode *names* are inferred from the number Armoury Crate saves (2 Silent, 4 Performance,
8 Turbo, 16 Manual); unknown numbers show as "Mode N". If the chip disagrees with Armoury Crate, trust Armoury
Crate. Armoury Crate also uses local port 7778, which is why the app picks its own ports. The fan helper has been
tested on one ROG model only.

---

## 🧑‍💻 Using it

| Where | What you can do |
|---|---|
| **Live** | Watch the PC; close apps or end processes; **Change** power mode, plan and fan profile; lock the PC |
| **Files** | Browse Tethernet Files, Downloads, Documents, Desktop, Pictures; upload / download / rename; **Back up this device** from a phone |
| **Hub** | **Run a job** on one device, or **Split a task**: by a range of numbers (`{start}`/`{end}`), by lines of data (`{input}`), or just copies (`{index}` / `{count}`). **Recommend** suggests percentages from each device's measured speed |
| **AI** | Chat with any model on any device; create API keys so apps like Open WebUI or Continue can use `https://your-pc…/v1` |
| **Devices** | Map and list of your devices; share your phone's GPS; directions |
| **Friends** | Invite a friend's hub; choose what they may see; check the connection |
| **Security** | Signed-in devices (sign them out), activity log, privacy switches |
| **Setup guide** | HTTPS for phones, the **Open on phone** QR code, and what to do if Windows blocks an AI engine |

<details>
<summary><b>Example: split a job across your PCs (model training, rendering, batch work)</b></summary>

- **Independent pieces** (hyperparameter sweeps, cross-validation folds, rendering frames, processing files):
  `python train.py --fold {index} --folds {count}`. Each device gets its own `{index}`.
- **A range of numbers:** `python render.py --from {start} --to {end}` with *What to split: a range* 0–1000.
- **One model trained across machines (PyTorch):**
  `torchrun --nnodes={count} --node_rank={index} --master_addr=<hub's Tailscale IP> --master_port=29500 train.py`
  with the `gloo` backend. All shares must start together, and each device needs Python, PyTorch, the script and
  the data.

If a device drops out, its waiting share moves to the others after 30 s and a running share is retried once
elsewhere.
</details>

<details>
<summary><b>Example: use your PC's AI models from any app</b></summary>

1. Install [Ollama](https://ollama.com) (or LM Studio, etc.) on any device with a worker, and pull a model.
2. In **AI › Connect**, create an API key.
3. Point your app at `https://your-pc.tailxxxx.ts.net/v1` with that key. Requests go to the least busy device that
   has the model; add `@device` to the model name to pin one.
</details>

---

## 🔒 Security and privacy

- **Private by design:** Tethernet answers only this computer and devices on your tailnet; there's no Tethernet
  cloud and no account with us. The only outside service it contacts is OpenStreetMap for map tiles (through the hub,
  cached) and, only if you turn it on, an IP-location lookup.
- **Passcode:** created on the PC itself, 10+ characters, stored as an scrypt hash. Wrong guesses are slowed down per
  device and overall. Sessions expire after 7 idle days or 30 days.
- **Forgot it?** On the PC, open Tethernet, choose **Forgot passcode?**, and confirm with Windows Hello.
- **Activity log:** sign-ins, passcode changes, things that run or launch, friend requests. Each entry is linked to
  the one before it, so an edited or deleted entry is flagged.
- **Friends** see nothing by default; requests between hubs are signed with each hub's own key.
- Treat the passcode like your Windows password: whoever has it, on your tailnet, can run commands on the PC.
- Only install Tethernet on devices you own or are allowed to manage. See [SECURITY.md](SECURITY.md) to report a
  problem.

---

## 🛠️ Troubleshooting

<details>
<summary><b>"Windows protected your PC" / the installer or an AI engine is blocked</b></summary>

The installer isn't code-signed yet. Click **More info › Run anyway**. If **Smart App Control** is on, Windows blocks
unsigned programs completely: use [Option B](#option-b-plain-nodejs-any-pc-no-installer) (Node.js is signed, so it
runs). For AI engines, prefer signed ones like Ollama or LM Studio; **Setup guide** explains the choices.
</details>

<details>
<summary><b>My phone can't open the address</b></summary>

- Both devices must be signed in to the **same** Tailscale account, with Tailscale on (or the Tethernet app's
  built-in Tailscale signed in).
- HTTPS certificates must be enabled for your tailnet (Tailscale admin › DNS).
- The PC must be awake. Set Windows to never sleep while plugged in if you want it always reachable.
</details>

<details>
<summary><b>"Port 7777 is already in use"</b></summary>

Another copy of Tethernet (or `npm start`) is running. Quit one of them, or set `TETHERNET_PORT` (app) /
`TETHER_PORT` (Node) to another port.
</details>

<details>
<summary><b>The map is blank or shows "Access blocked"</b></summary>

Tiles are fetched by the hub, which needs internet access. Restart Tethernet after updating; old versions loaded
tiles directly and OpenStreetMap blocked them.
</details>

<details>
<summary><b>Fans show "not available"</b></summary>

Windows hides fan speeds on most laptops. On ASUS, install the [fan helper](#-asus-laptops-fans-and-fan-profiles);
elsewhere, run LibreHardwareMonitor.
</details>

---

## 🧪 Run from source

```bash
git clone https://github.com/Aravind-Krishnan-S/tethernet.git
cd tethernet
npm install
npm start            # http://localhost:7777
npm test             # all test suites
npm run bench        # performance benchmark
npm run pack:zip     # dist/tethernet-<version>.zip
```

Requires Node.js 22.13+ (uses `node:sqlite`). Building the Windows and Android apps (Rust, Go, JDK 17, Android SDK
and NDK) is described in [apps/README.md](apps/README.md).

## ⚙️ Configuration

| Variable | Default | Meaning |
|---|---|---|
| `TETHER_PORT` | `7777` | Port the hub listens on |
| `TETHER_BIND` | `127.0.0.1` | Comma list of addresses; add `tailscale` to also listen on the Tailscale IP over plain HTTP |
| `TETHER_DATA` | `./data` | Database, files, backups, icons, map-tile cache |
| `TETHER_ALLOWED_HOSTS` | | Extra host names to accept (besides localhost and `*.ts.net`) |
| `TETHER_TILE_URL` | OpenStreetMap | Tile server, e.g. `https://tiles.example.com/{z}/{x}/{y}.png` |
| `TETHER_PUBLIC_URL` | Tailscale name | Address other hubs use to reach this one (friends) |
| `TETHER_HUB_PRIMARY`, `TETHER_HUB_KEY` | | Run as a **standby** that takes over if the primary hub goes offline |
| `TETHER_RATE_LIMIT` | `6000` | API requests per minute per address |
| `TETHERNET_PORT` | `7777` | Port used by the Windows app |
| `TETHER_LLAMA_DIR` | | llama.cpp folder for big models (otherwise set in **AI › Big models**, or found on `PATH`) |

## 🏗️ Architecture

```mermaid
flowchart TB
    subgraph app["Tethernet for Windows (Tauri)"]
        UI["Window + tray<br/>(WebView2)"]
        NET["tethernet-net<br/>(Go, Tailscale tsnet)"]
        HUB["Hub (Node.js)<br/>server/index.js"]
    end
    UI -- "http://localhost:7777" --> HUB
    NET -- "https://name.ts.net → 127.0.0.1:7777<br/>+ caller identity" --> HUB
    HUB -- "/status: devices" --> NET
    HUB -- "outgoing calls (CONNECT proxy)" --> NET
    HUB --- DB[("SQLite<br/>tether.db")]
    HUB --- PS["PowerShell samplers<br/>CPU · GPU · power · apps"]
    HUB --- FAN["ASUS fan helper<br/>(optional, SYSTEM)"]
    W["Workers<br/>tether-worker.js"] -- "long-poll jobs / AI requests" --> NET
    F["Friends' hubs"] -- "Ed25519-signed requests" --> NET
```

- **Server** (`server/`): plain Node.js, no framework. HTTP + WebSocket; SQLite through `node:sqlite`; Windows data via
  long-running PowerShell samplers.
- **Web app** (`public/`): vanilla JavaScript modules, no build step; uPlot charts, Leaflet map, xterm.js terminal.
- **Worker** (`worker/tether-worker.js`): one dependency-free file. Runs jobs, measures the device, bridges local AI
  engines to the hub.
- **Apps** (`apps/`): Windows = Tauri shell + bundled Node.js + a Go sidecar with Tailscale's `tsnet`; Android =
  Kotlin WebView + the same Go code as a gomobile library, with the WebView routed through it.

More: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/FRIENDS.md](docs/FRIENDS.md) ·
[docs/BENCHMARKS.md](docs/BENCHMARKS.md) · [docs/REVIEW.md](docs/REVIEW.md)

## 🗂️ Project layout

```
server/        hub: HTTP API, auth, metrics, hub/jobs, AI gateway, friends, power, tiles (+ ps/ PowerShell)
public/        web app (index.html, js/views/*, css)
worker/        tether-worker.js (runs on other devices)
apps/          windows/ (Tauri), android/ (Kotlin), net/ (Go: Tailscale sidecar and mobile library)
scripts/       autostart, ASUS fan helper, zip packaging, README screenshots
test/          end-to-end and security suites (+ mock AI providers)
docs/          architecture, friends design, benchmarks, review notes, images
```

## ✅ Tests

`npm test` starts throwaway hubs on ports 7790–7796 with temporary data and runs five suites: **security** (Host
checks, CSRF, rate limits, passcode rules), **core** (files, jobs, task splitting, standby failover), **AI gateway**,
**AI providers** (mock Ollama / OpenAI-compatible engines) and **friends** (invites, signatures, permissions, audit
chain). CI runs them on every push.

---

## 📄 License

[Apache-2.0](LICENSE): free to use, change and share, with credit. Bundled components keep their own licenses
([NOTICE](NOTICE)). Tethernet is not affiliated with Tailscale, OpenStreetMap, ASUS, Ollama or any engine it works
with.

<sub>Built with care for people who own more than one device. Contributions welcome: see
[CONTRIBUTING.md](CONTRIBUTING.md).</sub>
