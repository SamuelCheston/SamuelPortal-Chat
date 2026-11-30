---
title: Silo40 README
url: https://github.com/SamuelCheston/Silo40/blob/main/README.md
publishedAt: 2026-11-30
summary: No repository description.
tags: Silo40
lang: en
status: canonical
source: github
topic: readme
repo: SamuelCheston/Silo40
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# Silo40 README

> Source: https://github.com/SamuelCheston/Silo40/blob/main/README.md
> Repository: SamuelCheston/Silo40
> Branch: main
> Description: No repository description.
> Topics: n/a
> Last updated: 2026-11-30
> Fetched at: 2026-11-30T09:56:02.204Z
# Silo40

A single-player strategy game set in the world of *Wool*: bunker survival, ideological evolution, multiple endings.
A Wails v2 desktop application (Go + React/TS + SQLite).

## Architecture (code is authoritative)

**The Go backend is the single source of truth.** Game rules, numeric evolution and ending determination all execute in the Go engine;
the frontend is only UI, calling the backend through Wails bindings and rendering the state snapshots issued by the backend, without holding any
copy of the game rules.

```
main.go / app.go            Wails entry and binding layer (the full API callable from the frontend)
internal/engine/            Rule engine: turn pipeline, event bus, action execution,
                            ending determination, Mechanic script host (goja)
internal/service/           Stateful sessions: save/load, event queue, delayed tasks,
                            content event loading and month-by-month advancement
internal/model/             GORM models (= SQLite schema) and frontend/backend DTOs
internal/repository/        SQLite initialization (GORM AutoMigrate)
internal/api/               Debug HTTP surface (SILO40_DEBUG_HTTP_ADDR)
events/                     Content layer: story events, rule events, mechanic scripts (JS)
frontend/src/               React UI (pure presentation and input, no game logic)
cmd/debug/                  World-generation dump tool
cmd/sim/                    Headless long-run simulator (for balancing)
```

### Content layer: `events/**/*.js` (executed embedded in goja)

Events and mechanics are defined as JS scripts, parsed, validated and executed by Go at startup (`internal/engine/
content_events_script.go`, `mechanics.go`). Scripts **can only read state snapshots and return declarative
results** (effects/mutations/emitted events/delayed scheduling), which Go validates and applies—they cannot directly change Go state,
nor add new effect types.

| Directory | Content |
|---|---|
| `events/histories/` `events/special/` `events/crisis/` | Story events: structured `trigger`/`effects`, optional `script.canTrigger/apply` hooks |
| `events/rules/` | Persistent rule events (such as unrest escalation, panic storms), repeatable with cooldowns |
| `events/mechanics/` | Per-turn core systems (`AGENT_UPDATE`/`RESOURCE_UPDATE`/`IDEOLOGY_UPDATE`/`METRICS_UPDATE`/`VICTORY_CHECK`), generic and profession actions, formulas (`agent_stats`, `score`) |

**Still hard-coded in Go** (scripts cannot change them): the turn pipeline and event order, delayed-task scheduling, world generation
(bunker/floors/residents/queue initialization), faction clustering algorithms, NPC decisions (`internal/engine/npc.go`),
save reading and writing. Per-turn system events and ending determination take the JS main path, with same-semantics fallback copies kept in Go
(used when JS is missing or errors, dispatched by `runEventMechanic`)—**changing the rules on either side requires updating the other side**.

## Running and building

Prerequisites: Go (see `go.mod`), Node 18+, [Wails CLI v2](https://wails.io/docs/gettingstarted/installation);
Linux needs `libgtk-3-dev`, `libwebkit2gtk-4.1-dev` (the SQLite driver uses CGO).

```bash
wails dev          # development mode
wails build        # output: build/bin/silo40 (frontend embedded)
go test ./...      # tests (engine/service/debug API)
```

### Playable build

```bash
./start-playable.sh
```

In a normal start you are **an agent dispatched by Silo 40**, not a resident inside Silo 40. The world has only three simulated entities: a randomly assigned posting (Silo 2–17), Silo 1, and Silo 18; Silo 40 exists only as the dispatching party in the narrative. Actions are unlocked step by step by `events/action_gates.json` according to story node, phase, attributes and relationships, so the opening no longer lays out all buttons; non-disaster endings branch by weighting across the player, posting factions, key characters and Silo 1, with configuration parameters centralized and still awaiting empirical tuning. Silo 18 only runs the original-novel chain and cannot be interfered with. See the [three-minute playtest guide](PLAYTEST.md) and [known gaps](KNOWN_GAPS.md).

The save is `silo40.db` in the working directory, with a version marker (currently `model.CurrentSaveVersion = 17`):

- **v17 current saves**: load normally, restoring the three silos, phases, permanent unlocks, operation, historical influence, ending arbitration, escape preparation and outside-silo sustainment, line information architecture, negotiation state, department belief infiltration progress, black-box/blind-spot state and event-driven factions.
- **v15/v16 old saves**: explicitly rejected with a prompt to start a new game—v16 prestige derivation and v17 faction semantics are hard cuts (ADR-0017), with no fake migration written.
- **v7–v14 old saves**: retain the `v7 → v8 → … → v14 → v15` stepwise debug migration chain, each step passing timestamped backup, a single transaction and read-back validation; but the chain's tail v15 is rejected by the v17 gate, so they cannot actually be continued. For v7, the Mayor's personal legitimacy inherits the old `Silo.Legitimacy`, and W uses the conservative initial value 50; later added state starts from the zero value defined by each version's contract or is deterministically recomputed from existing facts, never backfilled with guessed progress.
- **v6 old saves**: missing action gating and multi-entity ending state; explicitly rejected with a prompt to start a new game; no fake migration.
- **v5 old identity-model saves**: explicitly rejected with "the old save is based on the old identity model and cannot continue, please start a new game"; no fake migration is provided, and they are not silently loaded.
- **Unmarked or v1–v4 old saves**: the startup chain still upgrades them to v5 via timestamped backup, a single transaction, read-back validation and rollback on failure, then explicitly rejects them due to the identity semantic break described above; keep a backup and start a new game.
- **Versions higher than required**: explicitly error and refuse to load, never silently rewritten.

## Tuning content: what needs no rebuild and what does

At startup the binary prefers the `events/` directory **next to the executable** (only when it does not exist is the embedded
copy released, via `ensureEventsExtracted`). So editing `build/bin/events/**` directly and restarting takes effect
without recompiling:

- No rebuild: event values/copy, trigger conditions, cooldowns, new story/rule event files, action costs and
  durations (definitions under `events/mechanics/` override the Go-side default tables), formula values such as `agent_stats`/`score`,
  ending determination conditions (within existing ending types).
- Rebuild required: the Go engine and pipeline (new event types/new mutation types/world generation/NPC/faction clustering),
  save structure, frontend UI, new ending types (the frontend `VictoryType` union must be updated in sync).
  `events/action_gates.json` is also synced from the embedded copy into the existing events directory, so modifying the source file requires a rebuild;
  a missing file in the package explicitly errors and fails closed, never falling back to all actions open.

## Deterministic reproduction and simulation

All randomness comes from a single injectable random source (`internal/engine/rng.go`); the script side
`randomFloat()/randomInt()` uses the same source.

- `SILO40_SEED=<n>`: a new game deterministically derives each run's seed from the master seed (the log prints it).
- `CreateGameRequest.seed`: explicitly specify a single-run seed (used by the debug API / simulator).
- The seed is persisted with the save (`Silo.RNGSeed`), and loading continues the same random stream.
- The same seed + the same operation sequence (without restarting) reproduces the same run.

Headless simulation (for balancing):

```bash
SILO40_DEBUG_HTTP_ADDR=127.0.0.1:18080 ./build/bin/silo40 &   # requires a GUI environment
go run ./cmd/sim -addr http://127.0.0.1:18080 -games 50 -seed 7 -months 1200
```

Outputs each run's ending plus the ending distribution/average duration/average remaining population. With `-seed` fixed, the whole batch is reproducible.

## LLM-assisted NPC decisions (optional, off by default)

Enable with `SILO40_LLM_MODE=shadow|on` (see also `SILO40_LLM_PARTICIPATION` with four levels
off/events/key/full, and `SILO40_LLM_BASE_URL`/`SILO40_LLM_API_KEY`/`SILO40_LLM_MODEL`).
shadow only records without taking effect (trajectory unchanged bit for bit); on intervenes according to participation, with all decisions and switches recorded in
`llm_decision_logs`, replay on load restoring from the logs, and missing/conflicting logs failing explicitly. With no variables set by default, behavior is bit-for-bit identical to history. Configuration, endpoints (`/debug/game/llm/*`) and determinism invariants are in
[references/llm-npc.md](references/llm-npc.md).

`SILO40_LLM_WARMUP` is on by default; `SILO40_LLM_PREFETCH` is off by default, to avoid background evaluation still incurring real model-call costs when everything misses. Only when threshold months can provide a slow evaluation window of roughly 30 seconds or more is it advisable to explicitly enable prefetch, or to wait until batch requests are implemented.

## Documentation

- [Architecture details](references/architecture.md)
- [Values and balance](references/balance.md)
- [Debug HTTP API](references/debug_api_guide.md)
- [Event system](knowledge/04-event-system.md)
- [Writing events and content](events/README.md)
- [Implemented features](docs/features.md)
- [Mechanics research index](docs/research/00-index.md)
- [LLM NPC decisions](references/llm-npc.md)
- [Public repository content boundaries and scanning](references/public-content-policy.md)
