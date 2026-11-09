# Tethernet apps

Both apps have Tailscale built in, so a computer or phone does not need the Tailscale app. Each one joins your
tailnet as **its own device** the first time it runs: you sign in to Tailscale once, in the browser, with the same
account as your other devices.

| Folder | What it is |
| --- | --- |
| `net/` | Go. `main.go` is **tethernet-net**, the Windows sidecar: it joins the tailnet with Tailscale's `tsnet` library, serves `https://<name>.<tailnet>.ts.net` and forwards it to the hub (adding the caller's identity, like `tailscale serve`), serves `/status` on loopback (same JSON as `tailscale status --json`), and offers a loopback CONNECT proxy for the hub's calls to other tailnet devices. `mobile/` is the same thing as an Android library. `tnet/` is the shared proxy. |
| `windows/` | Tauri 2 app. Starts tethernet-net and the Node hub, shows sign-in and status, then the hub itself; lives in the tray (Open, Sign in to Tailscale, Start with Windows, Quit). Closing the window keeps it running. |
| `android/` | Kotlin app with no AndroidX UI libraries. Starts the built-in Tailscale, shows sign-in, then opens your hub full-screen. Adds location (for Share location), file picking (for uploads), and opens straight from the hub's QR code (`https://*.ts.net` links). |

## Build

Tools: Node 22.13+, Rust (MSVC), Go, JDK 17, Android SDK with NDK 27.2, gomobile.

```bash
# Windows app (installer in windows/src-tauri/target/release/bundle/nsis/)
cd apps/windows
npm install
npm run net        # builds the sidecar into src-tauri/binaries/
npm run build
```

```bash
# Android: build the Tailscale library, then the app (APK in android/app/build/outputs/apk/)
cd apps/net
gomobile bind -target=android/arm64,android/amd64 -androidapi 26 -javapkg= -ldflags="-s -w" -o ../android/app/libs/tnmobile.aar ./mobile
cd ../android
./gradlew assembleDebug
```

## Things to know

- **The Windows app needs Node.js** installed (it runs the same hub code). Bundling Node is a follow-up.
- **Port**: the app's hub uses 7777, like `npm start`. Run one or the other, not both (or set `TETHERNET_PORT`).
- **Data**: the app keeps its data in `%APPDATA%\net.tethernet.app` (hub database and Tailscale keys), separate from a
  hub started with `npm start`.
- **Unsigned**: the installer and APK are not code-signed yet. Windows SmartScreen and Smart App Control will warn or
  block until the project is signed (see SignPath in the project notes); Android needs "install unknown apps".
- **Phone proxy**: on Android, the built-in Tailscale is reached through a proxy on 127.0.0.1. While the app runs,
  other apps on the phone could use that proxy too, just as every app can use the Tailscale app's VPN.
- **HTTPS certificates** must be enabled for the tailnet (Tailscale admin › DNS › HTTPS Certificates), as for
  `tailscale serve`.
