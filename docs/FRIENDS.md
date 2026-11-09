# Friends: connecting Tethernet hubs

Status: **slice 1 built** (identity, invite links, signed handshake, connection check, removal) and **device sharing** (off / ask me each time / always, logged).
Running work on a friend's hub is **not built yet**; it is slice 2 below.

## Model

- Every device on one tailnet belongs to one **hub** (the computer running Tethernet).
- Each hub has an **Ed25519 key pair**, created on first use. Its **hub ID** is derived from the public key
  (`tn_` + first 32 base64url characters of SHA-256 of the public key), so an ID cannot be claimed without the key.
- Two hubs become **friends** through a one-time **invite link**. Friendship is directional:
  - If Alice invites Bob and Bob accepts, Bob's hub may call Alice's hub (Alice has an *inbound* friend; Bob has an *outbound* one).
  - For both directions, Bob invites Alice back. The Friends page shows "they can reach you" and "you can reach them" separately.

## Reachability

Hubs on different tailnets cannot see each other. Before inviting, Alice **shares her hub machine** with Bob in Tailscale
(admin console › Machines › Share). Bob's devices then reach Alice's `https://<alice>.ts.net` address over Tailscale,
end-to-end encrypted. Nothing is exposed to the public internet. The invite link is itself a reachability test: if Bob
cannot open it, the machine isn't shared yet.

## Invite link

`https://<alice>.ts.net/join.html#<code>` where `<code>` is base64url JSON:
`{ v: 1, u: <alice hub URL>, h: <alice hub ID>, p: <alice public key>, i: <invite ID>, s: <secret>, n: <alice hub name> }`.

- The code sits in the URL **fragment**, which browsers never send to servers, so it is not logged anywhere.
- The secret is 32 random bytes; the hub stores only its SHA-256. Invites are **single use** and **expire** (default 24 h, max 7 days).
- The join page only shows the code and forwards it to the visitor's *own* Tethernet; it calls no API.
- Anyone holding an unused link can accept it, like a door key. Alice sees who joined and can remove them at any time.

## Handshake

1. Bob pastes the link in his own Tethernet (Friends › Accept). His hub, not his browser, does the rest.
2. Bob's hub checks the URL (only `https://*.ts.net`; tests may allow `http://127.0.0.1`) and that `h` matches `p`. This **pins**
   Alice's key: a different machine answering at that address cannot pass step 4.
3. Bob's hub sends `POST /api/friends/handshake` with the invite ID, the secret and Bob's hub ID, public key, name and URL,
   **signed with Bob's key**.
4. Alice's hub verifies the signature, that Bob's ID matches his key, and that the invite is unused and unexpired, then marks it
   used (atomically) and stores Bob as an inbound friend. It replies with a statement signed by Alice's key, which Bob verifies
   with the pinned key before storing Alice as an outbound friend.

## Signed requests between hubs

Every later hub-to-hub call carries `x-tethernet-hub`, `x-tethernet-ts`, `x-tethernet-nonce` and `x-tethernet-sig`, where the
signature covers `TN1 / method / path / timestamp / nonce / SHA-256(body)`. The receiver rejects unknown or removed hubs,
timestamps more than 2 minutes off, and reused nonces. Friend routes do not use browser sessions or cookies, have their own
rate limit, and only accept small bodies (64 KB). Responses to `ping` are signed too.

Built calls: `handshake`, `ping` (connection check), `bye` (tell the other hub you removed them).

## What a friend can do today

Only what you allow per friend: the names, type and online status of your devices (Off, Ask me each time with "allow once for 10 minutes", or Always allow). A friend cannot see your addresses, locations, files, terminal, AI or jobs. All existing
API routes still require your own signed-in session or worker token.

## Slice 2: running work on a friend's hub (not built)

- **Per-friend permissions, off by default**, set by the hub that does the work: AI inference (chosen models), and later a
  short list of prebuilt task types. Arbitrary shell commands from friends stay off, and if ever offered, run only in a sandbox
  (Windows Sandbox, a container, or a low-privilege account) with CPU, memory, time and disk caps.
- **Approval**: optional "ask me each time" per friend, shown as a notification on the owner's devices.
- **Quotas**: hours per day, concurrent jobs, max input size; only while charging / idle for phones and laptops.
- **Results**: returned through the same signed channel; inputs and outputs never stored longer than the job needs.
- **Audit**: every friend request recorded in Security › Activity.

## Known limits

- The private key is stored in the hub's database (like the passcode hash). Anyone with a copy of `tether.db` can act as the hub.
  Moving it to Windows DPAPI is a follow-up.
- A standby hub has its own identity; friends connect to the primary.
- Removing a friend tells their hub when it can be reached; if it can't, their side still lists you until their next check fails.
