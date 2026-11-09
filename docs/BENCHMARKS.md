# Benchmarks

Run with `npm run bench` (starts a throwaway server and a mock Ollama engine; rate limit disabled for the run).
Measured on Node 24, i7-13650HX, Windows 11, loopback, single process.

| Test | Throughput | p50 | p95 | p99 |
|---|---|---|---|---|
| `GET /` static page (20 concurrent) | ~6,000 req/s | 2.8 ms | 6.3 ms | 12 ms |
| `GET /api/system` authed JSON (20 concurrent) | ~410 req/s | 21 ms | 41 ms | 960 ms* |
| `GET /api/history?range=1h` (10 concurrent) | ~1,500 req/s | 3.7 ms | 24 ms | 27 ms |
| Wrong-passcode login (scrypt N=32768) | ~11/s | 82 ms | 133 ms | — |
| AI gateway chat, mock engine, sequential | ~18–32 req/s | 30–58 ms | 45–81 ms | — |
| AI gateway chat, mock engine, 8 concurrent | ~250–320 req/s | 24 ms | 37–50 ms | 41–63 ms |
| Job dispatch, 1 worker, trivial `echo` | ~0.5 jobs/s | | | |

\* p99 is the first request after the 5 s Tailscale status cache expires (a `tailscale status` run).

## Findings fixed because of the benchmarks
- Concurrent callers each launched their own `tailscale status`; they now share one run (`/api/system` p95 360 ms → 41 ms).
- A worker with all AI slots busy slept 1.5 s before taking the next request, so 8 concurrent chats took ~6 s (3 req/s). It now wakes the moment a slot frees and defaults to 4 slots (3 → ~300 req/s).
- The per-address API rate limit (1,500/min) throttled legitimate bursts; it is now 6,000/min, API paths only, and configurable via `TETHER_RATE_LIMIT`.

## Open
- Job dispatch is poll-driven (~2 s per job per worker slot). Fine for long tasks, slow for thousands of tiny ones; a long-poll for jobs would fix it.
