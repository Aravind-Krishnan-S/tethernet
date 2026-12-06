<div align="center">

<img src="public/mark.svg" width="72" alt="Tethernet logo">

# Tethernet — Control Room

**A dense desktop command center for people who want the whole machine in view.**

[Download for Windows](installers/Tethernet-Control-Room-0.2.0-x64-setup.exe) · [Installer checksum](installers/README.md) · [Main project](https://github.com/Aravind-Krishnan-S/tethernet) · [CI](https://github.com/Aravind-Krishnan-S/tethernet/actions/workflows/ci.yml)

</div>

## Start here

This branch is one of four interface experiments built on the same Tethernet hub. The Windows x64 setup file is committed to this branch at **[installers/Tethernet-Control-Room-0.2.0-x64-setup.exe](installers/Tethernet-Control-Room-0.2.0-x64-setup.exe)**. It is an NSIS installer for version 0.2.0. The executable is unsigned, so Windows may show a publisher or SmartScreen warning; check the SHA-256 value in [installers/README.md](installers/README.md) before running it.

1. Download the setup file from the link above. On GitHub, open the file and choose **Download raw file**.
2. Install and launch Tethernet Control Room on the PC you want to control.
3. Complete the first-run setup and create a strong passcode. The installed app uses its bundled Node runtime and Tailscale sidecar.
4. Open the hub on that PC. For access from another device, connect both devices to the same Tailscale tailnet and use the hub's HTTPS address. Enable Tailscale HTTPS certificates for your tailnet if prompted.

The installed variant uses local port **7781** and its own app identity. Running `npm start` from source uses port **7777** unless you set `TETHER_PORT`. The installer does **not** enable Windows startup automatically. You can run multiple installed variants side by side, but each has its own settings and passcode.

> Looking for an Android setup file? This branch includes Android source, but no verified APK is committed here. A browser on a phone joined to the tailnet can open the hub's HTTPS address.

## Why this variant

- A persistent navigation rail keeps monitoring, devices, jobs and settings one click away.
- The command bar (Ctrl+K) provides fast navigation and actions.
- A contextual inspector and compact status bar keep detail visible while you work.

The visuals change; the underlying hub still provides the same core capabilities. Choose the interface that fits where you will use Tethernet, then keep the branch name in mind when reporting an issue.

| Interface | Best fit | Branch |
| --- | --- | --- |
| Control Room | Dense desktop oversight | [design/a-control-room](https://github.com/Aravind-Krishnan-S/tethernet/tree/design/a-control-room) |
| Home Base | Phone-first daily use | [design/b-home-base](https://github.com/Aravind-Krishnan-S/tethernet/tree/design/b-home-base) |
| Instrument | Fixed display and precise readings | [design/c-instrument](https://github.com/Aravind-Krishnan-S/tethernet/tree/design/c-instrument) |
| Continuity | Familiar desktop and mobile patterns | [design/d-continuity](https://github.com/Aravind-Krishnan-S/tethernet/tree/design/d-continuity) |

## What the hub can do

- **Observe:** Live CPU, memory, GPU, network and disk readings; processes, history and device presence.
- **Control:** Launch apps, use a terminal, manage power, open a remote desktop session and use the configurable desk panel. Remote desktop requires FFmpeg on the hub.
- **Move work:** Browse and transfer files, connect optional worker computers and split independent jobs.
- **Use local AI:** Discover supported local engines and expose a shared OpenAI-compatible `/v1` endpoint. Model sharding and worker features require their own setup and capable hardware.
- **Share deliberately:** Friends connections have explicit permissions and an activity log.

Tethernet is a powerful remote control. A person with your tailnet access and passcode may be able to run commands on the hub. Keep both secure and review the permissions you grant to friends.

## Run from source

Install [Node.js 22.13 or newer](https://nodejs.org/). From this branch's root:

```powershell
npm ci
npm start
```

Open **http://localhost:7777** and create a passcode. This source path runs the hub and web UI. To reach it from another device, install and sign in to Tailscale separately, then expose the local server using `tailscale serve --bg 7777`. The installed Windows app includes its own Tailscale sidecar; these are different setup paths.

For a source build of the Windows desktop app, install the Rust and Go toolchains and the Tauri prerequisites, then:

```powershell
cd apps/windows
npm ci
npm run build
```

The checked-in installer is ready to download. A new local build writes an NSIS setup executable under `apps/windows/src-tauri/target/release/bundle/nsis/`.

## How it is put together

```mermaid
flowchart LR
  Phone[Phone browser] -->|Tailscale HTTPS| Sidecar[Windows app + Tailscale sidecar]
  Sidecar --> Hub[Node hub]
  Hub --> UI[Web UI]
  Hub --> Data[(Local data)]
  Hub --> Worker[Optional workers and AI engines]
```

| Path | Purpose |
| --- | --- |
| `server/` | Hub API, authentication, metrics, jobs and integrations |
| `public/` | Responsive web interface for this design |
| `apps/windows/` | Tauri shell, bundled runtime and networking sidecar |
| `apps/android/` | Android app source |
| `worker/` | Optional worker for other computers |
| `test/` | Security, API, UI and integration checks |
| `docs/` | [Architecture](docs/ARCHITECTURE.md), [friends](docs/FRIENDS.md), [benchmarks](docs/BENCHMARKS.md) and [review notes](docs/REVIEW.md) |

## Verify a checkout

```powershell
npm ci
npm audit --omit=dev --audit-level=high
npm test
```

The [CI workflow](.github/workflows/ci.yml) runs those checks on Windows. A push to a `design/*` branch also builds a fresh NSIS installer and uploads it as a workflow artifact. CI proves the code builds and tests pass in its runner; it does not replace an interactive install and device-pairing test on your PC.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Phone cannot reach the hub | Both devices are on the same tailnet, the hub is running, and HTTPS certificates are enabled in Tailscale. |
| Local page does not open | Use port 7781 for the installed app, or 7777 for `npm start`; check whether another process uses the port. |
| Remote desktop is unavailable | Install FFmpeg on the hub and use the secure app page or localhost. |
| A hardware control is missing | Some fan, GPU and power controls depend on the PC and installed vendor tools. |

See the [main project README](https://github.com/Aravind-Krishnan-S/tethernet) for the wider project context. Tethernet is licensed under [Apache 2.0](LICENSE); third-party notices are in [NOTICE](NOTICE).