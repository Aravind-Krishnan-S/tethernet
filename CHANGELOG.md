# Changelog

## 0.2.0 — unreleased
- AI gateway works with Ollama, LM Studio, llama.cpp (llama-server), KoboldCpp, Jan, vLLM, text-generation-webui, GPT4All, LocalAI and any OpenAI-compatible server.
- Directions in Google or Apple Maps for devices with an accurate location.
- Security hardening: Host allow-list, CSP and security headers, stronger passcodes and hashing, session expiry, brute-force and rate limits, audit log, Security page.
- Device names are shown relative to the viewer ("This device" / "Hub").
- Test suites in `test/`; CI workflow.
- Renamed to Tethernet. Run from a zip (`start.bat`), `npx tethernet`, or the new apps.
- Friends: connect hubs with one-time invite links and signed requests; per-friend device sharing (off / ask me each time / always), every look logged.
- Activity log entries are hash-chained; the Security page says if one was edited or removed.
- Switch Windows power mode and power plan from Tethernet; ASUS fan profile through the optional admin helper (opt-in).
- "Open on phone" QR code (sidebar, laptop login page, Setup guide); Setup guide page.
- Windows app (Tauri) and Android app, both with Tailscale built in (`apps/`).
- Fixed icons blinking on refresh.

## 0.1.0
- Live and historic monitor, apps, terminal, devices and locations, files and phone backup, hub with task splitting, fans and power modes.
