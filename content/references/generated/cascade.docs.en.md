---
title: Cascade documentation
url: https://github.com/CoreMatch/Cascade/blob/main/docs/plugins/README.md
publishedAt: 2026-11-25
summary: Rusted Warfare edge reverse proxy: routes clients to game backends by room code, authenticates via HRPAuth, forwards native protocol frames.
tags: authentication, edge, game-server, go, hrpauth, protocol, proxy, reverse-proxy, routing, rusted-warfare
lang: en
status: canonical
source: github
topic: docs
repo: CoreMatch/Cascade
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# Cascade documentation

> Source: https://github.com/CoreMatch/Cascade/blob/main/docs/plugins/README.md
> Repository: CoreMatch/Cascade
> Branch: main
> Description: Rusted Warfare edge reverse proxy: routes clients to game backends by room code, authenticates via HRPAuth, forwards native protocol frames.
> Topics: authentication, edge, game-server, go, hrpauth, protocol, proxy, reverse-proxy, routing, rusted-warfare
> Last updated: 2026-11-25
> Fetched at: 2026-11-30T09:56:02.204Z
## docs/plugins/README.md

Source: https://github.com/CoreMatch/Cascade/blob/main/docs/plugins/README.md

# Cascade out-of-process plugins (cascade-plugin/v1)

Cascade's extension surface is **out-of-process plugins**: a plugin is a separate process running its own HTTP service;
Cascade is the caller, never executes plugin code, and plugins never link Cascade. The mechanism is isomorphic to
Avalon's out-of-process plugin system (`avalon-plugin/v1`), making it easy to borrow from each other and
reuse the toolchain. Design basis: the competitor plugin-mechanism survey
(`/home/lnb/Desktop/HA/rw/PLUGIN-SYSTEM-SURVEY-20261107.md`: all three in-process plugin systems froze or died with their projects;
putting the extension surface on the governance plane and isolating processes is the convergence direction) and Avalon knowledge/0006.

## Documentation

| File | Content |
|---|---|
| [GETTING-STARTED.md](GETTING-STARTED.md) | From zero to a plugin that actually receives events (including fault drills and a common-errors quick reference) |
| [EVENT-CATALOG.md](EVENT-CATALOG.md) | Event names, payload fields, tiers (contract text) |
| [AUTH-AND-NEGOTIATION.md](AUTH-AND-NEGOTIATION.md) | Bidirectional HMAC signing and manifest negotiation |
| [FAILURE-MODES.md](FAILURE-MODES.md) | Deterministic behavior for each failure class (plugins never stall the main chain) |
| [NON-GOALS.md](NON-GOALS.md) | What v1 explicitly does not do (boundaries are decisions, not omissions) |
| [template/](template/) | route-watcher reference implementation (Go standard library, copyable as a whole, with self-tests) |

## Quick start

1. The plugin process listens on an HTTP address and implements `GET /v1/manifest` and
   `POST /v1/events/{name}` (see [template/](template/)).
2. Put `Plugins.json` in the Cascade working directory:

```json
{
  "version": 1,
  "admissionTimeoutMs": 2500,
  "deliveryTimeoutMs": 10000,
  "outboxCapacity": 128,
  "entries": [
    {
      "name": "route-watcher",
      "baseUrl": "http://127.0.0.1:9801",
      "secrets": ["<32+ char hex shared secret>"],
      "enabled": true,
      "vetoEvents": ["player.route"]
    }
  ]
}
```

3. Start the plugin, then start/restart Cascade. During startup Cascade fetches each plugin's
   manifest in parallel to complete the handshake; an unreachable plugin does not block startup, and the background retries with 5s→5min backoff.

Configuration discipline matches Cascade itself: **missing/empty manifest = zero plugins, zero regression**;
**invalid manifest = explicit startup failure**, never a silent downgrade.

## Correspondence with Avalon's plugin system

| Mechanism | Avalon | Cascade |
|---|---|---|
| Manifest file | `/data/Plugins.json` | `Plugins.json` in the working directory |
| Protocol identifier | `avalon-plugin/v1` | `cascade-plugin/v1` |
| Signature headers | `X-Avalon-Timestamp/Signature` | `X-Cascade-Timestamp/Signature` |
| Negotiation | `GET {base}/v1/manifest` | same |
| Delivery endpoint | `POST {base}/v1/events/{name}` | same |
| Tiers | observe / veto / deliver(WAL) | observe / veto (deliver is backlog) |
| Veto authorization | `vetoEvents` + manifest declaration, dual gates | same |
| Failure semantics | veto fail-open, observe discarded on failure | same |

## Deployment

- Plugins and Cascade are deployed as separate processes and can be started/stopped/replaced/upgraded independently; after a plugin restarts, Cascade
  automatically renegotiates (connection-level failure → mark unready → refetch the manifest in the background).
- No statefulness requirement for plugins: events carry an `eventId`; observe-tier events may be dropped when the queue is full,
  and plugins tolerate loss according to their own needs (v1 has no replay).
- Local stack shape: `stack/up.sh` starts `local/cascade-plugin/route-watcher`
  (built from this repository's `docs/plugins/template`), with the manifest at
  `local/cascade/Plugins.json`.

## docs/plugins/template/README.md

Source: https://github.com/CoreMatch/Cascade/blob/main/docs/plugins/template/README.md

# Cascade plugin template (route-watcher)

A reference implementation of the cascade-plugin/v1 contract, copyable as a whole and independently compilable (Go standard library only).
The mechanism is isomorphic to Avalon `docs/plugins/template`: the plugin is an independent HTTP service and
Cascade is the caller.

## Running

```bash
go build -o route-watcher .
./route-watcher -addr 127.0.0.1:9801 -secret <32+ char hex, matching Plugins.json>
```

Register it in `Plugins.json` in the Cascade working directory:

```json
{
  "version": 1,
  "entries": [
    {
      "name": "route-watcher",
      "baseUrl": "http://127.0.0.1:9801",
      "secrets": ["<hex identical to -secret>"],
      "enabled": true,
      "vetoEvents": ["player.route"]
    }
  ]
}
```

After Cascade starts, it fetches `/v1/manifest` to complete the handshake (log line `[plugin] route-watcher
ready: ...`), then delivers events according to subscriptions. When `vetoEvents` is absent, the plugin only receives
`player.route` at the observe tier and cannot veto.

## Drill switches

| Switch | Effect | Host semantics verified |
|---|---|---|
| `-deny` | Veto all `player.route` | Veto interception: the player stays in the lobby and receives the reason |
| `-hang-ms 5000` | Sleep before deciding | Timeout fail-open: Cascade proceeds and counts it |
| `-crash-after 1` | Exit after handling 1 event | Crash isolation: the main chain is unaffected and the background renegotiates |

## docs/plugins/AUTH-AND-NEGOTIATION.md

Source: https://github.com/CoreMatch/Cascade/blob/main/docs/plugins/AUTH-AND-NEGOTIATION.md

# Authentication and negotiation (cascade-plugin/v1)

## Bidirectional HMAC-SHA256 signing

Requests and responses **both** carry two headers:

| Header | Value |
|---|---|
| `X-Cascade-Timestamp` | unix seconds (decimal string) |
| `X-Cascade-Signature` | `v1=` + hex(HMAC-SHA256(secret, `"<unix seconds>.<raw body>"`)) |

- The signature covers the timestamp and the raw body, preventing tampering with either; for `GET /v1/manifest` the body participates
  in the signature as an empty string.
- Timestamp skew tolerance is ±300 seconds.
- Cascade signs outbound requests with `secrets[0]` (the primary key); when verifying responses it tries
  all keys one by one (list semantics support rotation overlap). The plugin side is the reverse: it verifies requests
  with its own keys and signs responses.
- Keys are hex strings of at least 16 bytes (`Plugins.json` and the plugin `-secret` must match).
- Signature-verification failure is an attack surface rather than an error: plugins must return 401; Cascade treats unsigned/invalid
  responses as malformed (see FAILURE-MODES).
- The HTTP client does not follow 3xx: a redirected request no longer carries the original signature semantics, so it is always treated
  as a failure.

## manifest negotiation

- Endpoint: `GET {base}/v1/manifest` (signed request + signed response).
- Response body limit 64KB; the response must be valid JSON and:

```json
{
  "schema": "cascade-plugin/manifest",
  "protocol": "cascade-plugin/v1",
  "id": "<plugin self-reported>",
  "version": "<plugin self-reported>",
  "events": { "<event name>": {"versions": [1], "veto": false} },
  "timeoutMs": 0,
  "maxConcurrency": 1
}
```

- `schema`/`protocol` must match exactly (Cascade plugins must not speak the Avalon dialect,
  and vice versa); `id`/`version` must be non-empty.
- Negotiation result = per-event version intersection (v1 only has version 1); `veto: true` is meaningful only on
  dual-mode events (`player.route`), and it still takes effect only if operations authorizes it in `vetoEvents`
  (**dual gates, deny by default**).
- `timeoutMs` is the plugin's self-reported processing budget: Cascade caps it with its own upper limit via min.
- `maxConcurrency` is a reserved field: Cascade always treats plugins as a single worker (preserving order).

## Negotiation timing

- At startup, the first round of negotiation runs in parallel (each plugin has its own timeout = `admissionTimeoutMs`);
  failures are only logged, and startup is not dragged down by unreachable plugins.
- Not-ready plugins are retried in the background by their own workers, with 5s → 5min backoff.
- After being ready, a connection-level failure (refused/DNS/process death) → mark unready, back to the negotiation
  path; a timeout **does not** count as a connection-level failure (it follows delivery-failure semantics).
- On successful negotiation, backlogged events with mismatched versions are discarded and counted.

## docs/plugins/EVENT-CATALOG.md

Source: https://github.com/CoreMatch/Cascade/blob/main/docs/plugins/EVENT-CATALOG.md

# Event catalog (cascade-plugin/v1)

Event names are stable identifiers used for manifest subscription, negotiation and endpoint paths
(`POST {base}/v1/events/{name}`). All v1 events have only version 1.

| Event | Trigger moment | Tier | Vetoable |
|---|---|---|---|
| `player.registered` | After player registration + successful backend session identity binding | observe | no |
| `player.route` | When an MCA match decision is produced, before the 178 redirect packet is sent | dual-mode | yes (must be authorized + declared) |
| `player.routed` | After the 178 redirect packet is successfully written to the client connection | observe | no |

## Common envelope

All event payloads share the same shape (identical to the Avalon envelope):

| Field | Type | Description |
|---|---|---|
| `eventId` | string | `evt_` + 26-character ULID; fixed once generated |
| `event` | string | event name |
| `eventVersion` | int | always 1 |
| `occurredAt` | string | RFC3339Nano (UTC) |
| `proxy` | object | host section, see below |
| `player` | object | player section, see below |

`proxy` section:

| Field | Description |
|---|---|
| `proxyId` | config `proxy_issuer` (an operation-recognizable instance identifier) |
| `publicHost` | `public_game_host` (redirect target host, optional) |
| `hostVersion` | plugin protocol host version (for observability) |

`player` section (plugins are key-authenticated, operation-trusted infrastructure, at the same trust level as
Avalon plugin events carrying player profiles):

| Field | Description |
|---|---|
| `playerId` | game-side player ID |
| `name` | player name |
| `authenticated` | whether an Armorial account is bound |
| `haUserUuid` | Armorial account UUID when bound (omitted for guests) |

## player.registered

Additional fields:

| Field | Description |
|---|---|
| `backend.backendId` | the backend at the time binding completes (usually the lobby) |

## player.route (dual-mode)

Additional fields:

| Field | Description |
|---|---|
| `backend.backendId` | current backend |
| `decision.source` | decision source, currently always `mca` |
| `decision.backendId` | backend ID the decision wants to send to |
| `decision.joinTarget` | child-server `host:port` carried by the MCA match (optional) |
| `decision.groupId` / `matchType` / `teamId` | match information (for logging) |

**Decision response** (only needed by plugins participating in veto consultation):

```json
{"allowed": true}
{"allowed": false, "reason": "human-readable veto reason (required)"}
```

- Any authorized plugin vetoeing means veto: the player stays in the lobby and receives a localized veto message (in Chinese,
  `无法进入对局：<reason>`; reason sanitization: strip control characters, truncate to 200 runes, prefix with the plugin name).
- When allowed, all subscribers (including veto participants) receive an observe copy with the same `eventId`.
- When vetoed, no redirect occurs and there is no observe copy.
- Subscribers not authorized/not declaring veto in the manifest receive the event at the observe tier and do not participate in consultation.

## player.routed

Additional fields:

| Field | Description |
|---|---|
| `backend.backendId` | target backend ID |
| `target` | 178 redirect target (the proxy's own `publicHost:jumpPort`, not the backend's real address) |

## docs/plugins/FAILURE-MODES.md

Source: https://github.com/CoreMatch/Cascade/blob/main/docs/plugins/FAILURE-MODES.md

# Failure modes (cascade-plugin/v1)

General principle: **no plugin failure may block the player chain**. The observe tier delivers best-effort; the veto tier
fails open except for a "valid veto".

## Host side (Cascade)

| Failure | Behavior |
|---|---|
| Manifest missing/empty | zero plugins, zero network I/O, behavior byte-for-byte identical to not enabled |
| Invalid manifest (version/duplicate name/invalid URL/short key/unknown veto event) | explicit startup failure, no silent downgrade |
| Plugin unreachable at startup | log it, background backoff renegotiation (5s→5min), does not block startup |
| Observe-tier delivery failure (non-2xx/timeout/signature failure) | discard that item + count `dropped`, no retry |
| Observe-tier connection-level failure (refused/process death) | mark unready → renegotiate; during this period events keep queuing (backlog) |
| Queue full | drop the oldest + count + WARN |
| Veto tier: timeout/unreachable/non-2xx/unsigned response/signature failure/invalid JSON/missing `allowed`/veto without reason | **fail-open allow** + count `fail_open` + WARN |
| Veto tier: authorized plugin not ready | skip consultation, count `fail_open` (it should have participated) |
| Veto tier: valid veto | cancel the redirect; the player receives a localized message (with the sanitized reason); count `denied` |
| worker panic | recover + ERROR log; other plugins are unaffected |

## Plugin-side obligations

| Scenario | Obligation |
|---|---|
| Signature verification failure | return 401, do not process |
| Unsubscribed event arrives | return 404 (configuration drift signal) |
| Invalid payload | return non-2xx (observe tier will be dropped and counted); if you only want to skip, return 200 |
| Veto without a reason | the host will treat it as a malformed response and fail open—a veto must give a human-readable reason |
| Duplicate delivery | the observe tier does not guarantee exactly-once; plugins deduplicate by `eventId` as needed |

## Counters

Each plugin maintains `delivered / dropped / denied / fail_open / queued`;
the startup log prints a ready line, and shutdown prints a shutdown summary;
`GET /api/plugins` returns a real-time status snapshot of all plugins
(`internal/plugin/hub.go::PluginStatus`, with field names locked by the contract).

## docs/plugins/GETTING-STARTED.md

Source: https://github.com/CoreMatch/Cascade/blob/main/docs/plugins/GETTING-STARTED.md

# Quick start: writing a Cascade plugin

Using the reference implementation `template/` (route-watcher) as an example, from zero to an out-of-process plugin that actually receives events.
No Cascade source changes are needed throughout.

## 1. Prepare a secret

The secret is a hex string shared between the plugin and Cascade (≥16 bytes = 32 hex characters):

```bash
openssl rand -hex 32
```

## 2. Start the plugin process

```bash
cd docs/plugins/template
go run . -addr 127.0.0.1:9801 -secret <hex from the previous step>
```

Seeing `route-watcher listening on 127.0.0.1:9801` means it is ready. The plugin only listens;
**it does not need to connect to Cascade actively**—the direction is Cascade calling the plugin.

## 3. Register the manifest

Create/edit `Plugins.json` in the Cascade working directory (the directory containing `config.yaml`):

```json
{
  "version": 1,
  "entries": [
    {
      "name": "route-watcher",
      "baseUrl": "http://127.0.0.1:9801",
      "secrets": ["<hex identical to -secret>"],
      "enabled": true,
      "vetoEvents": ["player.route"]
    }
  ]
}
```

- `name` is unique and used for logs and status;
- the first entry of `secrets` is the primary signing key; the list supports rotation overlap;
- `vetoEvents` is the veto authorization, **deny by default**: if omitted, the plugin can only observe
  `player.route` and cannot veto.

## 4. Start/restart Cascade

```
[plugin] route-watcher ready: id=route-watcher version=0.1.0 events=[player.registered, player.route, player.routed]
```

This line means the handshake succeeded. If `manifest negotiation failed at boot` appears:
the plugin is not running, the address/secret does not match, or manifest fields do not match the contract—check against
AUTH-AND-NEGOTIATION.md; Cascade retries in the background with backoff and the main chain is unaffected.

## 5. Verify the event actually arrives

After any player completes registration (real client or probe), the plugin log should show:

```
[player.registered] id=evt_... player=<name>(<player ID>) backend=<backend> authenticated=<bool>
```

If MCA match routing is configured (the `mca` block in `config.yaml`) and the player has a valid match,
`[player.route]` (veto consultation + an observe copy after allowing, two lines with the same
`eventId`) and `[player.routed]` also appear in order.

## 6. Fault drills (optional)

The template ships with drill switches for verifying host failure isolation:

```bash
go run . -addr 127.0.0.1:9801 -secret <hex> -deny          # veto all redirects
go run . -addr 127.0.0.1:9801 -secret <hex> -hang-ms 5000  # timeout fail-open
go run . -addr 127.0.0.1:9801 -secret <hex> -crash-after 1  # crash isolation
```

See FAILURE-MODES.md for the expected behavior item by item.

## Common errors quick reference

| Symptom | Cause |
|---|---|
| `401` rejection | secret mismatch / timestamp skew over ±300s |
| Handshake failure `manifest schema/protocol` | the plugin speaks another dialect (such as avalon-plugin/v1) |
| Event does not arrive | not subscribed in `Handle` (not declared in the manifest); or the plugin is not ready |
| Veto does not take effect | not authorized in `vetoEvents`, or the decision `allowed:false` gives no `reason` (no reason = malformed response = fail-open) |

## docs/plugins/NON-GOALS.md

Source: https://github.com/CoreMatch/Cascade/blob/main/docs/plugins/NON-GOALS.md

# Non-goals (what v1 explicitly does not do)

Aligned with the NON-GOALS of Avalon's plugin system, recording v1's boundaries to avoid misreading
the backlog as defects. Each item is a **decision**, not an omission.

1. **No hot reload**: changes to `Plugins.json` take effect only after restarting Cascade. Plugin processes
   themselves can be started/stopped/replaced independently at any time (connection-level failures trigger automatic renegotiation), but the manifest topology
   (adding/removing plugins, changing secrets) does not take effect without a restart.
2. **No plugin→Cascade calls**: v1 has only one direction, Cascade→plugin. Plugins
   cannot send instructions to Cascade on their own (for example initiating a redirect); if that capability is needed, design
   a separate authentication surface rather than opening it implicitly.
3. **No deliver tier (WAL at-least-once)**: Cascade currently has no events that must survive a plugin
   outage (match settlement happens on the backend side, carried by Avalon's game.over).
   Discarding observe-tier events on failure is **semantics**, not a defect; if events that must not be lost appear in the future, add them in the same shape as
   Avalon `outbox.go`, without reworking the existing two tiers.
4. **~~No HTTP status endpoint~~ (that decision has been reversed)**: the contract library has registered
   `GET /api/plugins` as part of the interface surface (`cascade-proxy.yaml`);
   permanently carrying a "planned endpoint" exemption would mean having no line of defense; the endpoint is implemented—it returns
   `{"plugins": [PluginStatus...]}`, with field names matching the contract-locked camelCase,
   and the field-level alignment test is `internal/plugin/hub_test.go::TestPluginStatusJSONContract`.
5. **No plugin distribution/marketplace**: plugins are deployed by operators themselves (binary/container both fine).
   The lesson from the competitor survey: binding distribution to a single-point domain zeroes out the ecosystem; if done in the future, it must be
   content-addressed (such as GitHub Releases) and decoupled from host-version compatibility via the manifest negotiation gate.
6. **Cascade does not start plugin processes**: plugin lifecycle belongs to operations/deployment systems (the local stack
   is managed by `stack/up.sh`). Cascade is only responsible for calling, negotiation and failure isolation.
7. **No loading third-party code into the process**: the extension surface is out-of-process HTTP only. Any proposal for
   an "in-process plugin/script engine" conflicts with this item and requires overturning this item first (see the competitor survey conclusion:
   zero isolation in-process is a common cause of failure).
8. **No multi-version parallel negotiation**: each event v1 has only version 1. The version-intersection mechanism is in place
   (manifest `versions`), but the host does not yet send versions >1.
