# Tethernet

Monitor and control this Windows laptop from your phone or other computers over Tailscale.

- **Live** — CPU, memory, network, disk, battery and every GPU (NVIDIA and integrated: per-engine load, VRAM / shared memory, and NVIDIA temperature, power and clock) every 2 s, plus which apps and processes are using them (close or end a process).
- **History** — 1 h to 30 days of the same metrics, including per-app GPU use. Drag across a chart or tap a moment to see which apps were busy then.
- **Apps** — launch anything in the Start menu (desktop and Store apps), star favorites, close open windows.
- **Terminal** — PowerShell or Command Prompt in the browser. Sessions survive a phone going to sleep; a key bar adds Esc, Tab, Ctrl and arrows on phones.
- **Devices** — every device on your tailnet with online state, IPs and a map. Locations come from browser GPS, Windows Location Services, IP lookup (ip-api.com) and, as a last resort, the nearest Tailscale relay.
- **Lock laptop** — one tap, from any screen.

- **Files** — browse the laptop's Tethernet Files, Downloads, Documents, Desktop and Pictures folders; upload (drag and drop on desktop), download with resume, rename, make folders. Delete moves to a trash kept 14 days.
- **Back up this device** — choose photos, videos or files on your phone; only ones the laptop doesn't already have are sent (matched by name, size and date, and identical bytes are stored once). Lands in `data/backups/<device>/<year-month>/`. Browsers can't back up in the background, so this is a button you press, not an automatic sync.
- **Hub** — run commands on any device that has a worker. Pick a device, or let whichever is free first take it. Output streams back live; jobs can be stopped, re-run and have time limits. This laptop is a worker automatically.

## Power and cooling modes

Tap **Change** next to the chips on **Live** to switch the Windows **power mode** and **power plan** (no administrator rights needed). The **ASUS fan profile** (Silent, Performance, Turbo) can be switched too, but only after you allow it: ASUS only lets administrators change it, so Tethernet asks Windows for permission once to install the fan helper with `-AllowFanMode`. The helper accepts only those three words. You can leave this off and use Armoury Crate instead.

The top of **Live** shows chips for the laptop's **power source** (plugged in or on battery), the Windows **power mode** (Best power efficiency, Balanced, Best performance), the active **power plan**, **battery saver** (on or off), and, on ASUS laptops, the **fan mode** from Armoury Crate (Silent, Performance, Turbo, Manual). All are read without administrator rights.

Two caveats: the Armoury Crate fan mode is read from the number it saves in the registry (`ThrottleModeOnAC` / `ThrottleModeOnDC`), and I **inferred** which number means which mode (2 Silent, 4 Performance, 8 Turbo, 16 Manual) rather than finding documentation. The ASUS power plan name can also disagree with it. If the chip looks wrong compared with Armoury Crate, trust Armoury Crate. These come from the laptop running the hub; other devices' workers report fans but not these modes.

## Fan speeds

**Live** shows this laptop's fans (one bar per fan, with RPM), and **Hub** shows each device's fans. Each device's worker checks every source it can:

1. **Linux:** fan sensors in `/sys/class/hwmon`.
2. **LibreHardwareMonitor or OpenHardwareMonitor**, if it is running (they publish fans through WMI).
3. **ASUS laptops:** Windows blocks the ASUS fan interface for normal users, so there is an optional read-only helper. In a PowerShell opened **as administrator**: `powershell -ExecutionPolicy Bypass -File scripts\install-fan-helper.ps1`. It installs a startup task that runs as SYSTEM, only reads fan speeds (never changes any fan or power setting), and keeps its script in a folder only administrators can change. Remove it with `-Remove`. It reads the same ASUS device ids that Armoury Crate and G-Helper use, but I could not run it here, so treat it as **untested on real hardware**.

If nothing is readable, the Fans row says so and why, instead of showing a made-up number. Windows' own fan class (`Win32_Fan`) and NVIDIA's `nvidia-smi` report no speeds on most laptops, including this one, so they are not used (and `nvidia-smi` is avoided because polling it can keep a laptop GPU awake).

## AI sharing (Ollama, LM Studio, llama.cpp, KoboldCpp, Jan, vLLM and more)

Tethernet doesn't run a model itself. It lets your devices **use each other's local AI engines**, in both directions.

- **Engines found automatically** on each device: Ollama (`OLLAMA_HOST` or port 11434), LM Studio (1234), llama.cpp's `llama-server` and LocalAI (8080), KoboldCpp (5001), Jan (1337), vLLM (8000), text-generation-webui (5000) and GPT4All (4891). Point the worker at anything else OpenAI-compatible with `--ai-url kind=http://host:port` (and `--ai-key kind=KEY` if it needs one). Install Ollama and pull a model; Tethernet notices within about 20 seconds.
- **Two switches, both off to start.** The device's owner agrees by starting its worker with `--share-ai` (this laptop's worker does this itself). Then **AI › Sharing** has a switch per device and per model. Switching off takes effect immediately.
- **One address for everything:** `https://<hub>/v1` speaks the OpenAI API (`/v1/models`, `/v1/chat/completions` with streaming, `/v1/embeddings`). Create an API key in **AI › Connect** and point Open WebUI, Continue, scripts, or another PC at it. Tethernet's own **Chat** tab uses it too, so your phone can chat with a model running on the laptop, and the laptop with one running on a phone.
- **Routing:** a model shared by several devices goes to the least busy one (then the fastest recently). Pin a device with `model@device` or an `X-Tether-Device` header.
- **Safe by design:** the device connects *out* to the hub, so nothing needs exposing. Only chat, completion and embedding calls are forwarded. Model deleting, pulling and other admin calls are never reachable. Closing the client stops the engine's generation. Keys are stored hashed.
- Android: run the worker in Termux with `--share-ai`; it needs an engine that runs there (for example llama.cpp's server).
- Limits: this shares *whole requests* between devices; it doesn't split one model's layers over several machines. The hub must be reachable for requests to flow, and AI settings aren't mirrored to a standby hub yet.

## Splitting one task across devices

**Hub › Split a task across devices** cuts one job into shares and runs each on a different device, then gathers the results in order.

- **What to split:** a range of numbers (`{start}`/`{end}`), lines of data (each device gets only its lines in a file, `{input}`), or nothing (just share the work). `{index}`, `{count}` and `{items}` are always available, and the same values are set as `TETHER_START`, `TETHER_END`, `TETHER_INPUT`, `TETHER_SHARD_INDEX`, `TETHER_SHARD_COUNT`, `TETHER_ITEMS` environment variables.
- **Shares are percentages** you set per device (shares must add up to 100%). Whole items only; the remainder goes to the largest fractions, so no item is dropped or doubled.
- **Recommend a split:** each device measures itself (single- and multi-core speed, memory, NVIDIA GPU and VRAM, battery, current load, latency to the hub) and the engine suggests percentages with the reasons. You pick the kind of work: CPU-heavy, GPU-heavy (only devices with an NVIDIA GPU) or memory-heavy. If you give it data, no device is asked to hold more than half its free memory. After a task finishes, Tethernet remembers how fast each device was on that command and uses it next time. Benchmarks are noisy if the device is busy; use **Re-measure** on a device.
- **If a device drops out:** a share still waiting for an offline device is handed to the others after 30 s; a share that was running is retried once elsewhere. You can also **Retry failed shares** later.
- Limits: data to split is capped at 5 MB per task (use ranges, or files already on the devices, for more). Tethernet divides and runs the work; your command has to be something that can process a slice on its own.

## Hub: workers and standby

A **worker** is a small script (`worker/tether-worker.js`, no dependencies, Node 18+) that runs jobs. Windows, Mac and Linux work as-is. **Android** works through Termux (`pkg install nodejs`). **iPhones can submit and watch jobs but can't run them** — iOS doesn't allow it.

In **Hub › Add a device**, name the device and copy the command it shows. Add `--hub` once per hub address (or comma-separated) so the worker switches to a standby on its own.

**Keeping the hub up with one device on:** run Tethernet on a second computer as a **standby**:

```bash
TETHER_HUB_PRIMARY=https://<primary>.ts.net TETHER_HUB_KEY=<key shown in Hub> npm start
```

The standby copies the workers, jobs and passcode every 10 s. If the primary is unreachable for about 30 s, the standby starts accepting jobs; when the primary returns it hands back what happened in between. Limits: files and phone backups stay on the device that received them (only jobs and workers are mirrored), and you open the standby's own address to use it while the primary is down.

To start Tethernet at sign-in and restart it if it stops (no admin needed): `powershell -File scripts/install-autostart.ps1`. Also set Windows to never sleep while plugged in.

## Run it

**Windows, easiest:** download the zip, unzip it, double-click `start.bat` (needs [Node.js](https://nodejs.org) 22.13+). To start with Windows, double-click `autostart.bat` (`autostart.bat remove` undoes it). No installer and no administrator rights; the zip is plain Node code, so Windows Smart App Control does not block it.

**Any system with Node:** `npx tethernet` (data is kept in `~/.tethernet`), or from a clone:

```bash
npm install
npm start
```

Then, **on the laptop**, open http://localhost:7777 and create a passcode. Every other device asks for it once.

## Reach it from your phone (HTTPS, needed for GPS)

Turn on HTTPS certificates for your tailnet (Tailscale admin console › DNS › HTTPS Certificates), then run on the laptop:

```bash
tailscale serve --bg 7777
```

Open `https://<laptop>.<tailnet>.ts.net` on your phone. On iPhone, Share › Add to Home Screen makes it open like an app.

`tailscale serve --bg` persists across reboots; `tailscale serve reset` turns it off.

## Friends

Connect your hub to a friend's hub under **Friends**. Share your hub machine with them in Tailscale, create a one-time invite link, and they paste it into their Tethernet. Friends see nothing by default; for each friend you choose whether they may see your devices (names, type, online status): **Off**, **Ask me each time** or **Always allow**. Every request and every look is recorded in **Security › Activity log**, whose entries are hash-chained so an edited or removed entry shows up. Design and limits: [docs/FRIENDS.md](docs/FRIENDS.md).

## Apps

Windows and Android apps with Tailscale built in live in [`apps/`](apps/README.md). Both are unsigned for now.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `TETHER_PORT` | `7777` | Port to listen on |
| `TETHER_BIND` | `127.0.0.1` | Comma list of addresses. Add `tailscale` to also listen on the Tailscale IP over plain HTTP (no GPS from browsers then). |
| `TETHER_DATA` | `./data` | Database, app icons |

## Security

- Only loopback and Tailscale addresses (100.64.0.0/10, fd7a:115c:a1e0::/48) are answered.
- The passcode can only be created from the laptop itself. Sessions are HttpOnly, SameSite=Strict cookies; state changes and sockets check Origin. Five wrong passcodes lock that device out with a growing delay, and a global brake stops guessing spread over many devices. Passcodes need 10+ characters and are hashed with scrypt. Sessions expire after 7 idle days or 30 days total; see and revoke them under **More › Security**, which also shows an activity log. Requests with an unrecognised `Host` header are refused (DNS-rebinding defence) and a strict Content-Security-Policy is sent. Set `TETHER_ALLOWED_HOSTS` if you reach Tethernet by a custom name. IP-based location estimates are off until you enable them in Security. See [SECURITY.md](SECURITY.md).
- Forgot the passcode? On the laptop, open http://localhost:7777, choose **Forgot passcode?** and confirm with Windows Hello (your PIN, fingerprint or face). Setting a new one signs every other device out.
- Anyone with the passcode and a device on your tailnet has a shell on this laptop. Treat it like your Windows password.
- NVIDIA temperature/power come from `nvidia-smi`, which is only asked while the GPU is already awake, so polling never keeps a sleeping laptop GPU from saving battery.

## Data

Everything stays in `data/tether.db` (SQLite): 10 s metric samples and per-minute app usage for 30 days, locations for 90 days.

## Intended use

Tethernet is for computers and phones **you own and control**. Do not install it on, or track, anyone else's device without their knowledge and consent; that can be illegal. It is provided as-is, without warranty (see the license). Tethernet is not affiliated with or endorsed by Tailscale, OpenStreetMap, Ollama, or any engine it works with.

## Development and license

`npm test` runs the security, hub, AI-gateway and provider suites. See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Licensed under [Apache-2.0](LICENSE). Tethernet currently targets Windows for monitoring; the hub, worker and AI gateway are cross-platform (Node 18+).
