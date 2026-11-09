# Contributing

1. Node 22.13+ and `npm install`.
2. `npm start` runs Tethernet on http://localhost:7777.
3. `npm test` runs all suites (they start throwaway servers on ports 7790–7795 with temporary data).
4. Keep the server dependency-light and the worker dependency-free (Node 18+).
5. Match the surrounding code style; no build step for the front end.
6. Security-relevant changes need a test in `test/security.test.mjs` (or `test/friends.test.mjs` for hub-to-hub).
7. Apps: see [apps/README.md](apps/README.md) for the Windows (Tauri + Go) and Android (Kotlin + gomobile) builds.

By contributing you agree your work is licensed under Apache-2.0.
