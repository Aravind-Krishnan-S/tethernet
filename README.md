<div align="center">

<img src="docs/images/readme-hero.svg" alt="Tethernet private device hub banner" width="100%">

# Tethernet

**Your computers, one private control surface.** Monitor a Windows PC, move files, run jobs, and use local AI from another device over your Tailscale network.

[![CI](https://github.com/Aravind-Krishnan-S/tethernet/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Aravind-Krishnan-S/tethernet/actions/workflows/ci.yml?query=branch%3Amain)
![Windows](https://img.shields.io/badge/hub-Windows-4178C0?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.13-43853D?style=flat-square)
![Four designs](https://img.shields.io/badge/interfaces-4-B38EFF?style=flat-square)
[![Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-B38EFF?style=flat-square)](LICENSE)

**[⬇ Choose a Windows setup](#download-a-windows-app)** · [Explore the demos](#four-interfaces-one-hub) · [Run from source](#get-started) · [How it works](#how-it-works)

</div>

> [!TIP]
> **Want to install it now?** Choose one of the four Windows x64 builds below. Each design branch has its own setup file, checksum, and guide.

## Download a Windows app

| Design | Experience | Windows x64 setup | Guide |
| --- | --- | --- | --- |
| **Control Room** | Dense desktop command center | [⬇ Direct download](https://github.com/Aravind-Krishnan-S/tethernet/raw/refs/heads/design/a-control-room/installers/Tethernet-Control-Room-0.2.0-x64-setup.exe) | [Explore](https://github.com/Aravind-Krishnan-S/tethernet/tree/design/a-control-room) |
| **Home Base** | Phone-first devices and scenes | [⬇ Direct download](https://github.com/Aravind-Krishnan-S/tethernet/raw/refs/heads/design/b-home-base/installers/Tethernet-Home-Base-0.2.0-x64-setup.exe) | [Explore](https://github.com/Aravind-Krishnan-S/tethernet/tree/design/b-home-base) |
| **Instrument** | Hardware-inspired live readings | [⬇ Direct download](https://github.com/Aravind-Krishnan-S/tethernet/raw/refs/heads/design/c-instrument/installers/Tethernet-Instrument-0.2.0-x64-setup.exe) | [Explore](https://github.com/Aravind-Krishnan-S/tethernet/tree/design/c-instrument) |
| **Continuity** | Familiar desktop and mobile patterns | [⬇ Direct download](https://github.com/Aravind-Krishnan-S/tethernet/raw/refs/heads/design/d-continuity/installers/Tethernet-Continuity-0.2.0-x64-setup.exe) | [Explore](https://github.com/Aravind-Krishnan-S/tethernet/tree/design/d-continuity) |

**Version 0.2.0 · Windows x64 · unsigned NSIS installers.** Verify the SHA-256 value in the selected branch's `installers/README.md` before running it. The main branch contains source, but no verified Windows installer or Android APK.

## Four interfaces, one hub

<table>
  <tr>
    <td width="50%"><a href="https://github.com/Aravind-Krishnan-S/tethernet/tree/design/a-control-room"><img src="docs/images/design-control-room.png" alt="Control Room desktop demo" width="100%"><br><strong>01 · Control Room</strong></a><br>See the whole machine at once.</td>
    <td width="50%"><a href="https://github.com/Aravind-Krishnan-S/tethernet/tree/design/b-home-base"><img src="docs/images/design-home-base.png" alt="Home Base desktop demo" width="100%"><br><strong>02 · Home Base</strong></a><br>Keep everyday devices close.</td>
  </tr>
  <tr>
    <td><a href="https://github.com/Aravind-Krishnan-S/tethernet/tree/design/c-instrument"><img src="docs/images/design-instrument.png" alt="Instrument desktop demo" width="100%"><br><strong>03 · Instrument</strong></a><br>Read the signal clearly.</td>
    <td><a href="https://github.com/Aravind-Krishnan-S/tethernet/tree/design/d-continuity"><img src="docs/images/design-continuity.png" alt="Continuity desktop demo" width="100%"><br><strong>04 · Continuity</strong></a><br>Move between desktop and phone.</td>
  </tr>
</table>

<sub>These are captures of the four running branches in isolated local demo sessions. Device names and hardware details were anonymized; readings are illustrative.</sub>

<details>
<summary><strong>See the main interface on desktop and phone</strong></summary>

<p align="center"><img src="docs/images/live.png" width="74%" alt="Main branch live monitoring dashboard"> <img src="docs/images/phone-live.png" width="22%" alt="Main branch phone monitoring view"></p>

</details>

---

## What you can do

| Area | Capability |
| --- | --- |
| Observe | See live CPU, memory, GPU, network, disk and process readings, plus history and other devices on your tailnet. |
| Control | Launch apps, use a terminal, change supported power settings, lock the PC, and open a remote desktop session. Remote desktop needs FFmpeg on the hub. |
| Organize | Browse and transfer files, back up phone media, and build a desk panel with widgets and actions. |
| Compute | Connect optional worker computers, distribute independent jobs, and route requests to local AI engines through an OpenAI-compatible `/v1` API. |
| Collaborate | Connect a friend's hub with explicit permissions and review activity in the audit log. |

Hardware controls depend on the PC and its vendor software. Distributed work and model features require workers, local engines, and suitable hardware; installing the hub alone does not supply those services.

## Get started

### Run the hub from source

Install [Node.js 22.13+](https://nodejs.org/) and, for access from another device, [Tailscale](https://tailscale.com/download). From a checkout of this branch:

```powershell
npm ci
npm start
```

Open **http://localhost:7777** on the hub PC. Create a passcode when prompted. Your browser can now use the hub locally.

### Open it from your phone

1. Sign in to the same Tailscale tailnet on the PC and phone.
2. In your tailnet's [DNS settings](https://login.tailscale.com/admin/dns), enable HTTPS certificates.
3. On the PC, expose the local server with `tailscale serve --bg 7777`.
4. Open the PC's `https://<device>.<tailnet>.ts.net` address on the phone and enter the hub passcode.

For a packaged Windows app, follow its branch README: the installed variant bundles Node and a Tailscale sidecar, so its setup differs from this source path. An Android app exists as source under `apps/android/`; use a phone browser if you do not have a verified APK.

## How it works

```mermaid
flowchart LR
  Phone[Phone or another browser] -->|Tailscale HTTPS| Hub[Windows hub]
  Hub --> UI[Web UI + API]
  Hub --> Data[(Local SQLite and files)]
  Hub --> Worker[Optional worker computers]
  Worker --> Engines[Local AI engines]
```

The hub is a Node.js HTTP and WebSocket server. The web interface is plain JavaScript. Windows data comes from local samplers. Optional workers can run tasks and expose local AI engines. The Windows desktop packaging adds a Tauri shell and a Go Tailscale sidecar; the Android source uses Kotlin and a Go networking library. See [the architecture notes](docs/ARCHITECTURE.md) for file-level detail.

| Directory | Purpose |
| --- | --- |
| `server/` | Authentication, API, metrics, jobs, AI gateway, files and integrations |
| `public/` | Browser interface and assets |
| `worker/` | Optional worker for other computers |
| `apps/` | Windows, Android and Tailscale networking source |
| `test/` | Security, core, AI provider and friends suites |
| `docs/` | [Architecture](docs/ARCHITECTURE.md), [friends](docs/FRIENDS.md), [benchmarks](docs/BENCHMARKS.md), [review notes](docs/REVIEW.md) and images |

## Security and privacy

Tethernet keeps its hub data on your computer and uses your tailnet for remote transport. The hub requires a passcode, maintains sessions, checks hosts and request origins, rate-limits sensitive actions and records activity. Friend connections have their own explicit permissions.

Treat the passcode and tailnet membership as access to a powerful remote control: authorized users may be able to browse files and run commands. Keep your devices patched and review sharing settings. External features such as map tiles, optional art lookup or a configured AI provider can contact their respective services.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `TETHER_PORT` | `7777` | Hub's local listening port |
| `TETHER_BIND` | `127.0.0.1` | Listening addresses |
| `TETHER_DATA` | `./data` | Local database and managed files |
| `TETHER_ALLOWED_HOSTS` | Built-in local and tailnet hosts | Additional accepted hostnames |
| `TETHER_PUBLIC_URL` | Tailnet name | Address used for hub-to-hub connections |

Check the code and [architecture notes](docs/ARCHITECTURE.md) before exposing a different bind address.

## Develop and verify

```powershell
npm ci
npm audit --omit=dev --audit-level=high
npm test
```

`npm test` runs five suites covering security, the core hub, AI routing and providers, and friends. The [GitHub CI workflow](.github/workflows/ci.yml) runs checks on pushes and pull requests. Build instructions for the packaged Windows and Android apps are in [apps/README.md](apps/README.md). Benchmarks and their limits are in [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

## Troubleshooting

| Symptom | Check |
| --- | --- |
| The local page does not open | The hub is running and port 7777 is available. |
| The phone cannot connect | Both devices are on the same tailnet, Tailscale Serve is active, and HTTPS certificates are enabled. |
| Remote desktop is unavailable | Install FFmpeg on the hub and access the session through a secure app page or localhost. |
| A metric or control is missing | Windows permissions, hardware sensors and vendor software determine availability. |

## License

[Apache 2.0](LICENSE). Bundled components retain their own licenses; see [NOTICE](NOTICE). Tethernet is not affiliated with Tailscale or the services it can connect to.
