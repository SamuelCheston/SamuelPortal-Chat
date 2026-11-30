---
title: Silo40 API and contract documentation
url: https://github.com/SamuelCheston/Silo40/blob/main/knowledge/01-project-overview.md
publishedAt: 2026-11-30
summary: No repository description.
tags: Silo40
lang: en
status: canonical
source: github
topic: api
repo: SamuelCheston/Silo40
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# Silo40 API and contract documentation

> Source: https://github.com/SamuelCheston/Silo40/blob/main/knowledge/01-project-overview.md
> Repository: SamuelCheston/Silo40
> Branch: main
> Description: No repository description.
> Topics: n/a
> Last updated: 2026-11-30
> Fetched at: 2026-11-30T09:56:02.204Z
## knowledge/01-project-overview.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/knowledge/01-project-overview.md

# Project overview and current playable scope

## 1. Project positioning

Silo40 is a single-player strategy prototype based on the *Wool* worldview, with a tech stack of Wails v2, Go, React/TypeScript, SQLite and goja. The player is not a bunker mayor, nor managing Silo 40; the player is **an agent dispatched by Silo 40 to the outer silo**: influencing the posting's history through intelligence, relationships, covert operations and limited cross-silo channels.

The normal desktop build is a complete, runnable three-silo simulation, not an early single-silo World skeleton. All rules execute in the Go backend and the JS content layer it hosts; the frontend only submits intents and renders snapshots.

## 2. The real world of a normal start

| Internal ID | Entity | Player relationship and capabilities |
| ---: | --- | --- |
| 1 | A posting determined by seed from Silo 2–17 | Where the player actually is; normal actions, profession actions and posting operations all act on it |
| 2 | A fully simulated Silo 1 | Has independent AI, monthly settlement and the Archives department; only intelligence and deception channels are open |
| 3 | Silo 18 with a canonical chain | Observable only; N1–N9 take mandatory effect by absolute time, and the player cannot intervene |

The posting number is derived from an independent random stream `seed ^ 0x40a17` and does not consume the gameplay RNG. `World.PlayerSiloID`, `Agent.SiloID` and `Agent.StationSiloID` all point to the posting.

**Silo 40 creates no Silo entity**: no population, departments, factions, floors or ticks; it is only the dispatching party in the narrative. Normal API requests should set both `include_silo1=true` and a non-empty `neighbor` to get the three silos above; tests retain compatible scenarios with fewer entities.

## 3. How a run is played right now

1. Enter a name, choose a department and traits; first-time playtesters may choose IT to get finer external intelligence tiers.
2. At the start there are only the profession's 2 fragments and Gather Info. After successful execution, the completion node pushes the stage from `arrival` to `first_signal`.
3. Use actions that appear gradually, such as Share Info and Build Connection; after a successful Share Info, enter `archive_awakened`.
4. Use profession actions, posting operations and Silo 1-limited channels according to relationships, prestige, propaganda and stage conditions.
5. Manage AP, suspicion, Exposure on both channels and the counter-intelligence stage, and observe world events and faction changes, until a hard failure or a history-branching ending.

Action gating is not pure UI hiding: unlocked actions that do not meet conditions are issued as gray items with reasons; both server-side execution entry points reject invalid requests again. Advancing months alone does not substitute for successful actions to advance these two story stages.

## 4. Main implemented systems

- **Three-silo monthly world**: unified orchestration of fixed silo order, local settlement, cross-silo signals, Silo 1 state, canonical nodes and player operations.
- **Information and relationships**: fragment collection/sharing, true/false information, connections, prestige, propaganda, suspicion and profession actions.
- **Population and factions**: cohort ideologies, key Residents, distance clustering, persistent faction ID/Stance/Memory/Demands.
- **Covert operations**: posting intelligence/defection/deception/black market, Silo 1 intelligence/deception; AP cost, 1–2 month delay, measured target delta, Exposure and counter-intelligence.
- **Multi-entity endings**: hard-failure guardrails (DEATH→RESET→FRACTURE→AGENT_COMPROMISED, reading the escaped group first), plus six candidate INFORMATION/REBELLION/RULE_OF_LAW/TIME/PERSONAL_RULE/EXCLUSIONIST weighted arbitration contributed jointly by the player, posting factions, key characters and Silo 1 (`internal/service/weighted_endings.go` `endingOutcomeOrder`).
- **History guidance bonus**: scores by the measured before/after change of settled operation targets, without passing off natural evolution or canonical overwrites as player contribution.
- **Saves**: v17 single-slot save (`CurrentSaveVersion = 17`; a v7→v14 stepwise debug migration chain exists, but the chain tail v15 is rejected by the v17 gate), storing the three silos, stages, permanent unlocks, operations, historical influence, arbitration records, department belief infiltration, black-box/blind-spot state and event-driven factions; v5/v6 and v15/v16 saves are refused on load (`internal/model/models.go`, `internal/service/game_service.go` version checks).
- **External operator**: `/debug/agent/*` lets AI make real choices at NPC decision points and export samples; `cmd/agenthost` provides a GUI-less host.
- **Optional LLM advisor**: off by default, supports shadow/on and decision-log replay, and is not a replacement for the Agent operator mode.

## 5. Places that are still prototype

- Action gating has only a narrow opening and a few unlock examples; it is not a complete story action tree.
- All weights, coefficients and minimum thresholds of weighted endings are `TODO(balance)` placeholders; there is no ending distribution or balance acceptance.
- Operations are fixed effect channels and cannot form arbitrary goals or long-term infiltration networks; Silo 1's Archives has no dedicated action tree yet.
- Silo 18 is a canonical observation target and provides no free-branch character simulation; Silo 40 has no return, reassignment or management gameplay.
- There is only a single active save slot, with no save manager; when a pending operation is unfinished, manual saving is not possible.
- The playtest artifact targets Linux amd64 + GTK3/WebKitGTK 4.1; Windows/macOS packages and multi-desktop visual review are not part of the current delivery.
- Large-scale Agent sampling is still not open; the current interface and smoke chain do not mean the training data is finalized.

For fuller limitations see [determinism and known issues](08-determinism-known-issues.md). This piece is rewritten against the merged local `main` with code checked to `eaa7aab`; no manual visual playtest was performed this time, and UI feel is marked **unverified**.

## knowledge/02-architecture.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/knowledge/02-architecture.md

# Architecture and module boundaries

## 1. Authoritative state and call paths

The authoritative game state is held by `GameService`: one World, multiple Silos sorted by SiloID, one Agent per silo, event history, content state, action gating, delayed tasks and the current operation. React does not keep another implementation of the rules.

```text
Wails UI ───────────────┐
curl / cmd/sim ─────────┼─→ App / service API → GameService → GameEngine ↔ events/**/*.js
cmd/agenthost ─→ HTTP ──┘             │                 │
External AI ─→ /debug/agent/* ─→ AgentSession/NpcPolicy      │
                                             SQLite + FreeCache
```

The Wails UI uses the Begin/ProcessNext queue interface; normal debug HTTP and sim use synchronous PassTime/ExecuteAction; Agent mode uses a runner goroutine to call synchronous PassTime and suspends at NPC decision points waiting for a choice.

## 2. Module responsibilities

| Path | Current responsibility |
| --- | --- |
| `main.go` | Embeds the frontend and events, starts Wails |
| `app.go` | Startup upgrade chain, content loading, Resume, Wails API, LLM/Agent HTTP adaptation |
| `internal/model/` | World/Silo/Agent, ending arbitration, historical influence, save versions and DTOs |
| `internal/service/game_service.go` | Single session, three-silo object graph, operation queue, content, save/restore, action completion nodes |
| `internal/service/world.go` | Multi-silo monthly phases, AI proxy operations, cross-silo queue, operation order |
| `internal/service/station.go` | Posting derivation, player knowledge trimming, identity checks and action targets |
| `internal/service/silo1.go` | Full Silo 1, Archives, world-fact synchronization and intelligence products |
| `internal/service/silo18*.go` | Canonical entity, N1–N9, named characters and cross-boundary signals |
| `internal/service/action_gates.go` | Config compilation, stage advancement, tri-state evaluation, execution bypass rejection |
| `internal/service/weighted_endings.go` | Multi-subject contribution, candidate scores and deterministic arbitration |
| `internal/service/agent_game.go` | Agent session state machine, parking/choice, execution records and export |
| `internal/engine/` | Local pipeline, unified Actor, NPC, factions, script host and mutations |
| `internal/api/` | Debug HTTP routes for normal game, LLM and Agent |
| `events/` | Content events, core mechanics, action formulas and the action gate registry |
| `frontend/` | Snapshot display, operation input, gate gray-item reasons and ending explanations |
| `cmd/sim/` | Drives batch games over normal HTTP |
| `cmd/agenthost/` | GUI-less real game service and Agent HTTP surface |

## 3. Boundaries between Go, JS and declarative JSON

### Content events

`defineEvent` provides structured trigger/effects and restricted `script.canTrigger/apply`. Scripts only read the snapshot built by Go and return declarative results; they cannot directly modify Go objects. Multi-silo scopes, world flags and cross signals are also closed sets; new types require changing Go.

### Core mechanics

`defineMechanics` carries the monthly formulas for Agent/resources/ideologies/metrics/endings, generic and profession actions, AgentStats and scoring. Actions use JS as the sole authority; missing or erroring implementations fail explicitly. Core monthly systems still have a Go fallback, and changing either side requires updating the other.

### Action registry

`events/action_gates.json` is not an event and does not define action effects. It declares ordered stages, action unlock conditions and real-time availability conditions; actual effects still come from mechanics, content events or Go operation definitions. A production start with missing configuration fails closed.

### Go-only

Three-silo creation and posting identity, world stage order, faction clustering and persistent identity, Silo 18 canon, operations, weighted arbitration, save upgrades, Agent sessions and the physical application of all trigger/effect/mutation are in Go. These boundaries cannot be bypassed by adding JS fields.

## 4. Multi-silo monthly settlement order

The normal three-silo path runs `runOneMonthWorld`:

1. **0a delayed-task staging**: sort by global delay sequence, group by target silo.
2. **0b non-player silo AI proxy operations**: execute zero-duration actions in ascending SiloID order.
3. **0c Silo 18 canon**: due N nodes take mandatory effect, overwriting Silo 18 state and enqueuing cross-boundary signals.
4. **Phase 1 each silo's local phase**: in ascending SiloID, publish that silo's delayed events, execute Agent → resources → ideologies → NPC → metrics → VICTORY_CHECK, and Drain.
5. **2a cross-silo dispatch**: ordered by `(due year-month, CrossSeq)`, targets still in ascending SiloID order.
6. **2b Silo 1 adjudication**: reads the states after this month's local phases of each silo.
7. **Phase 3 clock**: the world clock is authoritative, advancing silo by silo and mirroring.
8. **Player operations**: posting before Silo 1, settled stably by target SiloID.
9. **Phase 4 each silo's post phase**: in ascending SiloID, run the legacy rule/random-event compatibility path and TIME_CONTENT.
10. Clear this month's receivedSignals and per-silo contexts; the LLM only observes the player's posting log for the month.

Single-silo test scenarios run `runOneMonthSingle` and do not enter cross-silo phases. After each silo's local VICTORY_CHECK, the service's WeightedEndingResolver only handles the player's posting; Silo 18 is not connected, and Silo 1's N9 destruction fact cannot be revived by peer synchronization.

## 5. Queues, saving and interface consistency

- BeginAction/ExecuteAction first resolve the real cost server-side, then check the gate; only after passing are AP deducted, queued or effects applied.
- A successful normal action writes the `player_action:<mechanic id>` content state, and stage advancement depends on these completion nodes, not button clicks or idle time.
- The UI queue persists to SQLite at the end of a full month/time-consuming operation and on game over; the synchronous debug API and some immediate action paths only update FreeCache unless game over. To immediately save a full snapshot, use Wails `SaveGame`, which rejects pending operations.
- Snapshots contain `available_actions` and `world`; LOCKED is not issued, and UNLOCKED/AVAILABLE are expressed through visibility, enabled and disabled_reason.

## 6. Agent operator is another control plane

`AgentSession` implements NpcPolicy and ExecutionObserver. At each NPC decision point it hands the restricted state and candidates to an external Agent, and the choice returns to the same action pipeline via `NpcAdvice.Force`; weighted RNG draws are still consumed, so the stream position is not bypassed. The HTTP goroutine does not hold `GameService.mu` while waiting, avoiding deadlock with the runner.

Agent records are kept in session memory and exported as JSON/JSONL; it does not reuse the LLM's SQLite decision log. Normal game, LLM advisor and Agent operator share the engine, but control rights and persistent record formats differ.

## knowledge/03-gameplay-mechanics.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/knowledge/03-gameplay-mechanics.md

# Core gameplay mechanics

## 1. Posting, departments and population

The posting uses normal Silo initialization: 10,000 people, three resource types, nine regular departments, 144 floors. Silo 1 adds Archives on the same local rules and adjusts population/power/history parameters; Silo 18 has separate canonical characters and event chains.

Cohorts are the source of truth for ideologies and population evolution; department Ideologies are a cohort-weighted view. Residents are used for key individuals and faction representatives and do not mean per-person simulation of the whole population. Silo 18's named Residents are canonical individuals whose life and death change only through N nodes.

Resource production, consumption, panic, loyalty, xenophilia, cohesion, rebellion and floor stability are still driven by local mechanics; legitimacy (the mayor's personal orthodoxy) is persistent state maintained by discrete writes and monthly rebellion erosion, no longer derived from monthly metric updates. Normal actions and operations ultimately land on these states, but cross-silo actions may only modify explicitly permitted targets.

The production capacity of the Mechanical, Mining, Agricultural and Supply departments is scaled by their own productivity. The productivity multiplier ranges from 0 to 1; at full value the original capacity is retained, and the actual output of Agriculture and Supply is also limited by input inventory.

## 2. Tri-state action gating

The backend `PlayerActionMeta` expresses the full lifecycle with the following states:

```text
LOCKED: unlock not satisfied, not issued at all
  → after first satisfaction written to World.UnlockedActions, retained permanently
UNLOCKED: unlocked, but unavailable, target/story conditions unmet, or insufficient AP; gray item + disabled_reason
  → re-evaluated on every snapshot
AVAILABLE: currently executable
```

`unlock` only moves forward; `available` may fluctuate up and down with state. Conditions support recursive all/any, plus:

- `event_completed`: the specified node in the posting's ContentEventState is completed.
- `stage_at_least`: reaches a stage in the ordered stage array.
- `metric + min/max`: AP, prestige (derived value `50×(Ambition+Influence)`), propaganda, suspicion, known fragments, legitimacy, cohesion, rebellion, historical baggage, political faction count.
- `relation + min/max`: the player's Connection with the specified department.

Both BeginAction and ExecuteAction call the same gate check after cost resolution; constructing an HTTP request cannot execute LOCKED/UNLOCKED actions. A missing registry or invalid configuration in production fails explicitly and locks by default, never falling back to all buttons open.

## 3. Current stages and unlock content

| Content | Unlock condition | Current availability condition |
| --- | --- | --- |
| Gather Info | start | always passes the gate, still subject to AP/target constraints |
| Share Info | first_signal | at least 1 known fragment |
| Build Connection | first_signal | no extra gate condition |
| Conduct Propaganda | Mayor relation ≥ 0.15 | first_signal |
| Incite Rebellion | political prestige ≥ 60 | Mayor relation ≥ 0.25 |
| Publicize Faction | archive_awakened | political prestige ≥ 80 |
| Found Faction | none | derived prestige ≥ 50 and strength ≥ 0.25 (AP 20) |
| Join Faction | none | a political faction exists (AP 10, player direct choice exempts the perception gate) |
| Merge Faction | none | a political faction exists (AP 15, leader relation ≥ 0.60 and within the affinity circle) |
| All profession actions | first_signal | no extra gate condition |
| STATION_INTEL / SILO1_INTEL | first_signal | no extra gate condition |
| STATION_INFILTRATE | archive_awakened | Mechanical relation ≥ 0.20 |
| STATION_DECEIVE / SILO1_DECEIVE | archive_awakened | propaganda ≥ 1 |
| STATION_TRADE | Supply relation ≥ 0.20 | first_signal |

The stage chain is `arrival → first_signal → archive_awakened`. A successful Gather writes `player_action:action_gather_info`, and a successful Share writes `player_action:action_share_info`; only successful execution produces a node.

Content not declared in the registry is determined by `default_visibility`, currently defaulting to LOCKED. Legacy mechanic unit tests that do not load the production registry keep an ungated fixture; this is not a production bypass.

## 4. Generic, profession and cross-silo operations

Generic and profession actions are still defined by `events/mechanics/`, including AP, duration and effects; the server overrides client cost. Player normal actions always target the posting.

Fixed operations use separate ActionType and ActionID:

| Target | ActionID | AP / delay | Main result |
| --- | --- | ---: | --- |
| Posting | STATION_INTEL | 10 / 1 month | confirm exact metering and department state |
| Posting | STATION_INFILTRATE | 25 / 2 months | legitimacy/cohesion drop, department tension rises |
| Posting | STATION_DECEIVE | 20 / 2 months | rebellion, panic and xenophilia rise |
| Posting | STATION_TRADE | 15 / 1 month | consumes posting Supplies, legitimacy/cohesion and player prestige rise |
| Silo 1 | SILO1_INTEL | 10 / 1 month | confirm Silo 1's exact state |
| Silo 1 | SILO1_DECEIVE | 20 / 2 months | Silo 1 rebellion, panic and xenophilia rise |

AP is deducted immediately on ordering, and the target delta is applied when due. The posting and Silo 1 accumulate Exposure separately; each 25% crossing raises the counter-intelligence stage, increasing suspicion and damaging posting legitimacy. The black market transfers no resources to Silo 40, and Silo 18 has no operation entry.

## 5. NPCs and persistent factions

NPCs use utility candidates and weighted selection with the shared RNG. Candidate actions now explicitly carry TargetDept, FragmentIds or ResourceTarget, and the execution observer records real results; the early KI-1 where "the target was only written into the message and execution always failed" has been fixed.

Factions are **event products initiated by a leader**, no longer produced by per-tick distance clustering (see [research 24](../docs/research/24-faction-event-algorithm-plan.md)). Founding has three gates: derived prestige ≥ 50, ideological strength ≥ 0.25, AP ≥ 20; a zero-member faction is legal (dissolved after 18 months of preparation without reaching 200 members). Membership is persistent: cohorts that have perceived it (`faction:<id>:founded` belief ≥ 0.30) roll a weighted die each month to join, dominated by ideological similarity, with a three-tier relationship gate + hard veto from department hostility; after drifting outside the affinity radius, inertial protection makes a symmetric roll to leave. Player FOUND/JOIN/MERGE direct choices do not roll (ADR-0018/0010); NPCs use weighted randomness. On leader death, succession is automatically weighted (0.5×prestige/100 + 0.5×ambition, ties take the smaller ID); with no successor the faction dissolves; leaders with similar relations ≥ 0.60 may merge (the surviving side keeps its ID). Feature-distance clustering is downgraded to an affinity field, computing only join probability and exit pressure. Factions drive posting cohesion, rebellion and ending contribution; legitimacy is not derived from factions and changes only with discrete writes and rebellion erosion. Political prestige is derived at all levels: `50×(Ambition+Influence)`, with no independent field; ambition is fixed at the start and only events can change it.

## 6. Endings: hard guardrails plus historical arbitration

The base VICTORY_CHECK produces the trigger first. Failures such as DEATH, population extinction, AGENT_COMPROMISED and Safeguard are not overwritten. Only when a posting's INFORMATION/TIME/REBELLION/EXCLUSIONIST victory triggers does it enter the WeightedEndingResolver.

Four kinds of subjects contribute scores:

- Player: base value, prestige, fragments, propaganda.
- Posting non-Unaffiliated factions: influence, openness tendency, low cohesion.
- Posting surviving key Residents: influence, open ideology, ambition.
- Silo 1: survival/destruction base value, rebellion and cohesion.

Factions and Residents are first sorted by stable ID, and candidates are fixed as INFORMATION → TIME → REBELLION → EXCLUSIONIST. `Selected` starts from the original trigger, and is replaced only when a candidate score strictly exceeds the current bestScore, so ties are decided by the fixed order. The minimum score is 1.

Arbitration writes `VictoryStatus.Decision`, saving the config version, total candidate scores, each subject's contribution and the selected result. All current parameters are placeholders; an ending ratio should not be interpreted as a balance conclusion.

## 7. Base score and history guidance score

The base GameScore is still composed of population, department diversity, historical baggage, average xenophilia and the ending multiplier. After the first ending, the history guidance score is added once and is not accumulated again on repeated saves:

- Count only the target before/after delta of settled posting/Silo 1 operations.
- Legitimacy and cohesion use `abs(delta)×100`, rebellion ×120, average xenophilia ×80, Supplies delta /100, rounded.
- Each silo caps at 100, with a combined rating S/A/B/C/D and thresholds 150/100/50/1/0.
- Intelligence operations may retain zero-score evidence; normal actions, natural evolution and Silo 18 canon do not count.

## knowledge/04-event-system.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/knowledge/04-event-system.md

# Content events and cross-silo signals

## 1. Content configuration roles

| Form | Location | Responsibility |
| --- | --- | --- |
| `defineEvent` | `events/histories|special|crisis|rules|player_actions/` | conditions, calendars, actions and follow-up events |
| `defineMechanics` | `events/mechanics/` | monthly formulas, generic/profession actions, stats and scoring |
| action gate JSON | `events/action_gates.json` | stage and action visibility/availability, does not define effects |
| relic catalog JSON | `events/relics.json` | relic definitions and location vocabulary, instantiated at start, does not define events |
| Order clause JSON | `events/protocol/` | Order clause definitions (category/severity/action), loaded separately by the service layer `LoadProtocolDir`, not content events and not saved |

Silo 18 N1–N9 are not ordinary `defineEvent` entries but a mandatory canonical node table in Go; cross-silo operations are also fixed Go definitions. Do not use newly added JS events to impersonate these two capabilities.

## 2. Loading and publishing constraints

At startup the binary prefers `events/` next to the binary; only when missing does it release the embedded copy. `syncRootContentConfigs` also syncs embedded root-level configuration (`action_gates.json`, `relics.json`) into the existing events directory, so modifying source configuration requires a rebuild.

Content definitions are validated and upserted into SQLite; invalid definitions are disabled, and enabled items are sorted by group/file/ID. The normal content allowlist does not include mechanics; action_gates.json and relics.json are read separately as root-level configuration and are not treated as story files.

A production start missing the action gate configuration fails closed; the playtest script also rejects old packages missing files. Normal content Bootstrap errors are logged in the GUI startup layer, so development and CI must run the content guard, not just check whether a window appears.

## 3. Event definitions and runtime names

One event file contains a single `defineEvent({...})`, with core fields id/title/type/fire_mode/trigger/effects and optional cooldown_months, deadline_year/deadline_month, player_action and script hooks. snake_case is recommended, and the file name should match the ID.

The runtime name is `category:event_id`. Structured trigger/effects take precedence; `script.canTrigger` only adds a judgment, and `script.apply` returns extra effects/emit/schedule and cannot directly modify Go state.

Closed trigger set (`validateTrigger`): `all`/`any`, `timestamp_at_or_after`, `silo_metric_gte/lte`, `silo_resource_gte/lte`, `silo_population_gte/lte`, `preparation_gte`, `silo_flag_true/false`, `world_flag_true/false/not_set`, `signal_received`, `event_triggered`, `months_since_event_gte`, `actor_metric_gte`, `player_action_is`, `profession_metric_gte_count`, `profession_ideology_gte_count`.

Closed effect set (`validateEffect`): metric/resource/population delta, department `profession_metric_delta(_all)`/`profession_ideology_delta_all`, `silo_flag_set`, `profession_fragment_add/remove`, `floor_stability_delta`, `schedule_event`, `cohort_ideology_delta`, `cross_signal`, `world_flag_set`, authority family (`authority_evidence_delta`, `authority_public_fact`, `authority_pact_qualify`, `authority_w_shock`, `decisive_shock`, `alliance_loyalty_delta`), escape family (`escape_group_depart`, `escape_group_status`, `escape_org_suspicion_delta`, `escape_departure_settle`), preparation family (`preparation_delta`, `preparation_transfer`, `spillover_channel_add`, `spillover_send`), stance and negotiation (`top_stance_reeval`, `top_stance_guarantee`, `negotiation_open`, `negotiation_round`, `negotiation_resolve`), completion keys and beliefs (`player_action_complete`, `belief_observe`, `public_evidence_register`, `evidence_verify`). Authoritative fields follow the validator in `internal/engine/content_events.go`.

Cohorts are the source of truth for ideologies, so `profession_ideology_delta_all` is not a substitute for long-term cohort rewriting; department macro metrics may also be recomputed by derived formulas in the next local phase.

## 4. Multi-silo scope, world facts and the cross-silo queue

Multi-silo content effects add target scopes: self, world, silo:<ref>, neighbors, all, etc., resolved at application time. Additional capabilities include:

- `cross_signal`: deliver the event to World.CrossQueue.
- `world_flag_set`: modify allowlisted world facts.
- `world_flag_true/false`: read world facts.
- `world_flag_not_set`: guard-style read—passes when the world fact is not established; with no world context (single-silo mode) it is treated as "not set", and does not permanently seal branches that depend on it.
- `signal_received`: check signals received by this silo this month (event_id optional, limiting to a specific signal).

The current world flag allowlist is `silo1_destroyed` and `network_jammed`; `silo1_destroyed` is synchronized with `!World.Silo1.Alive`, and legacy silo flag reads/writes keep compatible aliases. Undeclared new flags fail at load time.

CrossEvent contains SourceSilo, TargetScope, EventID, DueYear/DueMonth and a monotonic Seq. Dispatch happens after all silos' local phases and before clock advancement, strictly by `(due time, Seq)`; target scopes are then resolved to a set sorted by SiloID. ONCE events are deduplicated by the target silo's content state.

## 5. Differences between delays, cooldowns and canonical time

- ONCE/REPEATABLE and cooldown use each silo's ContentEventState.
- `schedule_event` creates a service delayTask; on expiry the target trigger is no longer checked; **it cannot be cancelled after enqueueing**—there is no cancel interface, and the task only moves scheduled→triggered→completed; scheduling is a commitment. Schedule-only events often use an always-false canTrigger to prevent premature monthly triggering.
- `deadline_year`/`deadline_month` are mandatory pull-up fallbacks: an event with a declared deadline that has not triggered is unconditionally fired once after monthly evaluation passes that point (bypassing trigger and canTrigger), used only for story events that must happen within a window.
- Normal delayTasks are stably sorted by creation sequence; in multi-silo mode they are first staged by target silo, then published before that silo's local phase.
- CrossQueue is an inter-silo message, not the same as a normal delayTask.
- Silo 18 nodes take mandatory effect by world absolute time in phase 0c, without evaluating normal conditions and without consuming RNG.

N1 starts at Y122 M2, N8 terminates Silo 18 at Y128 M6, and N9 sets the Silo 1 destruction fact at Y130 M1. N8's DEATH and named-character state are authoritatively overwritten by Go; player actions and weighted endings cannot rewrite Silo 18 canon.

## 6. How action completion nodes connect to gating

After a normal mechanic action succeeds, the service writes the `player_action:<id>` content state; content events may also write the same completion key with the `player_action_complete` effect (the service layer stores the state and dispatches a bus event with the same name). `event_completed` in action_gates.json then reads these states to advance stages or unlock actions.

Therefore:

- Clicking a button but failing execution does not count as completion.
- Advancing months alone does not forge completion nodes.
- Changing a mechanic ID affects action routing, completion nodes, the registry and event keys in saves at the same time, and must be reviewed together.

## 7. Verification after adding content

```bash
go test ./internal/service -run 'TestContentGuard|TestRulesGroupIsLoaded' -v
go test ./internal/engine ./internal/service ./internal/api
```

Multi-silo content should also verify target scope, signal due month, silo order, Silo 18 node non-duplication and save restoration. Mechanic or timing changes use same-seed parity before/after diffs; production gating and the parity fixture load gating differently, and an ungated baseline cannot be used to claim that the production action tree distribution has been accepted.

The complete DSL fields follow `events/README.md` and the Go validators; historical design articles serve only as background.

## knowledge/05-build-run-debug.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/knowledge/05-build-run-debug.md

# Build, run and debug

## 1. Environment

- The Go version follows `go.mod`, currently 1.26.4.
- Node.js is recommended at 22, consistent with CI; the frontend is React 19, Vite 7, TypeScript.
- Wails CLI v2.13.0.
- Linux desktop needs GTK3, WebKitGTK 4.1 and CGO; a pure headless environment cannot open the Wails UI.
- The current playtest artifact is only promised for Linux amd64; Windows/macOS have not been produced.

## 2. Development, build and test

```bash
wails dev
wails build
```

The artifact defaults to `build/bin/silo40`. To build only the frontend:

```bash
cd frontend
npm ci
npm run build
```

`main.go` embeds `frontend/dist`; before running Go tests directly from a clean checkout, build the frontend or run a Wails build first.

Regular gates:

```bash
go vet ./...
go build ./...
go test ./...
go test -race ./...
```

Action gating, weighted endings and Agent specifics:

```bash
go test ./internal/service -run 'TestActionGate|TestWeightedEnding|TestAgent' -v
go test ./internal/engine -run 'TestWeightedEnding|TestProfessionAction|TestAction' -v
go test ./internal/service -run 'TestContentGuard|TestRulesGroupIsLoaded' -v
```

## 3. Playtest mode

In the repository or a complete playtest package:

```bash
./start-playable.sh
```

The script selects `build/bin/silo40` or the root `silo40`, and can be overridden with `SILO40_BINARY`. It will:

- Check that when events exist next to the binary, `action_gates.json` must exist; a missing file exits directly.
- By default place the database at `.playable-data/silo40.db`, changeable with `SILO40_DATA_DIR`.
- Force `SILO40_LLM_MODE=off`.
- By default set the debug address to `127.0.0.1:18092`, overridable by environment variables.

When running the binary directly for normal development, the database is `silo40.db` in the current working directory; the events next to the binary determine which content is loaded first.

## 4. Normal debug HTTP

GUI startup always creates a debug server; when no address is set, the default is `127.0.0.1:18080`. The interface has no authentication and CORS is `*`; do not bind it to a public address.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/debug/health` | health check |
| GET | `/debug/game/active` | whether there is an active game |
| GET | `/debug/game/state` | full snapshot |
| POST | `/debug/game/create` | create and replace the current game |
| POST | `/debug/game/pass-time` | synchronously advance months |
| POST | `/debug/game/action` | synchronously execute an action and check the gate |
| GET | `/debug/game/ending` | ending narrative |
| GET | `/debug/game/events?limit=N` | world event history |
| GET | `/debug/game/profession-actions?profession=IT` | profession action list |
| GET | `/debug/game/profession-action?id=IT_COVER_UP` | a single profession action |
| GET | `/debug/game/llm/status` | LLM status |
| GET | `/debug/game/llm/decisions?limit=N` | LLM decision log |
| POST | `/debug/game/llm/participation` | switch off/events/key/full |

The request to create a normal three-silo game needs to include:

```json
{
  "agent_name": "Agent",
  "profession": "IT",
  "start_year": 122,
  "seed": 7,
  "include_silo1": true,
  "neighbor": {}
}
```

Synchronous HTTP does not expose the Begin/ProcessNext queue and has no SaveGame route; manual saving is the Wails `SaveGame` method.

## 5. Batch sim

Start the GUI with debug HTTP first, then run:

```bash
go run ./cmd/sim \
  -addr http://127.0.0.1:18080 \
  -games 20 -seed 7 -months 200 -profession IT
```

With `-seed S`, each game uses S+i, and the simulation strategy uses an independent random source. The server has only one active game; do not manually operate the same process during simulation. Batch results before the KI-1 fix are distorted and should not be mixed with current trajectories.

## 6. Agent operator mode

### GUI-less host

Run from the repository root containing events:

```bash
go run ./cmd/agenthost -addr 127.0.0.1:18080 -db /tmp/silo40-agenthost.db
```

agenthost loads content and action gates from disk fail-closed, mounts the normal game and Agent surface, and does not mount the LLM surface. One host runs only one Agent session at a time.

### Routes and operation loop

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/debug/agent/start` | create a game and start a session; fields seed/agent_name/profession/include_silo1/neighbor/timeout_ms |
| POST | `/debug/agent/step` | advance to the first NPC decision point or the end of the month |
| POST | `/debug/agent/choose` | submit decision_id, candidate_id, all candidate scores and rationale, and continue to the next parking point |
| GET | `/debug/agent/status` | phase, game_id, month count, record count and pending decision ID |
| GET | `/debug/agent/export` | export JSON; `?format=jsonl` exports NDJSON |
| POST | `/debug/agent/stop` | abort the session and retain exportable records |

Start example:

```bash
curl -X POST http://127.0.0.1:18080/debug/agent/start \
  -H 'Content-Type: application/json' \
  -d '{"seed":42,"agent_name":"Agent","profession":"Mechanical","include_silo1":true,"neighbor":true}'

curl -X POST http://127.0.0.1:18080/debug/agent/step
curl http://127.0.0.1:18080/debug/agent/export?format=jsonl
```

When step returns a decision, you must first submit it with choose. scores must cover every returned candidate exactly once, with values 0–10; candidate_id is the executed choice, and scores are sampling regression labels, not a way to turn free text directly into actions.

The state machine is idle → running ↔ awaiting_choice → idle, with terminal states game_over/stopped/error. By default a single decision waits 30 minutes, adjustable with `SILO40_AGENT_TIMEOUT_MS` or start's timeout_ms; on timeout it enters error, finishes the month with the original weights and records timeout_fallback.

Records contain prompt, candidates, executed_action, response and execution_status. Only executed is a valid training sample; execution_failed, timeout_fallback and aborted are for audit/discard. The request body limit is 1 MiB.

## 7. Troubleshooting entry points

- Missing frontend/dist: build the frontend first.
- Changed events have no effect: check the old events next to the binary; source changes to action_gates.json require rebuilding the embedded copy.
- Missing action buttons: first check World.UnlockedActions, ProgressStage, disabled_reason and the registry, not the frontend.
- Agent stuck: check whether status is awaiting_choice, and whether decision_id/candidate scores are complete.
- Save refused on load: check whether it is v5/v6, v15/v16, or higher than the current v17; v7–v14 should first migrate stepwise through the startup chain (the chain tail v15 is rejected by the v17 gate). Do not delete version markers for fake compatibility.

## knowledge/06-extending.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/knowledge/06-extending.md

# Extension guide: events, actions, stages and floors

## 1. Choose the right extension layer first

| Requirement | Must-change location | Extra checks |
| --- | --- | --- |
| New story/crisis/persistent rule | a new JS file in the corresponding events group | DSL, target scope, canon boundaries, content guard |
| New file-driven player event | `events/player_actions/` + action gate registration | currently defaults to LOCKED; unregistered content does not appear |
| Change generic/profession action | `events/mechanics/*actions.js` | successful completion node, AP, target and gate |
| New profession action | profession mechanic + action gate | profession ownership, globally unique action ID |
| New generic action type | mechanic + Go/TS ActionType + gate | server cost resolution and UI union |
| New stage/unlock condition | `events/action_gates.json` | ordered stages, completion nodes, permanent unlock separated from real-time availability |
| New posting/Silo 1 operation | Go operation definition + gate + DTO/UI | not just JSON; needs target, delay, Exposure, historical influence |
| New cross-silo signal | content event + CrossSignalRequest/target scope | allowlist, queue order, ONCE target state |
| New ending candidate | JS/Go trigger + weighted config + DTO/UI | fixed candidate order, arbitration record, save version and balance baseline |
| New floor | `initializer.go`, with migration if necessary | new-game vs old-save differences, Zone consumption, parity |
| New trigger/effect/mutation/flag | Go validation/application + JS helper | closed set, no silent ignore |

## 2. Adding a normal content event

1. Choose histories/special/crisis/rules and write a JS file named after the ID.
2. Prefer structured trigger/effects; use script hooks only for complex branches.
3. Multi-silo effects must explicitly state self/world/silo/neighbors/all, and do not mistake the "player silo" for Silo 40 by default.
4. Cross-silo consequences use cross_signal, without directly iterating over or rewriting other Silos.
5. Schedule-only events use an always-false canTrigger to prevent premature normal monthly triggering.
6. Check the Y122–Y130 canon window and the Silo 18 non-intervention boundary.
7. Run the content guard and a fixed-seed comparison.

Do not use content events to directly kill Silo 18 named characters, revive Silo 1 or overwrite N nodes; these belong to Go canonical authority.

## 3. Adding or changing actions

### Profession actions

Add the definition in `events/mechanics/profession_actions.js`, using existing professions, targets and mutations. Then you must add the corresponding ID in `events/action_gates.json` or confirm an existing matching rule; production defaults to LOCKED, and undeclared content is not opened automatically.

A successful action writes `player_action:<id>`, so the ID simultaneously affects:

- mechanic routing and profession ownership;
- completion nodes and stage conditions;
- gate keys in World.UnlockedActions;
- content state and historical audit.

Changing an ID is not a pure rename; review old saves and all references.

### Generic actions

For the existing six types, only change the mechanic and corresponding gate. Adding a seventh ActionType also requires syncing `internal/model/models.go` and frontend types, and verifying server cost resolution, target DTO and whether NPC candidates should include it.

### File-driven player events

The `events/player_actions/` pipeline is usable, but there is currently no formal content. After adding player_action metadata, you still need to register the gate; scope=faction_member is not enabled now, and new targets/effects still require Go extensions.

## 4. Adding a gated stage

The stage array is an ordered state machine, not a tag set. When adding a stage:

1. Give it a unique ID at the correct position.
2. `when` should use a successfully completed event node or a stably readable attribute/relation.
3. Set unlock and available separately for related actions: the former is permanent, the latter is recomputed on every snapshot with a disabled reason.
4. Ensure the stage cannot be advanced accidentally by idle months.
5. Add tests for LOCKED at start, gray items after unlock, AVAILABLE when conditions are met, server-side bypass rejection, and unlock save/load.

A new metric must be added to `supportedActionMetric` and the evaluation function; inventing a field only in JSON fails due to DisallowUnknownFields or validation.

## 5. Adding an operation or cross-silo channel

A fixed operation is not a normal mechanic. It requires implementing all of:

- ActionID, AP, duration, allowed targets and Go definition.
- Order and due settlement, target before/after, Exposure/counter-intelligence.
- Persistence and public snapshot of the operation track in World.
- action gate registration and frontend display.
- If it is player contribution, connect HistoryImpact; otherwise explicitly do not score.
- Keep the settlement order posting ID 1 → Silo 1 ID 2, and forbid Silo 18 entries.

Cross-silo content signals go through CrossQueue, verifying due time, Seq, target ordering, receivedSignals cleanup and save loading.

## 6. Changing endings

Base hard failures cannot be overwritten by the weighter. Adding/adjusting historical candidates requires syncing:

- JS VICTORY_CHECK and the Go fallback trigger.
- `endingOutcomeWeights`, default config, candidate order and minimum score.
- Each entity type's contribution and stable ID ordering.
- VictoryStatus.Decision, frontend ending explanation and save version strategy.
- Tests for ties, zero contribution, hard failures, Silo 18 not connected, and Silo 1 destruction authority.

All current weights are TODO(balance). Structural changes may start with targeted tests, but distribution conclusions require separate batch measurement under production gating; ungated parity is not a substitute.

## 7. Changing floors or world generation

Normal floors are configured in `initFloors`; Silo 1 additionally overwrites the Archives Function on floors 11–15. When modifying, check Level continuity, Zone, stability neutral points and resource/death consumption.

Existing saves do not rerun initialization; before release ([ADR-0017](adr/0017-no-backward-compat-before-release.md)) granting old saves new entities is not an obligation—by default bump the version and reject old saves, and do explicit migration only when it truly helps debugging. The three-silo composition, Silo 40 identity, posting derivation and Silo 18 canon are not ordinary floor configuration and cannot be changed casually the same way.

## 8. Minimum acceptance

```bash
cd frontend && npm ci && npm run build && cd ..
go vet ./...
go build ./...
go test ./...
go test -race ./...
go test ./internal/service -run 'TestContentGuard|TestActionGate|TestWeightedEnding' -v
```

Behavior-neutral changes should also run a same-seed diff against `references/parity-v8-three-silo.json`. When production gating, ending weights or real sampling are involved, add the corresponding integration tests; an old fixture with gating skipped cannot replace full acceptance.
