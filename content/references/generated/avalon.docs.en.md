---
title: Avalon documentation
url: https://github.com/CoreMatch/Avalon/blob/main/docs/plugins/README.md
publishedAt: 2026-11-25
summary: Go-based Rusted Warfare dedicated server: gateway, rooms, protocol and console, with game simulation delegated to an external JVM helper.
tags: game-server, gateway, go, headless, linux, multiplayer, plugin-system, protocol, realtime, rusted-warfare
lang: en
status: canonical
source: github
topic: docs
repo: CoreMatch/Avalon
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# Avalon documentation

> Source: https://github.com/CoreMatch/Avalon/blob/main/docs/plugins/README.md
> Repository: CoreMatch/Avalon
> Branch: main
> Description: Go-based Rusted Warfare dedicated server: gateway, rooms, protocol and console, with game simulation delegated to an external JVM helper.
> Topics: game-server, gateway, go, headless, linux, multiplayer, plugin-system, protocol, realtime, rusted-warfare
> Last updated: 2026-11-25
> Fetched at: 2026-11-30T09:56:02.204Z
## docs/plugins/README.md

Source: https://github.com/CoreMatch/Avalon/blob/main/docs/plugins/README.md

# Plugin developer documentation (avalon-plugin/v1, contract v1.2.0)

Avalon plugins are **separate processes**: you run an HTTP service yourself, and Avalon acts as the client
calling you. The engine (JVM side) does not load any third-party code, and plugins never need to and cannot
connect to Avalon actively—the direction is one-way only: **Avalon → plugin**.

- Contract authority: Armorial Contract `docs/api/openapi/avalon-plugin-v1.yaml`
  (v1.2.0, three-tier event contract). When documents and the contract disagree, the contract prevails; please file an issue.
- Design records: `knowledge/0006-out-of-process-plugin-extension-points.md`
  (v1 design), `knowledge/0010-plugin-v2-implementation-status.md`
  (v2 implementation status and explicit non-goals).

## Reading order

| Document | Content |
|---|---|
| [GETTING-STARTED.md](GETTING-STARTED.md) | Write a Hello plugin from scratch: start a process, handshake, subscribe, veto responses |
| [EVENT-CATALOG.md](EVENT-CATALOG.md) | Trigger timing, payloads, vetoability, veto consequences and failure defaults for the 13 events |
| [AUTH-AND-NEGOTIATION.md](AUTH-AND-NEGOTIATION.md) | Bidirectional HMAC signing algorithm, version negotiation, key configuration and rotation |
| [FAILURE-MODES.md](FAILURE-MODES.md) | Behavior table for crashes/timeouts/unreachability/malformed responses (for operations troubleshooting) |
| [NON-GOALS.md](NON-GOALS.md) | Capabilities explicitly not provided, and why |
| [template/](template/) | Reference implementation: a Go template you can modify directly (standard library, with self-tests) |

## Three event tiers in one minute

| Tier | What you can do | What Avalon does on failure |
|---|---|---|
| **observe** (read-only observation) | Receive event pushes and return a 2xx acknowledgement | Discard the event and count it, no retry |
| **veto** (synchronous, vetoable) | Return `allowed: false` + a reason within the time limit to block the action | fail-open: your veto is treated as absent and the action proceeds |
| **deliver** (asynchronous, not vetoable) | Receive event pushes and deduplicate by `eventId` | Retry (backoff 1s..60s); replay after Avalon restarts |

Current events in each tier:

- veto: `room.create` (subscribing joins), `player.join` / `unit.operation` /
  `factory.build` / `connection.new` / `game.start` (requires explicit operations authorization, denied by default);
- deliver: `game.over`;
- observe: all the rest (see the event catalog).

## Quick self-check list

After writing a plugin, review it against this list:

- [ ] The `schema` / `protocol` returned by `GET /v1/manifest` are
  `avalon-plugin/manifest` / `avalon-plugin/v1` (exact match);
- [ ] Every request verified `X-Avalon-Signature`, and every response is signed;
- [ ] Every veto response with `allowed: false` carries a readable `reason`;
- [ ] `game.over` is deduplicated by `eventId` (at least 24h);
- [ ] Event handling is bounded and fast—your processing time is cut off by Avalon's timeout ceiling.

## docs/plugins/template/README.md

Source: https://github.com/CoreMatch/Avalon/blob/main/docs/plugins/template/README.md

# Plugin template (reference implementation)

A minimal complete plugin for the avalon-plugin/v1 contract (v1.2.0): manifest negotiation, bidirectional
HMAC signing, event dispatch and veto responses, using only the Go standard library.

- `plugin.go` — contract mechanics (signing, manifest, routing), generally not modified;
- `main.go` — Hello plugin assembly: what is subscribed and how to respond; modify this;
- `plugin_test.go` — pure standard-library self-tests that run anywhere.

## Using it as a standalone plugin

1. Copy this directory as a whole into your repository, then `go mod init your-plugin && go build .`;
2. Generate a shared secret (at least 16 bytes): `openssl rand -hex 32`;
3. Start: `./your-plugin -addr 127.0.0.1:9800 -secret <hex>`;
4. Register it in Avalon's `/data/Plugins.json` (field semantics in
   `docs/plugins/GETTING-STARTED.md`):

```json
{
  "version": 1,
  "entries": [
    {
      "name": "hello",
      "baseUrl": "http://127.0.0.1:9800",
      "secrets": ["<the same hex secret>"],
      "vetoEvents": []
    }
  ]
}
```

5. Restart Avalon; seeing the log `[Plugin] hello ready: id=hello-plugin ...` means the
   handshake succeeded.

The `-deny` flag lets you experience veto semantics: all room-creation admissions are vetoed with a reason.

## Inside the Avalon repository

This directory belongs to the Avalon module; `go build ./...` and `go vet ./...` compile it,
ensuring the template does not break silently; `internal/plugin/template_e2e_test.go` connects the template
binary to the real hub and exercises negotiation/veto/delivery.

## docs/BASELINE.md

Source: https://github.com/CoreMatch/Avalon/blob/main/docs/BASELINE.md

# BASELINE — stable-shell final regression baseline (2026-11-05)

This document is the measured baseline at the end of the "stable shell" work, for comparison by any later change.
**If these numbers drift significantly after a change, explain why before merging.**

Measurement environment: Linux x86_64, go1.26.4 (go.mod requires 1.22+),
OpenJDK 17.0.21 (`/home/lnb/jdk-17.0.21+9`).
Branch `chore/stable-shell-final` (`abc1dbd2`, verified with a clean clone;
distribution package and clean-directory run at `f1049de5`).

---

## 1. E2E matrix (real helper, clean clone verbose run)

`TestE2ERealGameMatrix` (independent helper process per group) + `TestE2ERealGameToSettlement`:

| Group | Map | Player composition | Settings | Startup time | Settlement | Replay file (entity assertion) | Group test duration |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Small 2p-all-AI-default | `Small Island (2p)` | all AI (2) | default | 3 ms | winner `[AI - Hard]`, duration 8s | `Small Island (2p) [v1.15] ….replay` (3,370 B) | 11.94 s |
| Medium 4p-client-mixed-default | `Desert (4p)` | 2 real protocol clients + 2 AI | default | 2 ms | winner `[AI - Hard]`, duration 8s | `Desert (4p) [v1.15] ….replay` (3,480 B) | 11.16 s |
| Large 10p-client-mixed-non-default | `Crossing Large (10p)` | real protocol clients + AI | `room.settings`: income=2.0 / disableNuke=true / maxUnits=300 | 2 ms | winner `[AI - Hard]`, duration 8s | `Crossing Large (10p) [v1.15] ….replay` (7,231 B) | 11.07 s |

- All reach settlement; replay files are named by the **real map** (the `mapName` field in settlement data is the engine's
  static default map name and is not updated with room.start under headless—a known phenomenon; the actual map is determined by the replay
  file name, recorded in test comments).
- `TestE2ERealGameToSettlement` (Crossing Large 10p, 2 AI, direct-connection pre-registration handshake):
  clean clone 12.73 s; worktree `-count=2` 11.22 s / 11.81 s.
- Known timing: after victory is decided, `getGameOverData` is immediately non-empty, but `replayName` is written asynchronously by the engine
  game-over flow's "Recording replay to:" redirect (later than the victory decision);
  the test polls until the replay name settles, with a 60 s ceiling (located and fixed this round, see `abc1dbd2`).

## 2. Distribution package (`dist/build-dist.sh`)

Package: `avalon-f1049de5-linux-amd64.tar.gz`

| Item | Value |
| --- | --- |
| Compressed size | 33,196,595 B (≈32 M) |
| Extracted size | 46 M (du) |
| `avalon` binary (go build -trimpath) | 12,775,204 B |
| `avalon-helper.jar` | 23,307,356 B |
| `data/gameData` | 7,971,187 B (apparent) / ≈12 M (disk usage) |

Clean-directory run (`/tmp/clean-run2`, unpack → change port/javaPath → `./start.sh`):

| Stage | Evidence |
| --- | --- |
| Cold start → `Start listening` | **3.52 s** (05:27:21 `External game core attached: ./avalon-helper.jar` → 05:27:24 listening) |
| Headless game start | console `addai`×2 (`Added 1 AI`) → `start` |
| Settlement | `gameover` → replay `Crossing Large (10p) [v1.15] (5 Nov 2026 05.27.25).replay` (6,198 B) |
| Graceful exit | `exit` → **exit code 0** |
| Config writeback | after exit `data/Config.json` still contains `gameHelperPath` (the Java-side whole-file rewrite race is fixed) |

`TestDistributionSelfContained` (automating the same flow): clean clone 23.55 s,
worktree 21.94 s, stable with `-count=2`.

## 3. JVM side (sixth-round baseline, mean of 3 runs each, `8f0e16ef`)

Measurement method see `REPO-SLIM.md` phase 3-1 (independent process launching the real jar, `-Xmx512m` +
`-Xlog:class+load`):

| Metric | Value |
| --- | --- |
| boot_done (process start → protocol loop ready) | 1,165 ms |
| engine_socket (→ engine network ready) | 3,926 ms |
| Resident RSS (3 s after ready) | ≈455 MB |
| Total classes loaded | 5,344 (479 avalon classes) |

The conclusion holds: startup time is dominated by loading the closed-source engine (≈3-4 s); jar slimming does not change startup speed.

## 4. Repository and test surface

| Item | Value |
| --- | --- |
| `git archive` | 25,036,800 B |
| JVM-side lines / files | 32,666 lines / 380 files |
| Go test packages | `go test ./... -count=1` all green (reverified with a clean clone) |
| i18n key-count baseline (EN bundle) | 205 (pinned by `TestI18NBundleLoad`) |
| Main time consumers of the full test suite | `internal/net` ≈47-50 s (matrix + real E2E), `internal/app` ≈24 s (distribution self-containment), `internal/net/gateway` ≈20 s |

## 5. Re-measurement method

```bash
# Clean clone + engine shell (Avalon-Helper repo: helper and game data)
git clone https://github.com/SamuelCheston/Avalon-Helper /tmp/avalon-helper && cd /tmp/avalon-helper
JAVA_HOME=<jdk17> ./gradlew :Helper:jar

# Go trio (Avalon repo; AVALON_HELPER_REPO_ROOT points to the Avalon-Helper checkout,
# real integration tests discover avalon-helper.jar and JDK 17 from it)
git clone https://github.com/CoreMatch/Avalon /tmp/avalon && cd /tmp/avalon
go build ./... && go vet ./... && \
  AVALON_HELPER_REPO_ROOT=/tmp/avalon-helper go test ./... -count=1

# Distribution package + clean-directory run
AVALON_HELPER_REPO=/tmp/avalon-helper ./dist/build-dist.sh
mkdir /tmp/run && tar xzf dist/out/avalon-*.tar.gz -C /tmp/run --strip-components=1
cd /tmp/run && ./start.sh     # after the first-run prompt: addai / start / gameover / exit
```

Comparison criteria: all three matrix groups pass and replay files are named by the real map; cold start ≤5 s;
exit code 0 and `gameHelperPath` is not lost; RSS / class-count drift >10% needs an explanation.

## docs/DISTRIBUTION.md

Source: https://github.com/CoreMatch/Avalon/blob/main/docs/DISTRIBUTION.md

# DISTRIBUTION — Avalon distribution guide

Distribution form: **Go binary (runtime body) + avalon-helper.jar (Java engine shell) + game data**,
a single directory that runs independently without the repository environment.

## Package contents

```
avalon-<version>-linux-<arch>/
├── avalon                 # Go server binary (runtime body: gateway/rooms/protocol/console)
├── avalon-helper.jar             # Java engine shell (fat jar, automatically launched on demand by the Go side)
├── start.sh               # startup script (cd to the script directory and exec ./avalon)
├── DISTRIBUTION.md        # this document
└── data/
    ├── Config.json        # core configuration (port/log/helper path, see below)
    ├── ConfigServer.json  # room configuration (enableAI/replay switch, etc.)
    └── gameData/          # game data (required by the engine, do not delete)
```

At runtime it also generates under `data/`: `Settings.bin` (language and other state),
`replays/` (replay files), `logs/`.

## Runtime requirements

- Linux x86_64/aarch64 (the binary is a statically linked Go artifact);
- **JDK/JRE 17** `java` in `PATH`, or explicitly specified in `data/Config.json`'s
  `javaPath` (the engine and Kotlin runtime are validated against JDK 17);
- Memory recommended ≥1 GB (helper defaults to `-Xmx512m`, engine resident about 450 MB).

## Startup steps

```sh
tar xzf avalon-<version>-linux-<arch>.tar.gz
cd avalon-<version>-linux-<arch>
./start.sh            # or ./avalon directly
```

The first startup asks whether to initialize the WEB panel (choose either). It then automatically executes the default startup command
(`defStartCommand`, default `start`): load the game core (launch avalon-helper.jar) →
listen on `port` from `data/Config.json` (default 5123).

Seeing `Start listening ...` means ready. Console commands: `help` / `status` /
`addai` (requires `enableAI=true`) / `start` / `stop` / `gameover` / `exit`, etc.

## Key configuration (data/Config.json)

| Key | Description |
| --- | --- |
| `port` | game listening port (default 5123) |
| `gameHelperPath` | avalon-helper.jar path (relative to the package root, default `./avalon-helper.jar`). **Do not delete this key**, or the game core cannot be loaded |
| `gameHelperArgs` | additional JVM arguments (default `["-Xmx512m"]`) |
| `javaPath` | java executable path (empty = use `java` from `PATH`) |
| `log` | log level (default `WARN`) |

Missing keys are filled with defaults and persisted on first startup.

## Upgrading (without losing configuration)

Configuration and game artifacts live in the `data/` directory; upgrades only replace executables:

1. Stop the server (console `exit`, or SIGTERM—**do not SIGKILL**, the exit path includes config saving);
2. Overwrite the two files `avalon` and `avalon-helper.jar` with the new package;
3. **Keep the entire `data/` directory** (Config.json / ConfigServer.json / Settings.bin /
   replays are all inside);
4. Start again.

Upgrading only the Go binary or only avalon-helper.jar both work (the two are decoupled via the stdin/stdout wire protocol;
versions and fields are defined by `docs/HELPER-PROTOCOL.md`).

> Note: on exit, Go and helper write configuration in sequence, and the Go side writes back last after helper exits,
> ensuring Go-only keys such as `gameHelperPath` are not lost.

## Building the distribution package (developers)

The package is assembled from two repositories: the Go binary from this repository (Avalon), and avalon-helper.jar and
`data/gameData` from an Avalon-Helper checkout (pointed to by the environment variable `AVALON_HELPER_REPO`).
In this workspace the two repositories sit side by side under `rw/`, so from the Avalon repository root you can use `$PWD/../Avalon-Helper`.

```sh
# Avalon repository root: build the engine shell in the sibling checkout first
(cd ../Avalon-Helper && JAVA_HOME=<jdk17> ./gradlew :Helper:jar)

# Avalon repository root
AVALON_HELPER_REPO="$PWD/../Avalon-Helper" ./dist/build-dist.sh   # produces dist/out/avalon-*.tar.gz
```

## Acceptance record

Distribution self-containment is continuously verified by `internal/app/dist_e2e_test.go`
(`TestDistributionSelfContained`): clean-directory assembly → startup →
real client TCP direct-connection pre-registration handshake (160→161) → console `addai`×2 + `start` →
real engine match → `gameover` settlement → replay file written → `exit` graceful shutdown →
`gameHelperPath` still present after exit.

## docs/HELPER-PROTOCOL.md

Source: https://github.com/CoreMatch/Avalon/blob/main/docs/HELPER-PROTOCOL.md

# Avalon Helper Protocol v4

The communication protocol between the Go server and the external game core (helper, a Java process).

- **Authoritative implementation**: `internal/game/external/protocol.go` (Go-side codec and validation). This document corresponds
  one-to-one with it; if they disagree, `protocol.go` prevails.
- **Helper-side reference implementation**: Avalon-Helper repository (SamuelCheston/Avalon-Helper) `Helper/` module (`HelperMain.kt` protocol main loop +
  `GoBridge.kt` engine bridging, all v2 and v2-ext operations). Build and deployment see
  `README.md` "Install and attach the external game core".
- **Protocol version**: `ProtocolVersion = 4`. A version mismatch at handshake fails immediately, with no best-effort compatibility.
  Increment this value when upgrading the protocol.

---

## Transport and wire format

- Channel: the helper child process's **stdin / stdout**. The Go side launches it via `java [args] <gameHelperPath>`.
- Encoding: **one JSON per line, LF-terminated, UTF-8**.
- Game packet payload: **standard Base64** (RFC 4648, with padding), identical to `java.util.Base64.getEncoder()`.
- JSON string escaping: Go-side serialization disables HTML escaping (map names may contain `< > &`); the helper side should also avoid
  extra HTML escaping when parsing/generating.

### Generation number (gen)

- Each time the Go side launches a helper process, the generation number increments from 1.
- The helper learns its generation number at handshake (`hello`) and **includes it in every subsequent message**.
- The Go side discards any message whose generation number differs from the current generation—used to discard late
  packets from the previous helper generation in the pipe, preventing leakage into a new match.

---

## Message envelope

### Go -> helper (request)

```json
{"v":4,"id":1,"gen":1,"op":"room.start","room":"r1","map":"...","mapPlayer":"...","maxPlayer":10}
```

| Field | Description |
| --- | --- |
| `v` | protocol version, always 4 |
| `id` | request sequence number, monotonically increasing on the Go side, aligned with the response `id` (must be positive) |
| `gen` | generation number (must be non-zero) |
| `op` | operation name, see the table below |
| `room` | room ID (required for `room.*`/`conn.*`) |
| `conn` | connection ID, unique within the room (required for `conn.*`) |
| `map` / `mapPlayer` / `maxPlayer` | `room.start` startup parameters |
| `mapType` / `mapFile` | `room.start` optional (added in v3): `mapType` is `CustomMap`/`SavedGames`, absent means the default map; `mapFile` is the file name of a non-default map (including suffix, e.g. `MyMap.tmx`). The Go side guarantees the file is on disk before starting (zip maps are unpacked first), and the helper hands it to the engine as `/SD/rusted_warfare_maps/<mapFile>` |
| `mapSha256` / `mapSize` | `room.start` required (added in v4, non-default maps only): map content manifest. The engine sends the file to clients with the START_GAME stream (official built-in channel); the helper rechecks the on-disk bytes against the manifest before handing it to the engine: missing responds `map file missing: <file>`, size/hash mismatch responds `map content mismatch: <file> (...)`. Same name with different content is not treated as present. The Go side validates that non-default maps carry a manifest before sending (`validateRequest`) |
| `ptype` / `data` | `conn.packet`'s game packet type number and Base64 payload |

### helper -> Go (response / unsolicited message)

All messages share the discriminator header `{"v":4,"type":"...","gen":N}` and are dispatched by `type`:

```json
{"v":4,"type":"response","gen":1,"id":1,"ok":true,"running":true,"players":3,"rooms":1}
{"v":4,"type":"packet","gen":1,"room":"r1","conn":"c1","ptype":115,"data":"<base64>"}
{"v":4,"type":"event","gen":1,"event":"player.join","room":"r1","conn":"c1","data":{...}}
{"v":4,"type":"fatal","gen":1,"error":"...","room":"r1"}
```

| type | Description |
| --- | --- |
| `response` | response to a request, with `id` aligned; when `ok` is false, `error` gives the reason |
| `packet` | game packet produced by the engine to forward to a client connection (`room`/`conn`/`ptype` required) |
| `event` | player/room event (`event`/`room` required; player-level events also require `conn`) |
| `fatal` | fatal error in the helper or its child process (`error` required) |

`response` extension fields are valid per operation: `running`/`players` only for `room.status`, `rooms` only for `hello`.

---

## Operations (Go -> helper)

| op | Required fields | Semantics |
| --- | --- | --- |
| `hello` | (no room/conn) | Handshake: validate the version, return status (`rooms`=current room count) |
| `room.create` | room | Create a room. **Idempotent**: if it exists, return OK and keep the original room |
| `room.destroy` | room | Destroy the room |
| `room.start` | room (+map/mapPlayer/maxPlayer; since v3 optionally mapType/mapFile to select a custom map; since v4 non-default maps require mapSha256/mapSize manifest) | Start the game (corresponds to ServerRoom.roomStartGame) |
| `room.stop` | room | End the current match (corresponds to ServerRoom.gr) |
| `room.status` | room | Query running state (`running`) and player count (`players`) |
| `conn.open` | room, conn | Register a new client connection |
| `conn.close` | room, conn | Close a client connection |
| `conn.packet` | room, conn, ptype (+data) | Forward a client game packet to the engine |

Validation rules (intercepted by the Go side before sending, see `validateRequest`):
`hello` must not carry room/conn; `room.*` must carry room; `conn.*` must carry room+conn;
`conn.packet` additionally requires `ptype>0`.

---

## Events (helper -> Go, `type:"event"`)

`event` field values and `data` payload shapes:

| event | Requires conn | data payload |
| --- | --- | --- |
| `player.join` | yes | PlayerProfile |
| `player.leave` | yes | PlayerProfile |
| `player.update` | yes | PlayerProfile |
| `chat` | yes | ChatPayload |
| `command` | yes | CommandPayload |
| `room.started` | no | (no fixed payload) |
| `room.stopped` | no | (no fixed payload) |

### PlayerProfile

```json
{"id":"<unique player identifier>","name":"<name>","team":1,"ready":true,"host":false,"bot":false,"spectator":false}
```

v2-ext extension: the AI profile in the `room.addai` response additionally carries a **`position`** field (0-based integer,
engine slot, pointer semantics—`0` must be sent as-is). Regular `player.*` events do not carry this field.

### ChatPayload / CommandPayload

```json
{"name":"<speaker/initiator>","text":"<content>"}
```

---

## Error conventions

- Protocol-layer errors (invalid JSON / version mismatch / id mismatch / blank line / missing required field): the Go side maps them to
  `external: protocol error`. **Unknown message types are treated as fatal** (silently ignoring them would let the two sides' versions drift silently).
- Helper process exit (pipe EOF or non-zero exit code): `external: helper process is not running`.
- Operation failure: respond `ok:false` + `error` reason, passed through verbatim to upper-layer logs.

---

## Implementer notes

1. `room.create` must be idempotent (the Go side tracks rooms by generation, but under timing such as helper crash restarts it may still receive
   duplicate creation; rejecting it would fail the entire startup chain).
2. Every message must carry the correct `gen`; record the generation number given by Go at handshake.
3. Player-level events (`player.*`/`chat`/`command`) must carry `conn`, otherwise the Go side cannot locate the connection.
4. Game packet payloads are always Base64; `ptype` uses the Rusted Warfare protocol number (consistent with `internal/io/packettype`).
5. Do not HTML-escape in JSON.

---

## Extended operations (protocol v2-ext)

> Design motivation (why upstream in-process engine calls became wire operations, DECISIONS D-9):
> `knowledge/0002-game-engine-as-external-dependency.md`.
> Authoritative implementation: `internal/game/external/protocol.go` (operation constants and validation),
> `internal/game/external/ext.go` (Backend methods).

### Version and backward compatibility

- **The extension version is recorded as v2-ext**: it is not a new wire protocol version—under v4 the envelope,
  generation number and transport format are identical to v2; it only **adds** five operation names, two request fields (`position`,
  `settings`) and two response fields (`result`, `ai`). Existing v2 operations are unaffected.
  (The first four items are D-9 extensions; `room.settings` and the `ai` response field were added during Cascade integration,
  DECISIONS D-15/D-20.)
- **A helper that implements only v2** (without declaring v2-ext support), on receiving these five operations, should respond:

  ```json
  {"v":4,"type":"response","gen":1,"id":1,"ok":false,"error":"unsupported"}
  ```

  The Go side normalizes `error:"unsupported"` to `game.ErrUnsupported` and **degrades to a no-op, logging only**:
  no panic, no connection drop, no impact on v2 functionality.
- When no helper is configured, the Go side never initiates these operations (it follows the existing degradation path: `ErrNotPortable` /
  no-op + log), with behavior identical to before the extension.

### Extended operations overview (Go -> helper)

| op | Required fields | Semantics |
| --- | --- | --- |
| `room.addai` | room | Ask the engine to create an AI (corresponds to `gameScriptMultiPlayer.addAi`). The created AI profile is pushed back to the Go side in the response's `ai` field (see below) |
| `room.sync` | room | Full engine sync (corresponds to `gameLinkFunction.allPlayerSync`) |
| `room.removeplayer` | room, position | Remove a player inside the engine by position (AI removal, corresponds to `playerPrivateData.removePlayer`) |
| `game.result` | room | Query settlement data (corresponds to `gameHessData.getGameOverData`) |
| `room.settings` | room, settings | Write room settings into the engine's `gameLinkServerData` (room facade of the Cascade backend contract, DECISIONS D-20) |

Validation rules (intercepted by the Go side before sending): all five operations must carry `room`; `room.removeplayer` also requires
`position` (**0-based**, 0 is valid; upstream positions are 0..maxPlayer-1); `room.settings`'s
`settings` payload must contain at least one field (when all are empty, the Go side sends no request).

### Request field extensions

| Field | Description |
| --- | --- |
| `position` | only `room.removeplayer`: the player's position inside the engine (0-based integer). Encoded with pointer semantics—`0` must be sent as-is and must not be swallowed as absent |

```json
{"v":4,"id":4,"gen":1,"op":"room.removeplayer","room":"r1","position":3}
```

| Field | Description |
| --- | --- |
| `settings` | only `room.settings`: object payload, all fields optional, only the provided items are written |

`settings` payload fields and their mapping to the engine's `gameLinkServerData` (the helper-side mapping copies the upstream
`ClientCommands` credits/nukes/fog/sharedcontrol/startingunits/income commands):

| Field | Type | Engine field | Mapping |
| --- | --- | --- | --- |
| `credits` | int | `credits` | the amount tier is converted to the engine tier per the upstream mapping table (0→1, 1000→2, 2000→3, 5000→4, 10000→5, 50000→6, 100000→7, 200000→8, 4000→0, others→0) |
| `fog` | int | `fog` | 0=off 1=basic 2=full, written as-is |
| `income` | float | `income` | written as-is |
| `disableNuke` | bool | `nukes` | negated semantics: `nukes = !disableNuke` |
| `sharedControl` | bool | `sharedcontrol` | written as-is |
| `startingUnits` | int | `startingunits` | written as-is |
| `maxUnits` | int | `maxUnit` | written as-is |

```json
{"v":4,"id":5,"gen":1,"op":"room.settings","room":"r1","settings":{"credits":5000,"fog":1,"disableNuke":true}}
```

### Response field extension: `ai`

Only valid for `room.addai`. Design motivation for the registration path (why this field is the sole route for AI room entry,
DECISIONS D-9): `knowledge/0001-ai-behavior-runs-in-the-jvm-engine.md`.

```json
{"v":4,"type":"response","gen":1,"id":3,"ok":true,"ai":{
  "id":"AI-zIp74I0J","name":"AI-Hard","team":0,"ready":true,
  "host":false,"bot":true,"spectator":false,"position":0}}
```

- The payload shape is PlayerProfile + `position` (0-based slot, pointer semantics).
- **The engine did not create an AI** (no free slot, corresponding to upstream's silent return): respond `ok:true` and
  **without** the `ai` field, and the Go side does not register it.
- It does not go through the `player.join` event: the engine only fires `PlayerJoinEvent` for real connections (upstream
  `PlayerConnectX`), and AI has no corresponding event to hook.

### Response field extension: `result`

Only valid for `game.result`. **Fields correspond one-to-one with the upstream `getGameOverData()` return value `GameOverData`**:

```json
{"v":4,"type":"response","gen":1,"id":5,"ok":true,"result":{
  "gameTime":600,
  "allPlayerList":["alice","bob"],
  "winPlayerList":["alice"],
  "mapName":"Crossing Large (10p)",
  "playerData":{
    "alice":{"unitsKilled":12,"buildingsKilled":3,"experimentalsKilled":1,
             "unitsLost":4,"buildingsLost":2,"experimentalsLost":0},
    "bob":{"unitsKilled":4,"buildingsKilled":2,"experimentalsKilled":0,
           "unitsLost":12,"buildingsLost":3,"experimentalsLost":1}
  },
  "replayName":"2026-11-04-1"
}}
```

| Field | Description |
| --- | --- |
| `gameTime` | match duration (seconds), corresponding to `concurrentSecond - startTime` |
| `allPlayerList` | all player names |
| `winPlayerList` | winning player names |
| `mapName` | map name |
| `playerData` | player name -> stats key-value table, **fixed six items**: `unitsKilled` / `buildingsKilled` / `experimentalsKilled` / `unitsLost` / `buildingsLost` / `experimentalsLost` |
| `replayName` | replay file name |

**When the winner is not yet decided** (upstream `getGameOverData()` returns `null`): respond `ok:true` and **without**
the `result` field. The Go side treats it as "no settlement data" and skips the announcement (consistent with upstream `?: return`).

### Go-side consumers

| Operation | Consumer |
| --- | --- |
| `room.addai` | console/client `addai` command → `PlayerManage.AddAI` → `ServerRoom.AddAI` |
| `room.sync` | `CallManage.SyncAllPlayer` (full sync at the end of commands such as `addmoney`) |
| `room.removeplayer` | `ServerRoom.RemovePlayer` (AI removal: clear the room list after engine-side success) |
| `game.result` | `CallManage` check-thread settlement announcement (`survive.player`); data is cached on the room and emitted with `ServerGameOverEvent` |
| `room.settings` | Cascade backend contract room facade `PUT /v1/rooms/{code}/settings` → `ServerRoom.ApplySettings` (`net/gateway`) |

## docs/OPERATIONS.md

Source: https://github.com/CoreMatch/Avalon/blob/main/docs/OPERATIONS.md

# OPERATIONS — Avalon operations manual

For deployment and maintenance staff. It documents the current state only, not design history; for plugin development see
[plugins/README.md](plugins/README.md), for distribution form see [DISTRIBUTION.md](DISTRIBUTION.md),
for the helper wire protocol see [HELPER-PROTOCOL.md](HELPER-PROTOCOL.md).

---

## 1. Configuration surface

All configuration is under `data/`, **read at startup; any change requires a restart** (no hot reload).
Loading and defaults are authoritative in `internal/data/bean/configs.go::NewCoreConfig` /
`NewServerConfig` / `NewRelayConfig`.

### 1.1 Config.json (core)

| Key | Default | Purpose | Notes |
|---|---|---|---|
| `port` | 5123 | game port | in Cascade mode changed to CASC prefix + session gating |
| `serverName` | "Avalon" | server name (visible in list/logs) | |
| `subtitle` | "" | subtitle; empty uses the map name | |
| `log` | "WARN" | log level | |
| `defStartCommand` | "start" | default startup command | |
| `autoUpList` | false | automatically report to the official RW list after startup | entered via the `uplist add` command |
| `uplistEnable` | true | master switch for self-reporting; false intercepts uplist/toup/tonp | independent of cascadeEnable |
| `webPort` | 0 | WEB panel port, 0 = disabled | |
| `webToken` | random 10 chars | WEB authentication token | fixed after first generation |
| `webHOST` | "" | WEB origin restriction | |
| `mixProtocolEnable` / `rconMixEnable` / `webMixEnable` | false | mixed-protocol listening | |
| `javaPath` | "" | java executable; empty = `java` from PATH | |
| `gameHelperPath` | "" | helper jar path; **empty = do not load the game core** | a missing file does not block startup; falls back to no core with a warning |
| `gameHelperArgs` | [] | additional java arguments, e.g. `["-Xmx512m"]` | |
| `cascadeEnable` | false | Cascade gateway mode (gating + /v1 control plane) | |
| `cascadeBackendId` | "avalon-backend" | backend ID (JWT aud, health response) | |
| `cascadeRoomCode` | "" | room code exposed to Cascade; empty falls back to `serverID` | |
| `cascadeLobby` | false | zero-mod lobby mode, see §2 | the boot startup command only creates a room, does not start a game |
| `clientStart` | "" | client start permission (`/start` shares this gate with the auto-start countdown), see §2.1 | tri-state: ""=follow `cascadeLobby` (legacy) / "allow" / "deny" |
| `cascadeTrustMode` | "open" | peer trust tier: open / ip / pinned | open = unprotected; never expose the game port publicly |
| `trustedCascadeIPs` | [] | source allowlist for ip/pinned tiers (IP/CIDR) | required for the ip tier |
| `cascadePinnedFingerprints` | [] | client certificate fingerprints for the pinned tier (SHA-256 DER) | list semantics support overlapping rotation |
| `cascadeTlsCert` / `cascadeTlsKey` | "" | server certificate/private key (PEM), shared by the game port and control plane | empty = plaintext |
| `cascadeControlAddr` | ":5125" | /v1 control-plane listening address | |
| `cascadePendingTimeoutSec` | 0 | session pending binding timeout in seconds, 0 = 5 | |

### 1.2 ConfigServer.json (room)

| Key | Default | Purpose |
|---|---|---|
| `serverID` | random 5 chars | server ID (room code) |
| `passwd` | "" | room password |
| `maxPlayer` | 10 | maximum players |
| `oneAdmin` | true | only one admin (automatic) |
| `enterAd` / `startAd` | "" | join/start broadcast copy |
| `startMinPlayerSize` | -1 | minimum players for manual start, -1 disables |
| `autoStartMinPlayerSize` | 4 | player count for the auto-start countdown, -1 disables |
| `maxGameIngTime` | 7200 | maximum match seconds, -1 disables (timeout reminder, force end 60s after that) |
| `maxOnlyAIGameIngTime` | 3600 | maximum seconds for all-AI matches |
| `enableAI` | false | allow AI players |
| `maxMessageLen` | 40 | maximum message length |
| `maxUnit` | 200 | maximum unit count |
| `isAfk` | true | AFK detection |
| `muteAll` | false | mute everyone |
| `turnStoneIntoGold` | false | turn stone into gold |
| `saveRePlayFile` | true | save replays to `data/replays/` |

Automatic correction: when `maxPlayer < startMinPlayerSize`, `startMinPlayerSize` is reset to 0
with a warning (`internal/data/bean/configs.go::checkValue`), and startup is **not** blocked.

### 1.3 Other files

- `RelayConfig.json`: `mainID` (default "R"), `upList` (default true).
- `Plugins.json`: plugin configuration, see §4; **an invalid configuration fails startup directly**.
- `Settings.bin`: state file (language `serverCountry`, first-run marker `initStart`,
  two UUIDs). Not an operations-edited item; the `setlanguage` command writes it.

### 1.4 Items that prevent startup when misconfigured

| Item | Failure behavior |
|---|---|
| `Plugins.json` invalid (bad JSON / version≠1 / duplicate names / invalid URL / missing secret / secret shorter than 16 bytes / odd-length hex / `vetoEvents` contains room.create or an unknown event) | explicit startup failure, with the error naming the entry and field (`internal/plugin/config.go::validate`) |
| `cascadeTrustMode: "ip"` with an empty `trustedCascadeIPs` | startup error (neither silently locks down nor silently allows) |
| `cascadeTrustMode: "pinned"` missing the server certificate or fingerprints | startup error |
| Materials required by `cascadeEnable` missing | startup failure (explicit configuration does not degrade, `internal/app/bootstrap.go::loadCascadeGateway`) |
| `clientStart` value not "" / "allow" / "deny" | explicit startup failure (`internal/data/bean/configs.go::ValidateCoreConfig`, no silent correction) |

Items that do **not** block startup: missing `gameHelperPath` file (falls back to no core + warning),
`ConfigServer` numeric contradictions (automatic correction + warning).

---

## 2. Lobby and routing (Cascade topology)

### 2.1 Form

Each subserver = one Avalon single-room backend (`cascadeEnable: true`) + its own helper,
behind the Cascade proxy. One backend is additionally designated the **zero-mod lobby**:

```json
{
  "cascadeEnable": true,
  "cascadeLobby": true,
  "cascadeBackendId": "lobby",
  "cascadeControlAddr": ":5125"
}
```

Semantics of `cascadeLobby: true` (`internal/data/bean/configs.go::CoreConfig`):
start the engine, open the game port, and the boot startup command **only creates a room, does not start a game** (room.create without
room.start, the lobby branch of `internal/game/seam.go::GameSession.StartGameAtBoot`),
allowing players to connect and stay.
The lobby's `data/mods` is empty: any client (whether or not mods are installed) can safely enter and stay
(reason—the registration checksum covers only base units, and the mod gate is the client-side customUnits
check: `knowledge/0009-zero-mod-lobby-and-mod-assembly.md` §1).
Configure it as `default_backend_id` on the Cascade side.

**Start permission is decoupled from lobby mode** (2026-11-11, DECISIONS D-26,
`knowledge/0012-lobby-boot-and-client-start-decoupling.md`):
`cascadeLobby` only decides "whether the boot start creates a room in lobby style"; **whether the client can `/start`
is controlled by the separate key `clientStart`** (`/start` and the auto-start countdown share the same command gate,
`internal/command/clientcommands.go::RegisterClientCommands`):

| `cascadeLobby` | `clientStart` | Boot | Client `/start` |
|---|---|---|---|
| true | "" (default) | room only | denied, message `err.lobbyNoStart` (**use this for the destination lobby**) |
| true | "allow" | room only | allowed (**use this for subservers/mod rooms**) |
| false | "" (default) | real start | allowed (legacy standalone form) |
| any | "deny" | depends on `cascadeLobby` | denied, message `err.startDisabled` |

Absent (no `clientStart` key) fully retains legacy semantics, so existing deployments keep their upgrade behavior.

**Mod rooms and any service requiring "create first, enter later" must boot as a lobby**
(`cascadeLobby: true`): with a real start, a 0-player room is immediately ended by the per-second room check thread
(`internal/game/manage/callmanage.go::StartCheckThread`, no AI and
0 players → immediate `Gr()`), and players cannot join after it ends—"start temporarily and wait" always hits this. So the deployment
form is always lobby boot (create a room, do not start); the subserver then adds `clientStart: "allow"` to leave the start right
to the entering player (before decoupling, subservers were forced to inherit the lobby's "deny `/start`", now fixed).

### 2.2 Player from lobby to subserver

1. The client connects to **Cascade's public game port** and is routed to the lobby backend (default backend);
2. The player sends `/goto <room code>` in the lobby chat—this is a **Cascade proxy** command,
   not an Avalon command;
3. Cascade resolves the room code to its backend and returns `PACKET_RECONNECT_TO` to the client,
   targeting `PublicGameHost:<that backend's jump_port>` (Cascade
   `internal/proxy/session.go`'s goto handling);
4. The client reconnects to the jump port; Cascade's jump-port listener passes this connection **straight through**
   to the corresponding backend, without checking the pre-registered room code (`internal/proxy/server.go`'s jump
   listener).

### 2.3 jump port constraint: why subservers are not exposed externally

- The jump target is always **Cascade proxy's own** `PublicGameHost + jump_port`—
  the backend's real address never appears in any packet. Backends that need to be jumped into declare
  `jump_port` (>0) in the Cascade configuration, and the proxy **opens an additional public listening port** for that backend;
  the subserver's game port only needs to be reachable from Cascade, without public exposure.
- `PublicGameHost` must be publicly resolvable and reachable; empty = lobby jump disabled
  (`/goto` returns `msg.jump_disabled`).
- One jump_port per backend; a port conflict makes the proxy fail at startup.
- Avalon also has an upstream legacy jump primitive
  `internal/game/player/player.go::PlayerJumpsToAnotherServer` (sends a jump packet after domain validation),
  belonging to the relay-era path; Cascade lobby distribution does not use it.

### 2.4 Startup window: health needs two consecutive successes, a room needs only one

Cascade's health determination requires **two consecutive successful probes** ([xref] Cascade
`internal/backend/directory.go::recordHealthResult`; symmetrically, three consecutive failures
mark it unhealthy), while a room snapshot becomes **visible externally on the first success**. The two timelines are not synchronized: after a subserver
starts there is a window where "the room is visible but the backend is not yet healthy". If the gate lets clients in as soon as the room snapshot appears,
they hit the window and are kicked back with "No available backend". **The gate must wait for backend health, not for the room to appear.** (Measured by the regression script.)

---

## 3. Map distribution (protocol v4)

Custom maps are streamed to clients by the **engine's built-in channel** with the start packet, with no extra port; the content manifest
(hash) ensures that the same name with different content is not treated as present. Authoritative record:
`knowledge/0011-map-distribution.md`.

### 3.1 Registration: how the manifest is produced

1. Put the map file (`.tmx` or a zip package) into `data/maps/`;
2. Re-register: the console `map` command (`internal/command/servercommands.go` calls
   `internal/game/manage/mapmanage.go::ReadMapAndSave`) or restart;
3. During registration compute **SHA-256 + size** for each map and store it in `MapData`; for a zip package the hash covers
   the entry that will be materialized and streamed (the bytes the engine actually streams). Manifest view:
   `internal/game/manage/mapmanifest.go::BuildMapManifest`.

Entries whose manifest is missing (hash could not be computed at registration) carry no hash—startup validation
**explicitly fails** as a content mismatch, without silently allowing.

### 3.2 Validation: two rechecks

| Timing | Location | Failure |
|---|---|---|
| Before start (Go) | `internal/game/seam.go::GameSession.StartGame` calls `internal/game/gamemaps.go::MapData.VerifyOnDisk` after materialization | missing file → `ErrMapSourceUnavailable`; size/hash mismatch or no manifest → `ErrMapContentMismatch`; the room stays unstarted |
| Before streaming (helper) | protocol v4's `room.start` forcibly carries `mapSha256`/`mapSize` for non-default maps (`internal/game/external/protocol.go::ProtocolVersion` validation), and the helper side `GoBridge.roomStart` rechecks the on-disk bytes | typed errors: `map file missing: X` / `map content mismatch: X (...)`, refusing to start |

The version gate is the same as v3: a handshake version mismatch fails directly, without silent degradation.

### 3.3 After start: classifying transfer failures

| Phenomenon | Determination | Signal |
|---|---|---|
| Transfer interrupted | write failure in `internal/net/gameserver/registry.go::routeStartGame` | log `map delivery: transfer interrupted ...` |
| Client refused/load failed | delivered but no accept/in-game packet before disconnect (heuristic; the official protocol has no explicit rejection packet) | log `map delivery: client refused or failed to load map ...` (`internal/net/gameserver/gameserver.go::mapDeliveryOutcome`) |

Limitation: a zip map only streams the materialized tmx; non-built-in tileset textures still need to be pre-installed on the client
(consistent with official host behavior).

---

## 4. Plugin tiers (operations view)

For the development view see [plugins/](plugins/README.md); the mechanism authority is
`knowledge/0010-plugin-v2-implementation-status.md`.

### 4.1 How to enable

1. The plugin side gives you an HTTP service (its own process) and a hex secret;
2. Write `data/Plugins.json` (you can copy this):

```json
{
  "version": 1,
  "admissionTimeoutMs": 2500,
  "deliveryTimeoutMs": 10000,
  "outboxCapacity": 128,
  "maxEventAgeHours": 24,
  "gameplayVetoTimeoutMs": 250,
  "entries": [
    {
      "name": "stats",
      "baseUrl": "http://127.0.0.1:9800",
      "secrets": ["<hex secret>"],
      "enabled": true,
      "vetoEvents": []
    }
  ]
}
```

3. Restart Avalon. Seeing `[Plugin] <name> ready: ...` in the log means the handshake succeeded;
   the console `plugin list` shows status and counters.

Not configured (no file or empty entries) = all paths are immediately allowed with zero network I/O, fully identical to
not enabled (zero regression).

### 4.2 Which events can block actions once enabled

| Event | What it can block | Gate |
|---|---|---|
| `room.create` | room creation (startup singleton room = startup failure; Cascade 403; relay error channel) | subscribing joins |
| `game.start` | **game start** (cancels this start) | requires `vetoEvents` authorization + manifest declaration |
| `player.join` | player entry (immediately kicked after entry, with the reason) | same as above |
| `connection.new` | raw connection (disconnected on the first packet; the reason goes only to the log) | same as above |
| `unit.operation` / `factory.build` | a single in-match command (250ms tight timeout) | same as above |

Authorization is a double gate (config authorization + manifest declaration), denied by default; `vetoEvents` may only contain
these five event names, and an invalid value fails startup. All veto **timeouts/failures are allowed** (fail-open),
so a dead plugin does not stall the server.

### 4.3 How to quickly disable when something goes wrong

There is no hot reload—disabling a plugin requires a restart, but the path is simple and predictable:

1. Change `"enabled"` to `false` for that entry (keeping the configuration), or delete the whole entry; in an emergency
   directly empty the `entries` array;
2. Restart Avalon.

Restoring the original state = zero regression: with no enabled plugins, admission is immediately allowed and no network calls are made.
During troubleshooting, first look at `failOpen` (plugin failure allow count) and
`dropped` (dropped event count) in `plugin list`; semantics in [plugins/FAILURE-MODES.md](plugins/FAILURE-MODES.md).

---

## 5. Failure reference

Only what has actually been seen.

| Phenomenon | Look here first | Common cause |
|---|---|---|
| The game port never becomes ready, logs loop `helper speaks protocol N, Go side is M` | protocol versions of the helper jar and Avalon | the two sides are out of sync (jar newer/older than the Go side). Align versions: the wire protocol version is defined by `ProtocolVersion` in `docs/HELPER-PROTOCOL.md`, and helper and Avalon must be the same version (measured: a v4 jar with v3 Go makes the helper restart endlessly and the port never becomes ready) |
| The server is up but `/start` returns "This command needs the game engine..." | search startup logs for `[GameCore]` warnings | `gameHelperPath`/`javaPath` not configured or files missing, falling back to no core (does not block startup). Complete the configuration and restart |
| Startup fails directly with an error starting with `plugin:` | the entry/field named in the error | `Plugins.json` invalid (see §1.4). Fix per field; there is no silent degradation |
| Startup fails directly with trust/certificate-related messages | `cascadeTrustMode` and companion items | ip tier with an empty allowlist; pinned tier missing certificate or fingerprints (see §1.4) |
| `failOpen` keeps rising in `plugin list` | the corresponding plugin process and network | plugin unreachable/too slow/malformed response. Admission has already been allowed automatically and the main flow is unaffected; the counter stops rising after the plugin is fixed |
| ERROR at startup `...der.kim... no such host` | no action needed | the upstream country-detection domain is dead and automatically falls back to EN language; non-fatal (appears on every startup) |
| Start fails, log has `map content mismatch` / `ErrMapContentMismatch` | the map file in `data/maps/` | the on-disk file differs from registration (it was modified). Re-register (rescan with the `map` command) or restore the file |
| Start fails, `map file missing` / `ErrMapSourceUnavailable` | map materialization directory | the file was deleted or not written after registration. Re-register |
| Players drop and room state resets after helper restart | log `helper generation N exited` | helper generation change: connections carried by the old generation become invalid, and the room is rebuilt in the new generation (create only, no start). Clients need to reconnect; if frequent, investigate the helper crash cause (memory/engine exception) |
| First startup hangs on a prompt (unattended scenario) | already fixed, no action needed | the first-run WEB panel question now skips directly for non-terminal input (no initialization by default), and terminal input has a bounded wait that times out to the default (`internal/app/initialization.go::firstRunPrompt`) |
| The subserver room is visible but the client is kicked back with "No available backend" | the gate's wait condition and Cascade health state | the gate only waited for the room snapshot; health requires two consecutive successful probes, and there is a window after startup (see §2.4). Measured by the regression script |
| On restart the port is occupied and the new process cannot start | use `ps` to find leftover avalon / java processes | SIGTERM is a graceful exit: the same chain as console `exit`, taking a dozen-plus seconds to terminate the helper (`internal/app/runtime.go::watchTerm`); starting the next run before the previous exits leaves a process holding the port. Wait for shutdown to complete before starting again; in an emergency the second SIGTERM forces exit. Measured by the regression script |

Log location: `data/logs/`; replays: `data/replays/`; plugin delivery queue (deliver-tier
WAL): `data/plugins/outbox/`.

## docs/plugins/AUTH-AND-NEGOTIATION.md

Source: https://github.com/CoreMatch/Avalon/blob/main/docs/plugins/AUTH-AND-NEGOTIATION.md

# Authentication and version negotiation

## Bidirectional HMAC-SHA256 signing

Every request and every response carries two headers:

| Header | Value |
|---|---|
| `X-Avalon-Timestamp` | unix seconds at send time |
| `X-Avalon-Signature` | `v1=` + `hex(HMAC-SHA256("<timestamp>.<raw body>", secret))` |

Key points:

- The signature covers the **raw body bytes** (not the formatted JSON) plus the timestamp, preventing tampering with either;
- `GET /v1/manifest` has no body and participates in the signature as an **empty string**;
- Timestamp skew tolerance is **±300 seconds**; beyond that it is rejected;
- The `v1=` prefix is the algorithm version number, incremented when the algorithm changes in the future; it is not optional decoration;
- 3xx redirects are not followed—a redirected request no longer carries the original signature semantics and is always treated as a failure.

**Bidirectional** means:

- Avalon → plugin requests are signed by Avalon, and the plugin **must verify the signature** (template implementation:
  `docs/plugins/template/plugin.go::Verify`);
- Plugin → Avalon responses (manifest, decision, ack) are signed by the plugin, and Avalon verifies
  (`internal/plugin/signature.go::verifyResponse`). An unsigned or incorrectly signed response
  = that call is treated as failed (veto tier fail-open; delivery tier counts as a failed retry).

**Key direction**: Avalon signs with the **first** secret in the `secrets` list and verifies with **any**
secret; the plugin uses the one secret it holds for both purposes. Both sides need at least 16 bytes.

```
Signature example (pseudocode):
  ts   = 1762588800
  body = {"allowed":true}
  mac  = HMAC_SHA256(key=secret, msg="1762588800." + body)
  header = "v1=" + hex(mac)
```

## Key configuration and rotation

Keys are configured in Avalon's `/data/Plugins.json` under `secrets` (a list of hex strings):

```json
"secrets": ["<new key hex>", "<old key hex>"]
```

Rotation flow (without disconnecting or restarting):

1. The plugin side first accepts both old and new keys (verification passes with either; the template is written for a single key,
   so during rotation change it to a list and run `hmac.Equal` on each);
2. On the Avalon side, add the new key to the **head of the `secrets` list** (the new key becomes the primary signing key),
   restart Avalon for it to take effect;
3. After observing no anomalies, remove the old key and restart once more.

During the overlap period: Avalon signs with the new key (the plugin tries both), and Avalon also accepts responses signed by the plugin with the old key
(any verification passing is enough). Configuration validation rejects keys with odd length/invalid characters/fewer than
16 bytes (`internal/plugin/config.go::validate`).

## Version negotiation (manifest)

Negotiation timing:

- At Avalon startup, fetch once in parallel for each enabled plugin (each plugin has its own timeout, ceiling =
  `admissionTimeoutMs`);
- After any **connection-level** delivery failure (connection refused/DNS failure, excluding timeouts), the plugin is pushed back to
  not-ready and enters the retry loop: backoff starting at 5s, doubling, capped at 5min
  (`internal/plugin/hub.go::run`).

Negotiation content: the plugin's `events` declarations × the full set of events Avalon supports
(`internal/plugin/eventv2.go::allEventNames`), taking the version intersection per event:

| Situation | Result |
|---|---|
| Event versions intersect | the event is delivered at the negotiated version (currently Avalon only sends version 1) |
| The plugin did not declare the event | not delivered to you |
| Declared but no version intersection | not delivered to you; already backlogged instances of that event are dropped and counted on successful negotiation |
| `veto: true` declaration | recorded as "declared veto capability"; whether it actually participates in veto also depends on operations authorization (denied by default) |

**Behavior of each tier while not ready**:

| Tier | Behavior |
|---|---|
| veto | skip you, counted as fail-open (other ready plugins participate as usual) |
| deliver | events are written to the WAL backlog and delivered after successful negotiation |
| observe | in-memory backlog (drop oldest when full), delivered after successful negotiation |

**Negotiation failure** (no manifest / unsigned / parse failure / `schema`/`protocol`
mismatch / empty id or version) = stay not-ready and retry with backoff; Avalon startup **does not**
fail because a plugin is unreachable—startup is blocked only by **invalid configuration**.

## Plugin self-reported budget and Avalon ceilings

| Configuration | Default | Purpose |
|---|---|---|
| manifest `timeoutMs` | none = use Avalon's ceiling | the plugin's self-reported per-call processing budget; Avalon takes the min |
| `admissionTimeoutMs` | 2500ms | absolute ceiling for room.create / player.join / connection.new / game.start admission and manifest negotiation |
| `gameplayVetoTimeoutMs` | 250ms | veto ceiling for unit.operation / factory.build (blocks the initiator's command stream, so the budget is small) |
| `deliveryTimeoutMs` | 10000ms | ceiling for a single delivery attempt |

## docs/plugins/EVENT-CATALOG.md

Source: https://github.com/CoreMatch/Avalon/blob/main/docs/plugins/EVENT-CATALOG.md

# Event catalog (contract v1.2.0)

13 events with three-tier semantics. All events share envelope fields:

```plugin-events
room.create
game.over
player.join
player.leave
player.banned
player.unbanned
player.ipbanned
game.start
player.chat
unit.operation
factory.build
connection.new
player.kicked
```

| Field | Description |
|---|---|
| `eventId` | `evt_` + 26-character ULID; generated once when emitted, reused on retry/replay, and plugins deduplicate by it |
| `event` | event name |
| `eventVersion` | currently always 1 |
| `occurredAt` | RFC3339 UTC emission time |
| `server` | `{serverId, serverName, coreVersion}` |

Authoritative payload definitions are in the contract (HA-Contract
`docs/api/openapi/avalon-plugin-v1.yaml`); Avalon-side construction code is in
`internal/plugin/event.go::buildRoomCreateEvent` and
`internal/plugin/eventv2.go::buildPlayerJoinEvent`, etc. (the full event set is defined in
`internal/plugin/eventv2.go::allEventNames`).

## Master table

| Event | Tier | Trigger timing | Gate | Timeout budget | Timeout/error default |
|---|---|---|---|---|---|
| `room.create` | veto | before room creation (startup singleton room / Cascade control plane / relay room creation, three paths) | subscribing joins | `admissionTimeoutMs` (default 2500ms) | fail-open allow |
| `game.over` | deliver | after the room match-end event fires | subscription | `deliveryTimeoutMs` (default 10s) per attempt | retry, backoff 1s..60s |
| `player.join` | observe + veto | after a player registers and enters the room | veto requires authorization | veto: `admissionTimeoutMs` | fail-open (player stays) |
| `player.leave` | observe | player disconnect/kick | subscription | `deliveryTimeoutMs` | discard and count |
| `player.banned` | observe | ban action fired (console/client management/Cascade) | subscription | same as above | discard and count |
| `player.unbanned` | observe | unban action fired | subscription | same as above | discard and count |
| `player.ipbanned` | observe | IP ban action fired | subscription | same as above | discard and count |
| `game.start` | observe + veto | veto mode: before start; observe mode: after successful start | veto requires authorization | veto: `admissionTimeoutMs` | fail-open (start proceeds) |
| `player.chat` | observe | after chat passes length/mute-all/filter checks | subscription | `deliveryTimeoutMs` | discard and count |
| `unit.operation` | observe + veto | a client unit command is parsed | veto requires authorization | veto: `gameplayVetoTimeoutMs` (default 250ms) | fail-open (command allowed) |
| `factory.build` | observe + veto | a client factory build command is parsed | veto requires authorization | same as above | same as above |
| `connection.new` | veto only | the first packet of a new connection, before protocol state is established | requires authorization | `admissionTimeoutMs` | fail-open (connection allowed) |
| `player.kicked` | observe (audit) | whenever any kick occurs (single choke point `internal/game/player/player.go::KickPlayer`) | subscription | `deliveryTimeoutMs` | discard and count, does not affect the kick |

**Gate** ("veto requires authorization") = a double gate, both required: the manifest declares
`veto: true` for the event, and operations include you in that event's `vetoEvents` authorization list (denied by default).
Only one of the two met: dual-mode events fall back to observe mode; `connection.new` (no observe mode) is simply
not consulted. Authorization is validated in `internal/plugin/hub.go::vetoConsulted`.

## Payload fields (the part outside the envelope)

| Event | Fields | Description |
|---|---|---|
| `room.create` | `room{kind,code,maxPlayers,isMod}` + `creator{name,address}` | kind: server/cascade/relay; creator: console/cascade/room-creating player |
| `game.over` | `room{kind,code}` + `result` | `result` may be `null` (the match-ended fact is still delivered when the engine has no settlement data) |
| `player.join` | `room` + `player` | see PlayerInfo |
| `player.leave` | `room` + `player` + `banRemainingMs` + `inGame` | the disconnect reason (voluntary/kicked/network loss) is unavailable and not carried; `banRemainingMs>0` = left with a kick/ban window |
| `player.banned` / `player.unbanned` / `player.ipbanned` | `room` + `player` | same shape |
| `game.start` | `room` + `match{mapName,mapPlayer,maxPlayers,startTime,players[]}` | **`startTime=0` for pre-start admission**; in the post-start observe notification it is the actual start time |
| `player.chat` | `room` + `player` + `message` | text after built-in filtering; muted messages do not arrive |
| `unit.operation` | `room` + `player` + `action` + `unitName` + `x` + `y` | action is the command kind name |
| `factory.build` | `room` + `player` + `actionId` | build actions not starting with `_` |
| `connection.new` | `connection{address,ipLong24,transport}` | **connection-layer information only**: at this point there is no player identity or room membership, and the contract sets no placeholder fields |
| `player.kicked` | `room` + `player` + `reason` + `durationSec` | reason is sanitized; `durationSec=0` = kick only, no rejoin lock; AI also goes through here (identifiable via `player.bot`) |

**PlayerInfo** (the `player` section): `name, uuid, team, slot, host, bot,
spectator, admin, address`. In-match data (kills/economy/position/survival) is internal to the engine,
outside the contract, with no placeholder fields.

## What happens after a veto

| Event | Observable consequence of a veto | Where the reason goes |
|---|---|---|
| `room.create` | room creation does not happen | startup singleton room: startup fails with the reason; Cascade: 403 `FORBIDDEN` message; relay: `RELAY_117` error channel returns the reason (three call sites: `internal/app/bootstrap.go::Start`, `internal/net/gateway/rooms.go::createRoom`, `internal/net/netconnectprotocol/realize/gameversionrelay.go::newRelayId`) |
| `player.join` | the player is "immediately kicked after entry" (asynchronous kick, semantically equivalent to synchronous rejection); a vetoed entry **does not send** an observe notification | delivered to the player with the kick reason |
| `game.start` | start is cancelled (the start event is not fired, and the observe tier is not notified either) | the initiating admin receives a system message; auto-start (no initiator) only logs |
| `unit.operation` / `factory.build` | the command packet is dropped before entering the engine | log only (no player-side channel in-match) |
| `connection.new` | the connection is immediately disconnected | log only (at the first-packet moment the peer has not entered the protocol, so there is no presentation channel) |

## Observe-tier delivery mechanism (common to all observe events)

- One worker per plugin, FIFO, sharing the queue with the deliver tier; the observe tier **is not persisted**;
- When the queue is full (`outboxCapacity`, default 128), drop the oldest;
- While a plugin is unreachable, events back up in memory and are delivered after negotiation recovers; backlog exceeding
  `maxEventAgeHours` (default 24h) or with no version intersection after negotiation is dropped and counted;
- Avalon restart = all observe-tier events disappear (not persisted, not replayed);
- Delivery failure (timeout/5xx/bad signature) is immediately dropped and counted, with no retry; a connection-level failure pushes the plugin
  back to not-ready and goes through manifest retry (see [FAILURE-MODES.md](FAILURE-MODES.md)).

