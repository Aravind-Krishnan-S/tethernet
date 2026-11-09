# Review (shark panel) — summary

Five independent reviewers (market, legal, operator/code, growth) examined the project. Code issues were fixed; strategic items need an owner decision.

## Fixed
- Process crash if a locked file blocked trash cleanup; added process-level error handlers.
- 100 KB request cap broke worker output, AI chunks and task data → 256 KB default, 8 MB for worker/hub/task routes, UTF-8-safe body reading; worker output is sent in ≤32 KB pieces and bounded.
- Parallel same-name uploads could overwrite each other → atomic name reservation.
- Download streams leaked file handles when a phone disconnected.
- Parallel password guesses all passed the lock check → attempts counted before hashing.
- Any signed-in session could replace the passcode → setup only works before a passcode exists.
- Setup text said 6 characters; server requires 10.
- GPU name placed in chart tooltip HTML unescaped.
- Websocket upgrade socket error listener added.

## Needs a decision / still open
- **Name:** renamed from "Tether" to "Tethernet". No live US trademark for TETHERNET (one abandoned 2001 filing); similar names in use: a TetherNet Android VPN app and Tethernet, Inc. Check WIPO/UK before publishing.
- **Focus:** reviewers recommend leading with one wedge (share your PC's local AI with your other devices over Tailscale) and presenting the rest as extras; compare honestly with LiteLLM, Open WebUI, Exo.
- Hub sync key can read the passcode hash and merge jobs; give each standby its own revocable secret.
- AI stream has no idle watchdog if a device vanishes mid-stream.
- Shards on a silent worker are re-queued without cancelling the original.
- Standby takeover cannot distinguish a partition from a dead primary.
- No upload size/disk-space quota; terminal session count/size not capped.
- File delete/rename and hub job creation are not yet in the audit log.
- Tile source for the map is fixed to tile.openstreetmap.org (OSM policy discourages heavy default use); make it configurable.
