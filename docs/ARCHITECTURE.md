# Architecture

- `server/` — Node HTTP + WebSocket server (`index.js`), SQLite via `node:sqlite` (`db.js`), PowerShell sampler for Windows metrics (`metrics.js`, `ps/`).
- `server/auth.js`, `server/security.js` — passcode, sessions, brute-force limits, Host allow-list, headers, audit log.
- `server/hub.js`, `tasks.js`, `engine.js` — job queue, split tasks, capability benchmark and allocation recommender, standby failover.
- `server/ai.js` — OpenAI-compatible gateway at `/v1`; routes to devices that opt in; per-device and per-model switches.
- `worker/tether-worker.js` — dependency-free agent that runs on any device: runs jobs, benchmarks, and bridges local AI engines (outbound connection only).
- `public/` — vanilla JS single-page app, no build step.

Data flow for AI: client → `/v1` (API key) → hub picks a device → worker polls `/api/worker/ai/next` → calls its local engine → streams chunks back.
