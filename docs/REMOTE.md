# Remote desktop: build contract

See and control this computer from any signed-in Tethernet device (browser or the Android app), as a low-latency video
stream. "Zero latency" is not physically possible (capture, encode, network, decode and draw all take time); the goal is a
stream that feels instant: about 30–80 ms on the same network or a direct Tailscale path, with a constant frame rate that
never lets old frames pile up.

## Pipeline

```
PC:   ffmpeg ddagrab (desktop duplication, GPU) → hardware H.264 (Intel QSV / NVIDIA NVENC / AMD AMF, else x264)
      → Annex-B access units (one AUD-delimited unit per frame) → WebSocket /ws/remote (binary)
Phone/browser: WebCodecs VideoDecoder (hardware) → canvas, newest frame only
Back: pointer / touch / keyboard events as small JSON messages → SendInput on the PC
```

WebSocket (TCP) on purpose, not WebRTC: the Android app reaches the hub through its built-in Tailscale proxy, which only
carries TCP/HTTPS. Old data is never queued: when the connection is slow the server drops delta frames until the next
key frame, and the viewer draws only the newest decoded frame.

## Who builds what (never edit another owner's files)

| Path | What | Owner |
|---|---|---|
| `server/remote/capture.js`, `server/remote/au.js`, `server/remote/index.js`, `server/index.js` mounts, `test/remote.test.mjs` | ffmpeg capture and encoder choice, access-unit splitter, WebSocket session, settings, audit | lead |
| `public/js/views/remote.js`, `public/css/remote.css` | the viewer: decoder, canvas, mouse/touch/keyboard capture, toolbar, stats | viewer worker |
| `server/remote/input.js`, native helper methods in `server/desk/native/helper.cs` (+ `server/desk/native/index.js` only if a new call style is unavoidable), `test/remote-input.test.mjs` | injecting mouse and keyboard on Windows, monitor geometry | input worker |
| `public/js/main.js`, `server/index.js`, `server/security.js`, `README.md` | wiring | lead |

## WebSocket `/ws/remote`

`GET /ws/remote?monitor=0&fps=60&bitrate=8000&scale=100&control=1` with the signed-in session cookie, same origin (the hub
checks this like `/ws/term`).

Query / `cfg` values: `monitor` index (0-based, as listed in `hello.monitors`), `fps` 15–60, `bitrate` in kbit/s 500–40000,
`scale` 25–100 (percent of the captured size), `control` 1 or 0 (0 = view only: all input messages are ignored).

### Server → client

1. **First message, text JSON** (sent once the first key frame exists, always before any binary frame):
   `{"type":"hello","w":1920,"h":1200,"fps":60,"bitrate":8000,"scale":100,"codec":"avc1.640028","encoder":"h264_qsv","monitor":0,"monitors":[{"index":0,"name":"\\\\.\\DISPLAY1","w":1920,"h":1200,"primary":true}],"control":true}`
   `w`/`h` are the encoded picture size. `codec` is the exact WebCodecs codec string. After a `cfg` change the server sends a
   new `hello`; the viewer must reconfigure its decoder and wait for the key frame that follows.
2. **Binary frames**, one H.264 access unit each (Annex-B, starts with an access unit delimiter; key frames carry SPS+PPS):
   `byte 0` = 1 key frame or 2 delta frame, `bytes 1–4` = uint32 little-endian `Date.now() & 0xFFFFFFFF` when the server
   finished the frame (for the viewer's latency estimate), `bytes 5…` = the access unit. No B-frames, so decode order is
   display order. Feed each as `new EncodedVideoChunk({ type: 'key' | 'delta', timestamp: <increasing µs>, data })`; **no**
   `description` (Annex-B stream).
3. **Text JSON**:
   - `{"type":"pong","n":<echo>,"c":<echo of the client's c>}` answering a ping.
   - `{"type":"stats","fps":58,"kbps":7400,"dropped":0,"encoder":"h264_qsv"}` about once a second.
   - `{"type":"error","message":"…plain words…"}` then the socket closes (no encoder, ffmpeg missing, too many viewers, PC locked…).
   - `{"type":"cursor","shape":"arrow"}` is reserved, not sent yet.

### Client → server (text JSON, all optional except where noted)

- `{"t":"ping","n":1,"c":<performance.now()>}` about once a second; the pong gives the round trip.
- `{"t":"cfg","fps":60,"bitrate":8000,"scale":100,"monitor":0}` any subset; restarts the encoder with the new values.
- `{"t":"key"}` ask for a key frame (decoder error, tab came back). May restart the encoder; answered by a key frame soon.
- Input (ignored when `control` is 0). Coordinates are **normalized** 0..1 of the picture, so scaling never matters:
  `{"t":"mm","x":0.5,"y":0.3}` move · `{"t":"md","b":0,"x":0.5,"y":0.3}` button down · `{"t":"mu","b":0,"x":…,"y":…}` button up
  (`b` is `MouseEvent.button`: 0 left, 1 middle, 2 right) · `{"t":"wh","dx":0,"dy":-120}` wheel (WheelEvent deltas in pixels,
  positive `dy` = scroll down; the server converts to wheel notches) · `{"t":"rel","dx":5,"dy":-3}` relative move in
  **picture pixels** (trackpad mode) · `{"t":"kd","c":"KeyA"}` / `{"t":"ku","c":"KeyA"}` key down/up by
  `KeyboardEvent.code` · `{"t":"tx","s":"héllo"}` type this text (Unicode; for phone keyboards) · `{"t":"rk"}` release every key
  and button (sent when focus is lost).
  Up to ~120 `mm` per second must be fine; the server coalesces.

## Rules for everyone

- Node 22+, ESM, no new npm dependencies. The viewer is plain browser JS (no build step, no libraries), strict CSP:
  `script-src 'self'` (no inline scripts, no eval), `connect-src 'self'` (same-origin WebSocket), `img-src 'self' data: blob:`.
- Security: only a signed-in session may connect; nothing here opens a port. Input is injected only when `control` is on.
  Every start and stop is audited by the lead. Keys and buttons held by a viewer are released when it disconnects.
- Plain-English UI text, matching Tethernet's look (tokens in `public/css/app.css`, icons via `icon('name')` from `lib.js`).
- Report: what you built, what you left out and why, files touched, how you tested.
