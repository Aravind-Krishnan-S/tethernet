# Security policy

Tethernet can run commands, open a terminal and read files on the computer it runs on, so it is built to be reachable only by you.

## Reporting a vulnerability
Please **do not open a public issue**. Use GitHub's "Report a vulnerability" (private security advisory) on this repository, or email the maintainers. Include steps to reproduce and the version. We aim to acknowledge within 72 hours.

## What Tethernet does to protect you
- Answers only to the local machine and Tailscale addresses; every other source address is refused.
- Host-header allow-list (blocks DNS-rebinding), strict Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff`, no-referrer.
- Passcode: at least 10 characters, scrypt (N=32768) with per-passcode salt; old hashes are upgraded at next sign-in.
- Sessions: HttpOnly, SameSite=Strict cookies; 7-day idle and 30-day absolute expiry; viewable and revocable under **Security**.
- Brute-force protection per address and across all addresses; per-address request rate limit.
- CSRF defence: every state-changing request must come from Tethernet's own origin.
- First-run setup and passcode reset are possible only on the computer itself (reset needs Windows Hello).
- Activity log of sign-ins, launches, terminals, locks and key changes (kept 180 days).
- AI gateway keys and worker tokens are stored hashed; devices must opt in to share AI and are off by default.
- IP-based location estimates are **off by default** (they send IPs to a third party over plain HTTP).

## Things you should know
- Anyone holding your passcode and on your tailnet can run commands as you. Use a long passcode and Tailscale ACLs.
- Serve Tethernet over HTTPS (`tailscale serve`) if you can; plain HTTP over Tailscale is still encrypted by WireGuard but browsers withhold GPS.
- Do not expose the port to the internet or through Funnel.
