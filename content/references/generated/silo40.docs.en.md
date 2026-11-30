---
title: Silo40 documentation
url: https://github.com/SamuelCheston/Silo40/blob/main/docs/features.md
publishedAt: 2026-11-30
summary: No repository description.
tags: Silo40
lang: en
status: canonical
source: github
topic: docs
repo: SamuelCheston/Silo40
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# Silo40 documentation

> Source: https://github.com/SamuelCheston/Silo40/blob/main/docs/features.md
> Repository: SamuelCheston/Silo40
> Branch: main
> Description: No repository description.
> Topics: n/a
> Last updated: 2026-11-30
> Fetched at: 2026-11-30T09:56:02.204Z
## docs/features.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/docs/features.md

# Silo40 Implemented Features

This document records the numerical logic and system features Silo40 has implemented. The project follows the development model "logic belongs to the frontend, data persistence belongs to the backend".

## 1. Core Models
The data model strictly aligned with `thinking.md` is implemented:
- **Silo**: stores global state (legitimacy, cohesion, rebellion, historical baggage, the 500-year countdown, information fragments).
- **Profession**: stores each department's population (10,000 total), ideology value (0-1), panic value and productivity coefficient.
- **Resource**: stores the inventory of the three resources Energy / Materials / Supplies, plus `NetBalance` (annual net balance rate; monthly increment = balance ÷ 12).
- **Floor**: stores the function distribution and stability of the 144 floors of physical space.
- **Agent**: stores the player character's profession, traits, political prestige and points.

## 2. Game Engine
The authoritative implementation of numerical logic is the Go engine (`internal/engine/`) and external mechanic scripts (`events/mechanics/*.js`):
- **Silo initialization (Initializer)**:
    - Implements department weight distribution at the ten-thousand scale.
    - Initializes the 144 physical levels strictly according to the setting (administration, agriculture, mechanical, etc.).
- **Numerical evolution logic (Engine)**:
    - **Event-driven**: all updates settle by `deltaYears` increments, orchestrated by the Go pipeline and event bus.
    - **Dynamic resource balance**: `NetBalance` is computed by `events/mechanics/core_systems.js` from population consumption and department output; the Go side settles inventory accordingly.
    - **Social stability**: legitimacy and panic values are combined to compute rebellion risk.
    - **Agent political system**: computes prestige output and political point accumulation.
`frontend/src/logic/` retains only type definitions (`models.ts`) and no longer carries engine logic.

## 3. Backend Abstract API
The backend uses Go + Wails and provides only underlying data support:
- **Database persistence (SQLite)**:
    - Uses GORM for CRUD on models such as `User`, `Agent`, `Silo`.
    - Provides abstract interfaces such as `SaveSilo`, `GetSilo`, `SaveAgent`.
- **High-performance cache (FreeCache)**:
    - Provides abstract `SetCache`, `GetCache` interfaces for storing temporary game state.
- **Automatic migration**: supports automatic synchronization of database models and physical tables.

## 4. Frontend UI
- **Tech stack**: React + Chakra UI.
- **Core components**:
    - `TimeWheel`: an immersive time selection/initialization component.
    - `TimeWheel.tsx`: implements smooth rotational interaction and value selection.
    - `ResourcePanel`: displays the inventory and monthly net balance of the three resources (energy / materials / supplies) side by side, marking red/orange directly when inventory is depleted or the balance is negative.
    - `HeaderStats`: the top HUD; the population reading carries the cause-of-death attribution of the latest monthly settlement (backend `[人口]` log), no longer just a single total.

## docs/HANDOVER.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/docs/HANDOVER.md

# Silo40 shelving handover (HANDOVER)

> Generated 2026-11-29, baseline `main` = `e1c67d1` (ADR-0022 duration-window adjudication landed; this handover update is the commit after it), working tree clean and synced with `origin/main`, 11 `archive/*` tags pushed.
> The unfinished items **G1–G9** in section 3 **correspond one-to-one** to the work order in [roadmap.md](roadmap.md); the two documents do not maintain separate lists; long-term product gaps are maintained only in [KNOWN_GAPS.md](../KNOWN_GAPS.md) and are not repeated here.
> All conclusions here were verified against the current code and real runs; where they conflict with older documents, this document prevails and the conflict is recorded in section 6.

## 1. One-sentence status

**Playable**: after starting a new game (three posting archetypes are deterministically written by number and cannot be chosen), push through 79 gated actions and 180 event scripts along ten ending lines (Mutual Proof / Crossing the Ridge / Night Watch / Public Council / Rule by Man / Severance / Silence / Fault Line / Fallen Silo / Pawn) to a fixed-point settlement; all five positive and five failure endings have real headless fixed-seed acceptance runs; the three resources, belief/fact infiltration, legitimacy and charter attachment, negotiation compromise, four tiers of world countermeasures, three-channel delivery of "Mutual Proof" spillover, 12 mid-term events, 12 relics + 26 fragments, the witness achievement tree and ending recap all really take effect in the chain.
**Not playable**: the three lines of Silo 1 black box / night-watch steward / IT blind spot **do not take effect by default in a normal GUI start**—the switch is the game-creation request field `silo1_black_box` ([models.go](../internal/model/models.go#L1635)), the frontend has no entry, and only `/debug/game/create` can pass it; there is no panel for countermeasures and spillover; the countermeasure starting values and ending weights are all `TODO(balance)`, and the 25–85 month trigger window has never been measured; the full `internal/service` suite at 540.7s leaves only one minute of margin before `go test`'s default 10-minute limit.
**Gate status**: `go test ./... -timeout 40m` is all green (EXIT=0, actually run this round); the only red `TestStewardshipAcceptanceA8BlackBoxDiscipline` is SKIP in the default run, invisible to CI (G1).

## 2. Landed list (only what has been merged into main)

### 2.1 Mechanics

| Item | Implementation files | Merged into main |
| --- | --- | --- |
| Monthly settlement pipeline and content event engine | [engine.go](../internal/engine/engine.go) `RunLocalPhase`, [mechanics.go](../internal/engine/mechanics.go), [content_events.go](../internal/engine/content_events.go)／`content_events_script.go` | baseline `31a11d3` |
| Legitimacy / charter clauses / IT dual authority / time permeation | [authority.go](../internal/engine/authority.go), [protocol.go](../internal/engine/protocol.go), [it_authority.go](../internal/engine/it_authority.go), [information.go](../internal/engine/information.go) | `b9d389c`, `55f2d74`, `8ce5ef2` (v14) |
| Weighted top stance + negotiation compromise layer | [top_stance.go](../internal/engine/top_stance.go), [negotiation.go](../internal/engine/negotiation.go)＋[service/negotiation.go](../internal/service/negotiation.go) | `2b009f3`, `139d63c` |
| "Crossing the Ridge" escape model Layer 0/1/2 (preparation ledger, departure cascade, outside-silo segment) | [preparation.go](../internal/engine/preparation.go), [escape_response.go](../internal/engine/escape_response.go), [escape_settlement.go](../internal/service/escape_settlement.go), [escape_outside.go](../internal/service/escape_outside.go) | `bc9a785` etc. |
| World countermeasures: T1-3 relationship cooling / T2-4 negotiation credibility erosion / T3-1b identity-line three-level binding / T3-2 contact targeted | [engine/countermeasures.go](../internal/engine/countermeasures.go) `AdvanceCountermeasures`, [service/countermeasures.go](../internal/service/countermeasures.go) `runCountermeasureMonth` (attach points [game_service.go:2159](../internal/service/game_service.go), [world.go:84](../internal/service/world.go)) | `9ad8025` (four tiers, including `f2e7b22`/`7c695e8`/`034e6ac`/`d5108d7`), `8c28200` (batch 5 cleanup), `c827094` (gaps A–D) |
| T2-2 channel audit + "Mutual Proof" spillover delivery side Layer 3 (three-channel delivery / independent verification / one more replication generation) | [spillover.go](../internal/service/spillover.go), [blackbox_channels.go](../internal/service/blackbox_channels.go) | `e99865f` (delivery-side Layer 3 merged 11-15, main body `5ee88c2`, T2-2 audit in the same batch), `Attention` replacement with `32c62a3` |
| No. 22 Silo 1 black box: physics (Θ/E) / observation pipeline / posterior assignment / channel gaps | [blackbox_physics.go](../internal/engine/blackbox_physics.go), [blackbox_observations.go](../internal/engine/blackbox_observations.go) (attach points 4.55／4.65), [silo1_blackbox.go](../internal/service/silo1_blackbox.go) | `bd5e9e8` main line, `499cf14` (W1), `32c62a3` (W2) |
| No. 23 IT blind-spot cultivation below (minimal real version, injected into the 22 observation pipeline by cultivation bias) | [blindspot_cultivation.go](../internal/engine/blindspot_cultivation.go) (attach point 4.62) | `46902c4` |
| Three posting archetypes and opening variability | [archetype.go](../internal/engine/archetype.go), [initializer.go](../internal/engine/initializer.go) | `5c59842`, `f29cf2d` (v16 hard cut) |
| Fragment library / relic catalog / witness achievement tree / LLM context slots / main-line progress / ending recap | [fragment_library.go](../internal/service/fragment_library.go), [relic_catalog.go](../internal/service/relic_catalog.go), [witness_tree.go](../internal/service/witness_tree.go), [llm_context.go](../internal/service/llm_context.go), [lines_progress.go](../internal/service/lines_progress.go), [ending_recap.go](../internal/service/ending_recap.go) | `fa2628b`, `88120a4`, `81b2adf`, `96d6281`, `23a61a0`, `9993b56` |
| Action gating (5 stages / 79 actions) | [action_gates.json](../events/action_gates.json), [action_gates.go](../internal/service/action_gates.go) | baseline; T3-1b new gates with `9ad8025` |
| Save version | [models.go:86](../internal/model/models.go) `CurrentSaveVersion = 17`; the upgrade chain stops at v14→15 ([save_upgrade.go](../internal/service/save_upgrade.go)), and v15/v16 are always explicitly refused with a Chinese prompt ([game_service.go:1018-1025](../internal/service/game_service.go)) | v16 `f29cf2d`, v17 `646d8a3` (faction semantics hard cut); the hard cut itself is the existing ruling of [ADR-0017](../knowledge/adr/0017-no-backward-compat-before-release.md), not a TODO |

### 2.2 Story content

| Item | Location | Merged into main |
| --- | --- | --- |
| Total event scripts | `events/`: 180 `.js` (special 88／player_actions 63／crisis 17／histories 4／mechanics 4／rules 4) ＋ 4 `.json` | accumulated from baseline |
| 12 mid-term events (Mutual Proof 8 + Charter 4) | 12 new files under [events/special/](../events/special) (`archive_access_trail`／`clause_copies_circulate`／`fact_cited_absent`／`first_receiver_verifies`／`info_fact_fading`／`judicial_crosscheck`／`line_routine_checksum`／`procedural_wall`／`retelling_distortion`／`verification_receipt`／`charter_supporter_accused`／`evidence_custody_delay`) | `ca1f73f` (2026-11-28) |
| 12 choice-delay return events + six empty-key consequences | `events/special/`, `events/mechanics/common_actions.js` | `215c3af` |
| Immediate real consequences and delay ledger of survey refuse/postpone/bypass branches; second-contact chain rules | `events/` (`3441a26`／`d4432dd`／`884ae0c`) ＋ [volumes 26/27](research/) and [volume 37](story/endings/37-rebellion-event-spec.md) rules (`dafb3cb`／`0f8e2d2`) | `b301d88` (11-25 batch), `4350be0` (11-29 cleanup) |
| Canon conflict fixes (fallout limited-layer perception / DEATH attribution / prehistory timeline / original poison target / ADR-0015 exception) | `docs/story/` and corresponding event copy | `d524fd0` |
| Relic and fragment content | [relics.json](../events/relics.json) (12 relics + 10 locations + spawn), [fragments.json](../events/fragments.json) (26 fragments) | `d1d8d0c`, `fa2628b`, `88120a4` |

### 2.3 Interface

| Item | Implementation files | Merged into main |
| --- | --- | --- |
| Ending-line information architecture main panel (main line / milestones / reroute swing / roads still open / "Witness" doctrine card / embedded achievement tree / readable fragments) | [LinesPanel.tsx](../frontend/src/components/LinesPanel.tsx) | `23a61a0`, `81b2adf`, `88120a4` |
| Top bar three resources + population cause-of-death attribution + posting archetype badge | [HeaderStats.tsx](../frontend/src/components/HeaderStats.tsx), [ResourcePanel.tsx](../frontend/src/components/ResourcePanel.tsx) | `42d33a3`, `5c59842` |
| Opening settings (profession / traits / LLM participation and context slots) | [SetupPanel.tsx](../frontend/src/components/SetupPanel.tsx) | `96d6281` (**excluding** archetype selection) |
| "Mutual Proof" chain nodes and department fact coverage | [InformationProgressPanel.tsx](../frontend/src/components/InformationProgressPanel.tsx) | `23a61a0` series |
| Cross-silo world state and stage names (no bare keys) | [WorldPanel.tsx](../frontend/src/components/WorldPanel.tsx) | baseline |
| UI primitives (tooltip／slider／toggle-tip／progress／tabs／provider／color-mode) | `frontend/src/components/ui/` | baseline |

**Things definitely not in the interface** (do not look for them): countermeasure panel (only two lines of omen copy in LinesPanel, [LinesPanel.tsx:305/307](../frontend/src/components/LinesPanel.tsx)), spillover delivery chain, black-box Θ/E, blind-spot cultivation, night-watch steward layer—the latter four can only be proven by logs and debug endpoints such as `/debug/silo1/blackbox`.

### 2.4 Documentation

| Item | Location | Last commit |
| --- | --- | --- |
| Design volumes (28 top-level + 12 series subdirectories) | [docs/research/](research/); recent key ones: [20-world-countermeasures-design.md](research/20-world-countermeasures-design.md), [22-silo1-stewardship-design.md](research/22-silo1-stewardship-design.md), [25-v16-test-debt.md](research/25-v16-test-debt.md) §11–13, [26-information-route-redesign.md](research/26-information-route-redesign.md) | countermeasure §7 reconciliation with `ca1f73f`; volume 26 with `f7d394a` |
| Ending lines and content volumes | [docs/story/endings/](story/endings/) (37 volumes: 01–09 line settings, 10–22 chain layers, 23–37 per-line nodes/event-spec/endgame; failure-ending rules in [29-failure-endings.md](story/endings/29-failure-endings.md), volume 37 contains the "second window" field-level spec); good lines in a separate volume set [docs/story/good-endings/](story/good-endings/) (7 volumes, 11-23) | `7c233d0`; good-endings `4845604` |
| Seven-volume content authoring guide (01–07) reconciliation | [07-content-authoring-guide.md](research/07-content-authoring-guide.md)＋subdirectory [07-content-authoring-guide/](research/07-content-authoring-guide/) | `4e353c6` |
| Full ADR set (0001–0022, 22 pieces) | [knowledge/adr/](../knowledge/adr/): 0017 no backward compatibility before launch／0018 unified Actor／0019 safeguard assignment baseline change／0020 consumables do not bear immediate re-tuning obligations before launch／0021 forgetting-rate ruling and rejected archive／**0022 the game has no duration window** (ruled 11-16, landed 11-29) | `2fac67e`; 0022 this piece |
| Onboarding and acceptance rules | [README.md](../README.md), [PLAYTEST.md](../PLAYTEST.md), [KNOWN_GAPS.md](../KNOWN_GAPS.md), [agents.md](../agents.md), [knowledge/05-build-run-debug.md](../knowledge/05-build-run-debug.md) | 11-19／11-19／11-20／11-19 (**KNOWN_GAPS and features.md are outdated, see §6**) |

## 3. Unfinished list (G1–G9 = next work order)

### G1 A8 black-box discipline acceptance is red, and A1 has no implementation

- **Where it is stuck**: with the gate open, `A2–A7`＋`A9` are all green, only A8 is red: `stewardship_acceptance_test.go:490` "when Θ stays at 0.60 for 24 months, Silo 1's assignment deviation share is 0.08 ≤ 0.30"—the disguised observations (`q_fc=0.75`／`g_max=0.12`／`τ=15`, 22-00 ruling 13) are insufficient to make the posterior assignment go cleanly wrong; the same assertion's "average deviation <0.05 is treated as constant bias" is also unsatisfied. CI uses bare `go test ./...` ([go.yml](../.github/workflows/go.yml)) without `SILO40_STEWARD_ACCEPTANCE`, so A2–A9 SKIP every time and this red never reaches the gate. A1 (bit-for-bit comparison against the v8 baseline) has no test implementation at all—`references/parity-v8-three-silo.json` exists but nobody reads it for comparison; [parity_harness_test.go](../internal/service/parity_harness_test.go) only exports when `SILO40_PARITY_DUMP=1` and only dumps without asserting.
- **Where to start next**: first decide the nature—does A8 need "parameter tuning" or is the "assertion wording wrong". The parameter route means reading the recalculation basis of 22-00 ruling 13 (22-01 §1.2) and comparing it with the actual generation magnitude of disguised quantities in `blackbox_observations.go`; the wording route means changing the §8 criterion statement. **Both are forbidden to go green by loosening assertions** ([knowledge/README.md maintenance rule 5](../knowledge/README.md): do not create green lights by skipping tests, deleting assertions or silently degrading). Then add A1's comparison assertions (reusing G6's new baseline) and put `SILO40_STEWARD_ACCEPTANCE=1` into the second CI job.
- **Related files**: [stewardship_acceptance_test.go:459-530](../internal/service/stewardship_acceptance_test.go), [silo1_blackbox_test.go:527-590](../internal/service/silo1_blackbox_test.go) (the AST guard currently scans only `silo1_blackbox.go`; `blackbox_behavior.go`／`blackbox_channels.go`／`silo1_stewardship.go`／`silo1_blackbox_audit.go` are outside the scan scope—currently no violations but also no protection), `blackbox_observations.go`.
- **Design docs**: [22-silo1-stewardship-design.md §8](research/22-silo1-stewardship-design.md).
- Note: A8 itself sets `target.BlackBox.Theta = 0.60` directly every month (white-box state construction), which conflicts with the existing constraint that "ending acceptance must not set state directly"; handle it together when redoing.

### G2 The 12 mid-term events and four countermeasure tiers have no joint-run observation

- **Where it is stuck**: for the 12 events landed in `ca1f73f` (11-28), **a whole-repository grep by id has zero hits**—only generic loading/worldview guards such as [content_guard_test.go:47](../internal/service/content_guard_test.go), [rules_loading_test.go:67](../internal/service/rules_loading_test.go), `batch_validation_test.go`, which never assert triggers and consequences. Each of the four countermeasure tiers has its own test (`[Countermeasure]` prefix ledger), but whether "mid-term events × countermeasures" present together cause same-month same-type repeated stacking, text walls, or whether the rumor channel really delivers the crisis to the player—**not a single assertion**.
- **Where to start next**: do not write new mechanics; add observation first. Take the existing rift long-run fixture ([archetype_rift_test.go:1049-1058](../internal/service/archetype_rift_test.go) already has a hard assertion for the first countermeasure trigger) as the skeleton, record the 12 events' id appearance months, same-month same-type counts, and countermeasure narrative counts into the same monthly ledger, run 100 months to read the distribution first, then decide whether to tighten `once`／`cooldown` (e.g. `procedural_wall.js` current once:true／cooldown:1／month window 46–121) or merge narratives. The rules must follow [content guide · cooldown, delay and event ID](research/07-content-authoring-guide/04-cooldown-delay-id.md) and [ADR-0012](../knowledge/adr/0012-world-countermeasures-read-public-facts-only.md) (countermeasures read only public facts and hide in everyday small actions).
- **Related files**: `events/special/` (12 new files), [engine/content_events.go](../internal/engine/content_events.go), `silo1_reaction_chain_test.go`, `countermeasure_info_side_test.go`.
- **Design docs**: [20 §7.3](research/20-world-countermeasures-design.md), [25 §13 lines 462-477](research/25-v16-test-debt.md), [volume 06 §05 validation and regression](research/06-silo40-event-plan/05-validation-and-regression.md).

### G3 Mutual Proof line archetype reachability: green at the script layer, mechanism-layer margin unproven

- **Where it is stuck**: the three-archetype Mutual Proof line is indeed all green (`TestInformationEndingPlayableFromNewGame` three tiers, `TestBedrock/Rift/InformationLinePlayable`, `TestRiftInformationReachable`, `TestFamineReachabilityInformationLine`, all passed in this full run), but the green is pieced together by [volume 26 route retuning](research/26-information-route-redesign.md) (`f7d394a`→`803998c`) on **script timing/gating/seeds**, and the same batch also loosened `victory_check`'s department belief gate (unified 0.70 across the three archetypes); [25 §12](research/25-v16-test-debt.md) explicitly says "all fixes go through the test route layer, without changing server mechanics". Three margins therefore have no floor: ① each tier nails only a few fixed seeds (bedrock 2401 throughout; famine `2401/2402/4301/2404`), and the famine Mutual Proof reachability run function [archetype_famine_test.go:533-537](../internal/service/archetype_famine_test.go) itself states it "**verbatim reproduces** `runSilentProbeInformationRoute`" (seed 2404, `:962`)—repeated evidence of the same route, not independent archetype reachability; ② reachability has not been rerun after the four countermeasure tiers and black box are enabled; ③ the forgetting 0.005 decision (`dc6f9aa`, 11-26) is **later than** that reachability retune (`803998c`, 11-25), and the three-archetype long-run ledger has not been rerun since; the ledger after the qualification gate switched to reading infiltration maturity (`3d49b2f`, 11-15) has likewise not been recalibrated.
- **Where to start next**: read [17 §3.2.1 three-archetype reachability ruling](research/17-information-economy-design.md) and volume 26 §5 (acceptance criteria); first run a three-archetype Mutual Proof long game with "countermeasures on + forgetting 0.005" to get measured months, then decide whether difficulty needs to be restored at the mechanism layer (archetype knobs only touch initial resources/department composition/resource curves; adding random sources is forbidden). Expanding seeds is added coverage and should follow the minimum acceptance in [knowledge/06 §8](../knowledge/06-extending.md) (including `-race` and same-seed parity diff); do not substitute an old fixture that skips gating.
- **Related files**: `archetype_{bedrock,rift,famine}_test.go`, `info_endgame_test.go:250`, `trait_silent_probe_matrix_test.go:183`, [weighted_endings.go](../internal/service/weighted_endings.go).
- **Design docs**: [17 §3.2.1／§8](research/17-information-economy-design.md), [volume 26 whole](research/26-information-route-redesign.md), [ADR-0011](../knowledge/adr/0011-opening-bias-needs-test-retuning.md).

### G4 Aftermath of the four countermeasure tiers

- **Where it is stuck**: the four tiers themselves are closed-loop (trigger→consequence→test ledger), leaving four kinds of tails. ① **Values and assertion strength**: **10 places** of `TODO

## docs/roadmap.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/docs/roadmap.md

# Silo40 roadmap · where the next work starts

> **Shelving point**: main `4e353c6` (2026-11-29 02:22), working tree clean and synced with `origin/main`, 11 `archive/*` tags pushed; full `go test ./... -timeout 40m` green (`internal/service` 540.7s, only one minute of margin before the default 10-minute limit).
> This file has **only one list**: G1–G9, with numbers, order and criteria one-to-one with [HANDOVER.md](HANDOVER.md) section 3—**status details are written only in HANDOVER; this file writes only "where to start"**, and the two documents do not maintain two contradictory tables.
> To know "what already exists" see [HANDOVER §2](HANDOVER.md); to know "which conclusions are old and which green lights are fake" see [HANDOVER §6](HANDOVER.md); for rulings to copy without reopening see [HANDOVER §4](HANDOVER.md); long-term product gaps are maintained only in [KNOWN_GAPS.md](../KNOWN_GAPS.md) and are not repeated here.
> Before starting, read the long-term and hard constraints in [agents.md](../agents.md) and [knowledge/README.md maintenance rule 5](../knowledge/README.md): command and verification failures must be recorded truthfully; **do not create green lights by skipping tests, deleting assertions or silently degrading**.

## 0 One-sentence summary

The mechanics and scripts of the main-line content have all landed on main and are fully green; **what the shelved period owes is not features but evidence**: the acceptance gate is invisible in CI, the mid-term events landed on 11-28 have zero test references, Mutual Proof reachability holds only at the script layer and on fixed seeds, and the three new Silo 1-side lines do not take effect in production. Next work should follow G1→G9 to harden the evidence first, then discuss numeric calibration and onboarding; the pure documentation debt in G9 was cleared on 2026-11-29.

## 1 Work order (G1–G9)

| Order | Item | Why here | Dependency |
| --- | --- | --- | --- |
| G1 | A8 black-box discipline acceptance (red) + A1 no implementation + gate into CI | the only red test on main, and CI cannot see it; lowest cost, blocks all Silo 1-side follow-up | none (A1's comparison depends on G6's new baseline, can split off A8/CI first) |
| G2 | 12 mid-term events × four countermeasure tiers joint-run observation | content landed only on 11-28, zero test references by event id; the later, the harder to attribute | none |
| G3 | Mechanism-layer margin of Mutual Proof line archetype reachability | the three archetypes are currently green at the script layer + fixed seeds, not rerun after countermeasures/black box are enabled | G2 (same long-run ledger) |
| G4 | Aftermath of the four countermeasure tiers (calibration / presentation asymmetry / dead code / white-box test ledger) | the feature is closed-loop but has 10 `TODO(balance)`; the bedrock observation ledger only logs without asserting | G2's long-run fixture is reusable |
| G5 | Production onboarding of the black-box / night-watch / blind-spot three lines | first needs a product ruling, then actions and panels | G1 (only open outward after the discipline acceptance is green) |
| G6 | parity baseline rebuild + ending weight distribution acceptance | the baseline stopped at 11-16, with no comparison assertions; a prerequisite for A1 in G1 | mutually prior/post with G1's A1 |
| G7 | Spillover carrying gap (entity handover carries along; `Attention` accumulation semantics ruled) | delivery side has landed; `Attention` has been ruled "current-month observation reading, no accumulation" (00 ruling 14), leaving entity handover | none |
| G8 | Save chain wrap-up (dead code cleanup + target constant level guard) | the hard cut itself is ruled; what is owed is two small jobs; small change, blocks nobody | none (can be done alongside G1–G7) |
| G9 | ~~Duration-window volume narrative review~~ **cleared (2026-11-29)**: 18 volume rules changed, public scan passed | pure documentation debt closed; criteria and change list in §1 G9 | — |

### G1 A8 black-box discipline acceptance and regularized gating

- **Read first**: [22-silo1-stewardship-design.md §8](research/22-silo1-stewardship-design.md), [HANDOVER §3 G1](HANDOVER.md), [stewardship_acceptance_test.go](../internal/service/stewardship_acceptance_test.go), [silo1_blackbox_test.go](../internal/service/silo1_blackbox_test.go).
- **Do**: decide A8's nature (parameter tuning vs wrong criterion wording). The parameter route recalculates the actual impact of disguised quantities (`q_fc=0.75`／`g_max=0.12`／`τ=15`) on the posterior assignment deviation share per [22-00 ruling 13](research/22-silo1-blackbox-learning/00-index.md) and [22-01 §1.2](research/22-silo1-blackbox-learning/01-dynamics-and-pseudocode.md); the wording route changes the §8 criterion statement. Also expand the AST guard's scan surface from `silo1_blackbox.go` to `blackbox_behavior.go`／`blackbox_channels.go`／`silo1_stewardship.go`／`silo1_blackbox_audit.go`; write `SILO40_STEWARD_ACCEPTANCE=1` into [go.yml](../.github/workflows/go.yml); A8 currently constructs state by directly setting `Theta=0.60` every month—when redoing, drive it through the real action chain.
- **Criteria**: with the gate open, `A2–A9` all green, and both A8's deviation share and average deviation pass; A2–A9 no longer SKIP in the CI job.
- **Forbidden**: loosening the `>0.30`／`<0.05` thresholds to go green.

### G2 Mid-term events × countermeasures joint-run observation

- **Read first**: [20 §7.3](research/20-world-countermeasures-design.md), [25 §13](research/25-v16-test-debt.md), [content guide · cooldown, delay and event ID](research/07-content-authoring-guide/04-cooldown-delay-id.md), [volume 06 §05 validation and regression](research/06-silo40-event-plan/05-validation-and-regression.md).
- **Do**: add a shared monthly observation ledger to the existing rift/bedrock long-run fixtures (the appearance month of the 12 event ids, same-month same-type counts, countermeasure narrative counts, the number of neighbor-silo crises reaching the player via rumor/signal), run 100 months to read the distribution, then decide whether to tighten `once`／`cooldown` (e.g. `procedural_wall.js` current once:true／cooldown:1／month window 46–121) or merge them into a single narrative with source summary. Do not add mechanics or random sources.
- **Criteria**: an assertion fails when "same-month same-type multi-silo repetition" appears; at least one assertion per each of the 12 events is triggered by a real player action (not merely verified loading).

### G3 Mutual Proof line archetype reachability margin

- **Read first**: [17 §3.2.1／§8](research/17-information-economy-design.md), [volume 26 whole](research/26-information-route-redesign.md), [25 §12](research/25-v16-test-debt.md), [ADR-0011](../knowledge/adr/0011-opening-bias-needs-test-retuning.md).
- **Do**: under the new parameters "four countermeasure tiers on + forgetting 0.005 in effect + department coverage no longer relying on freezing", rerun the three-archetype Mutual Proof long game and take measured months; replace the famine Mutual Proof route that verbatim reproduces the silent probe matrix (seed 2404, [archetype_famine_test.go:533-537](../internal/service/archetype_famine_test.go)) with an archetype-unique route; expand seeds per [knowledge/06 §8 minimum acceptance](../knowledge/06-extending.md) (including `-race` and same-seed parity diff; prefer changing parameters over creating files). To add difficulty, touch only archetype knobs (initial resources／department composition／resource curves); adding random sources is forbidden, and same-seed reproduction must be byte-for-byte unchanged.
- **Criteria**: each of the three archetypes reaches Mutual Proof on ≥2 seeds, and double runs on the same seed agree.

### G4 Countermeasure aftermath

- **Read first**: [20 §4／§7／§9](research/20-world-countermeasures-design.md), [ADR-0012](../knowledge/adr/0012-world-countermeasures-read-public-facts-only.md), [ADR-0014](../knowledge/adr/0014-countermeasures-cost-suspicion-org-only.md).
- **Do**: first delete the zero-caller `engine.RelationCooling()` or connect it to a real read path (the real read path is the `relation_cooldown` ctx metric in [engine/mechanics.go:679](../internal/engine/mechanics.go), and [common_actions.js:159](../events/mechanics/common_actions.js) carries a `kind === "PLAYER"` gate); upgrade the pure `t.Logf` countermeasure observation ledger in [archetype_bedrock_test.go:1036-1037](../internal/service/archetype_bedrock_test.go) to an assertion at the same level as rift (`-1=not triggered` should not count as a pass), and turn the manually read first-trigger month table in 25 §13 into a permanent assertion in tests—note §13 has ruled **no parameter tuning**, so do not change values; per [20 §7.3](research/20-world-countermeasures-design.md), fill in the two missing ledger items (failure ending trigger rate; settlement drift for hosts without a fixed clock is recorded only as measured months per the rules, with no assertion); handle "presentation asymmetry"—T1-3 and T3-1b have no story branch in the `runCountermeasureMonth` switch (only T3-2／T2-4 do, [service/countermeasures.go:37-46](../internal/service/countermeasures.go)), so either add a readable ledger or write "not provided" explicitly in volume 20; then separately assess whether to build a countermeasure panel (currently only two lines of omen copy at [LinesPanel.tsx:304-308](../frontend/src/components/LinesPanel.tsx))—building a panel is an addition; first confirm it does not violate [ADR-0012](../knowledge/adr/0012-world-countermeasures-read-public-facts-only.md).
- **Criteria**: the `TODO(balance)` in `countermeasures.go` has measured ranges to support it; the countermeasure distribution assertion enters CI even without `SILO40_*`.

### G5 Three-line production onboarding

- **Read first**: [22-silo1-stewardship-design.md §3／§8](research/22-silo1-stewardship-design.md), [22-00 §5.4](research/22-silo1-blackbox-learning/00-index.md), [22-03 volume](research/22-silo1-blackbox-learning/03-exploration-and-cost.md), [23-00](research/23-it-blindspot-cultivation/00-index.md), [ADR-0015](../knowledge/adr/0015-silo1-blackbox-learning.md)／[ADR-0016](../knowledge/adr/0016-it-blindspot-cultivation.md).
- **Ask first**: should these three lines enter the official release? The production path is off by default and **has no environment variable entry** (the switch is only the game-creation request `silo1_black_box`; the GUI cannot pass it, only `POST /debug/game/create` can). To include: design player-initiated audit actions and parent-only expansion per the 22-03 volume, and add a switch landing point + interface presentation in the opening flow; not include: mark the three lines as "experimental track, off by default" in HANDOVER §2 so players do not think they are playing them.
- **Criteria**: either player-action + interface evidence, or an explicit "off by default" ruling record.

### G6 parity baseline and ending weights

- **Read first**: [knowledge/08 §5](../knowledge/08-determinism-known-issues.md), [references/known-issues.md KI-3](../references/known-issues.md), [12 §7.2／§7.3](research/12-ending-system-design.md).
- **Do**: regenerate the three-silo baseline per the §5 rebuild rules (`SILO40_PARITY_DUMP` with an absolute path, verify SHA after the run), overwrite the fixed name and `git add -f`, and update the file name＋SHA＋baseline commit in [knowledge/08 §5](../knowledge/08-determinism-known-issues.md) and [references/known-issues.md](../references/known-issues.md) in the same change; then add real comparison assertions to [parity_harness_test.go](../internal/service/parity_harness_test.go) (this is G1's A1). Ending weight distribution goes in a separate track, not mixed into the same commit as the baseline.
- **Criteria**: baseline SHA and files land in the same batch, assertion failures are visible; at least one batch of the 8 `TODO(balance)` in [weighted_endings.go:50-106](../internal/service/weighted_endings.go) has same-seed measured readings to reconcile (record readings in a new section of volume 25—volume 12 §7 has only qualitative rules for four subject types, with no acceptance section in the whole piece).

### G7 Spillover carrying gap

- **Read first**: [16 §3.5／§6.4／§6.5](research/16-preparation-outcome-design.md), [ADR-0006](../knowledge/adr/0006-spillover-as-fallback.md), [KNOWN_GAPS §1.2](../KNOWN_GAPS.md).
- **Do**: the "carry along" coupling between entity handover and the escaped group lands in departure settlement ([escape_settlement.go](../internal/service/escape_settlement.go)), not the delivery side. `Silo1State.Attention` has been ruled as "no accumulation" ([00 ruling 14](research/22-silo1-blackbox-learning/00-index.md)): monthly overwrite is by design, the field is only the current month's observation reading, and exposure goes through `Silo1.Exposure` and organization suspicion; do not add accumulation fields or bump the save version.
- **Criteria**: after entity handover lands, not half a field remains; same-seed double runs are still byte-for-byte identical.

### G8 Save chain wrap-up

- **Read first**: [knowledge/07 §2／§3／§8](../knowledge/07-save-compatibility.md), [ADR-0017](../knowledge/adr/0017-no-backward-compat-before-release.md), [save_upgrade.go](../internal/service/save_upgrade.go), [models.go](../internal/model/models.go).
- **Do**: **do not reopen the already-ruled question "should v15→v16→v17 migration steps be added"** (ADR-0017 has ruled: a hard cut before launch is not an obligation). Only two things are owed: ① the tail of the v7–v14 stepwise migration chain is rejected by the v17 gate = dead code; either delete it cleanly and update knowledge/07 §2 and corresponding tests, or leave a comment "serves only debug reproduction"; ② add an assertion-type test for the rule "each step writes its own fixed version and must not directly set `CurrentSaveVersion`" (confirm on site whether existing tests cover level-skipping replacement).
- **Criteria**: the dead chain either disappears or has a justification; level-skipping replacement is blocked by tests.

### G9 Duration-window volume narrative review — ✅ cleared (2026-11-29)

- **Ruling decided, do not reopen**: [ADR-0022](../knowledge/adr/0022-no-duration-window-settle-on-terminal-event.md) has landed in `knowledge/adr/` and entered the [README index](../knowledge/adr/README.md)—no duration window, settlement at the terminal event, 96 months is not a standard window, and no other month count substitutes for it. Before landing, the anchors and constants cited by the draft were checked one by one; all match the current production code (`silo1_destroyed_signal` Y130M1, N9 Y130M1, `pre_fall_choice` code 129/1＋fallback 129/10, `charter_lock_day` code 127/1, `acceptanceMaxMonths = 1200` marked as a dead-loop guard).
- **Done**: the **narrative rules** in `docs/` were fully reviewed—the old HANDOVER/roadmap list said "16 volumes", but a scan of current content found **18 volumes** still premised on "96-month window／standard window／window elapsed" (the original "16" list actually listed 17 including endings 34, plus [research volume 26](research/26-information-route-redesign.md), 18 total), all changed: **research/06 volume [01](research/06-silo40-event-plan/01-time-window-and-game-calendar.md), [volume 18](research/18-time-permeation-design.md), [volume 26](research/26-information-route-redesign.md), endings [08](story/endings/08-cross-lines.md)／[09](story/endings/09-setting-self-check.md)／[10](story/endings/10-chain-foundation.md)／[11](story/endings/11-chain-common-trunk.md)／[14](story/endings/14-chain-time.md)／[22](story/endings/22-chain-cross-arbitration.md)／[25](story/endings/25-information-endgame.md)／[26](story/endings/26-rule-of-law-nodes.md)／[33](story/endings/33-time-nodes.md)／[34](story/endings/34-time-event-spec.md)／[35](story/endings/35-time-endgame.md)、good-endings [00](story/good-endings/00-common.md)／[03](story/good-endings/03-time.md)、[silo40-endings.md](story/silo40-endings.md)、[silo40-good-endings.md](story/silo40-good-endings.md)**. Method: rewrite "window elapsed" uniformly as an event rule such as "apocalypse anchor reached", and replace window-premise references with [ADR-0022](../knowledge/adr/0022-no-duration-window-settle-on-terminal-event.md); mechanic descriptions, values, anchors and relative calendar mappings (Y0＝code 122 … Y8＝code 130) were left untouched, and volume 26's AP/calendar budget months are kept as an "anchor span ledger" with an ADR reference. One untouched note: [volume 06 §05 §5](research/06-silo40-event-plan/05-validation-and-regression.md)'s "96+1 month advance" is a historical execution record of a one-off headless probe in the 11-12 batch, not a normative premise, and is kept per "do not rewrite content incidentally". The old rewrite in tag `archive/docs/duration-window-adr` was not referenced or cherry-picked.
- **Forbidden**: do not change fixed-point arbitration, `acceptanceMaxMonths`, event timestamps or any actual value or settlement timing because of this item; do not use the ruling to move anchors (anchor value review is a separate pending ruling within ADR-0022); do not invent another total month count as a new window.
- **Criteria**: the repository no longer has both "96 months＝standard window" and "another invented total duration" writing styles coexisting—**satisfied**: zero hits for "window elapsed／standard window" under `docs/` (remaining hits are mechanic windows such as "no content window／evacuation window" or negated references), and `python3 scripts/check_public_content.py` passes (707 files, PASS).

## 2 Closed, do not reopen (pointers only; details in HANDOVER and the design volumes)

| Topic | Where the conclusion lives |
| --- | --- |
| Forgetting rate | **0.005/month finalized**, basis and measured table in [ADR-0021](../knowledge/adr/0021-forgetting-rate-adjudication.md); the 0.01 rejected track **has only 11 non-whole patches** (the archive repo has no tags and no full-source snapshot), and the reason for its failure is in the same piece and [HANDOVER §4](HANDOVER.md) |
| Save backward compatibility | [ADR-0017](../knowledge/adr/0017-no-backward-compat-before-release.md): no compatibility obligation before launch; the v15／v16 hard cut is intentional. **Only the two wrap-up jobs in G8 remain**, do not bring up "add migration steps" again |
| Opening variability "archetype × ending-line matrix still red (10 groups)" | Cleared ([25 §12](research/25-v16-test-debt.md)); the two `retune/*` branches are deleted and the tail only exists in tag `archive/feat/ov-matrix-retune` (`5aae3d8`). The remaining real problem is G3 |
| Single-game duration window | **Ruling decided and landed**—[ADR-0022](../knowledge/adr/0022-no-duration-window-settle-on-terminal-event.md): no duration window, settlement at the terminal event; 96 months is not a standard window, nor is any other month count substituted. The code-side constant has been deleted, and `acceptanceMaxMonths = 1200` is a pure dead-loop guard. What remains is only the narrative review of the `docs/` volumes (G9), **not a pending ruling item—do not reopen the criteria discussion**; see [HANDOVER §4 item 5](HANDOVER.md) |
| "Crossing the Ridge" "follow-up relationship between the escaped group and the original posting" "epilogue of the scattered escapees" | Removed by designer ruling, no longer scheduled (reason: at escape the original silo is already destroyed, and those who did not make it must die); criteria in [16 §3.2 ruling 3](research/16-preparation-outcome-design.md), [36 §5／§8](story/endings/36-rebellion-nodes.md), [37 §3](story/endings/37-rebellion-event-spec.md) |
| Second survey／window scarcity | Already landed as content (`3441a26`／`d4432dd`／`884ae0c` in the `b301d88` batch, settled by `4350be0` on 11-29); window scarcity is an established direction, not this round's change; **there is no corresponding ADR**, do not look in `knowledge/adr/` |
| Directions not pursued | Season features, Elo settlement parameters, matching core semantics, writing the squad size/scattered descendants/insider rules from the worldbuilding into mechanics |

## 3 Hygiene work left over from the shelving period (unnumbered, do it along the way that day)

1. ~~4 stashes uncleared~~ **cleared (2026-11-29)**: after opening each one and judging, all were dropped; full export (including untracked) into the backup repo `local-archive/patches/stash-triage-2026-11-29/`. All 4 failed `git apply --check` in both directions against current main (main is 239 commits ahead), so they were checked line by line instead of popped wholesale. Conclusion: `stash@{0}`≡`{1}` is an early rewrite attempt of the G9 documentation debt, not adopted by main (the only reusable clue); the `IsFinishing` mechanic recorded in `stash@{2}` was deleted along with `2fac67e`, leaving only the intrusion archive; the substantive content of `stash@{3}` **is already in HEAD** (the TODO(balance) comments and value forms at `weighted_endings.go:70/76/113` can all be detected), and the rest is only gofmt alignment drift—note this is a pre-existing state of **42 files across the repo**, gofmt is not checked in the gate, and it is not debt unique to that batch of stashes. See the last line of [HANDOVER §6.1](HANDOVER.md).
2. Fix outdated docs along the way: [KNOWN_GAPS.md](../KNOWN_GAPS.md) §1.2 still says "remaining countermeasure tiers to do", [docs/features.md](features.md) stops at 11-16, [knowledge/08 §5](../knowledge/08-determinism-known-issues.md) baseline SHA does not match the actual file, [README.md](../README.md) config table lacks the black-box criteria, [20 §4.3.2 status line](research/20-world-countermeasures-design.md) still says "T3-1b／T2-2／T2-4 to do"—code is authoritative in all cases; check against [HANDOVER §6](HANDOVER.md) before changing.
3. The archive repo `~/Silo40-Backup` (remote `SamuelCheston/Silo40-backup`, main＝`d56b246`) **has only sensitive material and patch archives, zero tags, zero full-source snapshots**—do not expect to roll back 0.01 from there; to reproduce the comparison you can only port manually one by one, rules in [ADR-0021](../knowledge/adr/0021-forgetting-rate-adjudication.md) and the repo's `local-archive/patches/adr-0021-forgetting-0.01-track/README.md`. The archive repo is append-only; force-push is forbidden.
4. This file and [HANDOVE

## docs/research/00-index.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/docs/research/00-index.md

# Silo40 mechanics research index

This directory keeps only abstract mechanics, engineering experience and project implementation material. Documents involving external works follow the principle of "abstract rather than delete": keep the setting structure, numerical relationships and mechanic value, and do not write specific character names, organization names, episode numbers, canonical years or identifiable plot points.

## Worldbuilding and historical mechanics

| File | Content | Use case |
| --- | --- | --- |
| [01-worldbuilding.md](./01-worldbuilding.md) | Bunker structure, floor zoning, department division, resource cycle, outside and cleaning mechanics, relics and memory control, bunker network and termination mechanics, Seed (already split into a subdirectory of the same name; this file is the index) | Worldbuilding settings, event trigger conditions and taboo rules |
| [02-timeline.md](./02-timeline.md) | Novel chronology overview, key spans, adaptation-side stage structure, boundaries of the two chronologies | history events, Great Uprising/reset/fall nodes, the 500-year countdown |
| [03-characters-and-factions.md](./03-characters-and-factions.md) | Department power map, novel character functions, adaptation-side character function slots, hidden-line organizations and faction dynamics | NPC design, faction, department actions and regime change |

## Adaptation and content plan

| File | Content | Use case |
| --- | --- | --- |
| [04-books-vs-show.md](./04-books-vs-show.md) | Structural differences between the original and the adaptation, character function rewrites, differences in handling similar nodes, mechanic-layer differences, reusable increments | Avoid mixing the two settings; identify reusable mechanics |
| [05-game-adaptation-motifs.md](./05-game-adaptation-motifs.md) | Adaptable sequences, event motifs, ending templates and their mapping to existing events (already split into a subdirectory of the same name; this file is the index) | Topic library for new event and ending design |
| [06-silo40-event-plan.md](./06-silo40-event-plan.md) | Silo 40 event list, quantitative calibration, validation regression, cross-adjustment results and pending items (already split into a subdirectory of the same name; this file is the index) | Batch event implementation, numeric calibration and sim comparison |
| [../story/silo40-good-endings.md](../story/silo40-good-endings.md) | The story steps, player choices, endgame scenes and three-line cross-sabotage of "Mutual Proof", "Crossing the Ridge" and "No One Adjudicates" | Good-ending event chain writing, originality boundaries and ending-eligibility narrative connection |
| [../story/silo40-endings.md](../story/silo40-endings.md) | The story steps, slide-in paths, endgame scenes, ten-line cross-sabotage and setting self-check of the two neutral endings "Public Council" and "Rule by Man" and the five failure endings "Deep Closure", "Forgetting", "Fault Line", "Expulsion" and "Silent Silo"; the ten-line event chains (nodes, triggers, branches, guard timeouts, mutual-exclusion arbitration) and the mechanics capability gap list | Neutral and failure ending event chain writing, ending-eligibility narrative connection, setting boundary check and event chain landing order |

## Content implementation and engineering

| File | Content | Use case |
| --- | --- | --- |
| [07-content-authoring-guide.md](./07-content-authoring-guide.md) | Content author handbook: directory grouping, load validation, closed sets of triggers/effects/mutations, cooldown and delay, ideology source of truth, validation flow and historical defects (already split into a subdirectory of the same name; this file is the index) | Consult before adding or modifying content events and mechanic scripts |
| [08-linux-frontend-rendering-perf.md](./08-linux-frontend-rendering-perf.md) | Linux/WebKitGTK rendering performance audit, fix records and re-check criteria | Investigate desktop rendering and animation performance issues |

## Interface and information architecture

| File | Content | Use case |
| --- | --- | --- |
| [09-ui-information-architecture.md](./09-ui-information-architecture.md) | Five action domains, three-level bunker cross-section, contextual Dock, space-action linkage, responsive and performance constraints (already split into a subdirectory of the same name; this file is the index) | Interface information architecture and interaction design |
| [11-information-fragments-design.md](./11-information-fragments-design.md) | Fact/Version/Observation three-layer information model, shared perspective templates, evidence combination, limited LLM surface variants (already split into a subdirectory of the same name; this file is the index) | Information fragments, evidence presentation and text generation boundary design |
| [15-action-exposure-incidental-intel.md](./15-action-exposure-incidental-intel.md) | Persistent/unlock division of actions, nine-department profession-accompanying Observation, existing faction contact and event-gated quest chains | Action exposure, information acquisition and third-party commission design |

## Power and organization mechanics

| File | Content | Use case |
| --- | --- | --- |
| [10-it-control-credibility.md](./10-it-control-credibility.md) | Behind-the-scenes authority, dual-key alliance, handling procedures, tripartite attachment, layered certainty, detection classification and breakable balance target (already split into a subdirectory of the same name; this file is the index) | IT/Judicial/Mayor, information, hidden maintenance and intervention mechanic design |
| [12-ending-system-design.md](./12-ending-system-design.md) | Three victory routes, good/neutral/bad ending spectrum, eligibility gate, mutual-exclusion ordering and four-subject arbitration | Ending naming, ending adjudication and multi-entity weighted design |
| [13-ideology-axes-design.md](./13-ideology-axes-design.md) | Five binary ideology axes, compound family naming, open coalitions, player push and natural drift, TIME eligibility mapping | Ideology system, faction clustering, action influence and ending eligibility design |
| [14-faction-power-design.md](./14-faction-power-design.md) | Breakdown of the star faction mechanics, influence forms without representative institutions, faction generation rules for this work and seven power mounting nodes | Faction generation, satisfaction/resentment measurement, agenda and street pressure design |
| [16-preparation-outcome-design.md](./16-preparation-outcome-design.md) | Readiness ledger for escape and spillover, capacity gate + side settlement conversion, failure and partial-success grading, interface with arbitration and layered landing | Readiness-side input for the escape model and spillover model, design of hazmat suit/supplies/channel readiness states |
| [17-information-economy-design.md](./17-information-economy-design.md) | Quantification and fix of "the player cannot push it" on the Mutual Proof line: constant forgetting, INFORMATION gate re-anchoring the belief layer, AP economy and circulation cost, panic drift direction, with before/after measured comparisons of three strategies | Derivation of information economy values (forgetting coefficient/gate depth/AP recovery/circulation cost) and TODO(balance) summary |
| [18-time-permeation-design.md](./18-time-permeation-design.md) | Time permeation: facts need time to become usable evidence—department-layer permeation maturity, derivation of permeation months, superposition with B/π and forgetting, earliest valid month of each ending, acceptance and fair-retuning criteria for playable-route tests | Solve "one game is too short" (settlement compression, canonical nodes skipped); permeation parameter calibration and test retuning ledger |
| [19-opening-variability-design.md](./19-opening-variability-design.md) | Opening variability: three posting archetypes (Bedrock/Rift/Famine), deterministic number→archetype mapping, gated traits (Silent Probe/Indigenous), chaos boundary and playable-route test retuning ledger | Solve "no difference on restart"; test ledger and reachability derivation before the opening-bias project |
| [20-world-countermeasures-design.md](./20-world-countermeasures-design.md) | The world's countermeasures: how power holders react to information circulation and escape organizations—five-subject motive spectrum, mapping of detection criteria to existing detection quantities, three cost tiers of countermeasures, discipline of presenting through everyday small actions, numeric anchor derivation and test ledger | Design basis and retuning criteria before the countermeasure batch ("countermeasures hide in everyday small actions") lands |
| [21-negotiation-compromise-design.md](./21-negotiation-compromise-design.md) | Negotiation and compromise: weighted random stances of the mayor/rebel/IT triad, consultation re-estimation and last-moment compromise (already split into a subdirectory of the same name; this file is the index) | Negotiation-layer mechanics, stance weights and compromise window design |
| [22-silo1-blackbox-learning/00-index.md](./22-silo1-blackbox-learning/00-index.md) | Silo 1 black-box learning: risk-driven self-preservation of hidden quantities, unimodal execution intensity, posterior belief after Silo 1 binning, observation noise and disguise, exploration cost, naming and decision log (five-volume series) | Design basis for Silo 1-side black-box estimation and risk assignment (ruling 13: fast reaction, slow exposure, main defense on observation disguise) |
| [23-it-blindspot-cultivation/00-index.md](./23-it-blindspot-cultivation/00-index.md) | Below-floor IT blind-spot cultivation: method spectrum (surveillance equipment/report receipt six channels), weighted random decision model and log, accumulation of blind-spot thickness and cultivated bias, slow-accumulation exposure, interface spec for bias injection into the 22 observation pipeline (six-volume series) | Design basis for below-floor IT actively cultivating the Silo 1 observation blind spot (the organized mechanism of the 22 ruling 13 main defense, ADR-0016) |

## Similar mechanics comparison

| File | Content | Use case |
| --- | --- | --- |
| [game-mechanics-breakdown.md](./game-mechanics-breakdown.md) | Breakdown of similar strategy and simulation games' mechanics, distinguishing reference facts from project inference (already split into a subdirectory by game; this file is the index) | Compare core loop, state, time, randomness, consequences and feedback |
| [mechanics-comparison.md](./mechanics-comparison.md) | Cross-mechanic comparison, project status and reusable scope (already split into a subdirectory of the same name; this file is the index) | Cost and fit assessment before starting a new mechanic |

## Usage conventions

1. Current behavior is defined by code, tests and the `references/` project source references; research documents in this directory do not automatically represent the status quo.
2. New content describes only abstract mechanics and original implementation; do not copy characters, specific plots, dialogue or identifiable event chains from external works.
3. Historical baselines must state the applicable code version; old trajectories and old design conclusions must not be applied directly to the current version.
4. The "adaptation side" content of 01–06 keeps only function slots and mechanics, and does not write specific names, organization names, episode numbers or years.
5. Documents marked "already split" are split by topic into multiple small files: the original file name is the index, and the body is in the subdirectory of the same name. When citing a specific chapter, first look up the "original chapter → subfile mapping" table in the index, then go into the subfile; chapter numbers cited with `§` in old text keep their original numbering unchanged.

## docs/research/01-worldbuilding.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/docs/research/01-worldbuilding.md

# Silo worldbuilding research

> Purpose: the setting basis for Silo40's floor functions, resource system, taboo rules and outside-environment events.
> Criteria: this document rewrites specific characters, organizations and plots from external works into neutral mechanic descriptions; it keeps only reusable setting structures and numerical relationships, and does not identify specific works, characters or adapted passages.
> Credibility tags: [Canon-explicit] / [Adaptation-side abstraction] / [Uncertain], with the source noted per item.

This document has been split by topic into multiple small files, one thing per file; this file is only an index, losing no original information and changing only the distribution. The split files are in the [01-worldbuilding/](./01-worldbuilding/) directory.

## Subfile directory

| File | Content |
| --- | --- |
| [01-structure-and-floors.md](./01-worldbuilding/01-structure-and-floors.md) | §1 overall bunker structure, floor function distribution, Cavern and the digger |
| [02-departments-and-power-chain.md](./01-worldbuilding/02-departments-and-power-chain.md) | §2 departments and division of labor, power chain (two abstract models: novel/adaptation) |
| [03-resource-and-energy.md](./01-worldbuilding/03-resource-and-energy.md) | §3 resource cycle and energy |
| [04-outside-and-cleaning.md](./01-worldbuilding/04-outside-and-cleaning.md) | §4 the outside world (appearance and truth) and the cleaning mechanic |
| [05-relics-and-memory-control.md](./01-worldbuilding/05-relics-and-memory-control.md) | §5 the pact and handling manual, relic system, memory drugs, long-term underground living syndrome |
| [06-network-termination-and-seed.md](./01-worldbuilding/06-network-termination-and-seed.md) | §6 bunker network and handling mechanics (command bunker, reset and termination), §7 Seed |

## Original chapter → subfile mapping

| Original chapter | File |
| --- | --- |
| §1 (1.1–1.3) | 01-structure-and-floors.md |
| §2 (2.1–2.3) | 02-departments-and-power-chain.md |
| §3 | 03-resource-and-energy.md |
| §4 (4.1–4.2) | 04-outside-and-cleaning.md |
| §5 (5.1–5.4) | 05-relics-and-memory-control.md |
| §6 (6.1–6.2) + §7 | 06-network-termination-and-seed.md |

## Sources

- Wikipedia: Silo (series) — https://en.wikipedia.org/wiki/Silo_(series)
- The Astromech: Every Known Silo — https://www.theastromech.com/2026/10/every-known-silo-in-hugh-howeys-silo.html
- The Astromech: Silo / Wool Timeline — https://www.theastromech.com/2026/10/silo-wool-timeline-every-key-date-from.html
- The Astromech: Donald Keene character analysis — https://www.theastromech.com/2026/10/donald-keene-architect-sleeper-and-man.html

## docs/research/02-timeline.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/docs/research/02-timeline.md

# Silo timeline research

> Purpose: the basis for history-type events, "Great Uprising/reset/fall" nodes and the 500-year countdown narrative.
> Criteria: the novel chronology keeps CE years; the adaptation side keeps only the stage structure and relative order, and does not write specific years, names or episode numbers, avoiding mixing two timelines.

## 1. Novel chronology (canon-explicit)

Main sources: the novel text; Wikipedia "Silo (series)"; The Astromech "Silo / Wool Timeline" (book-side research, cross-consistent with Wikipedia). [Canon-explicit]

### 1.1 Overview table

| Year | Event | Source (novel part) |
| --- | --- | --- |
| 2049 | New congressman **Donald Keene** (architect by training) is recruited by Senator **Paul Thurman** to design the nominal nuclear-waste disposal facility **CAD-FAC** (Fulton County, Georgia); Donald works with Thurman's daughter **Anna** and friend congressman **Mick Webb**; his wife **Helen** is uneasy; Thurman has Donald memorize the manual **the Order** | Shift (First Shift: Legacy) |
| 2052 | CAD-FAC is completed, and a party national convention is held on top of it; the attack begins, Atlanta is destroyed, and lethal nanomachines are spread over the surface—**World Order Operation Fifty (W.O.O.L., L = Roman numeral 50)**; crowds are driven into the bunkers; Helen mistakenly enters Silo 2; Anna swaps the assignments, and Donald enters Silo 1 with Anna, Thurman and his sister **Charlotte**; all 50 silos are sealed; in Silo 1 men rotate through cryosleep while women stay frozen | Shift (First Shift: Legacy) |
| 2052–2110 | First generation: Helen lives in Silo 2 under the name "Karma Brewer", marries Mick Webb, has two sons, serves as teacher and judge, and dies at 82 | Shift |
| 2110 | Donald's first shift, under the alias **"Troy"** (drugs suppress memory); **Silo 12 fails and is terminated** (signed by Donald); he starts skipping the drugs and memory returns | Shift (First Shift) |
| 2212 | Crisis year: project psychologist **Victor** commits suicide; Thurman wakes Donald and Anna; **Silo 40 leads 11 silos to disconnect and jam the termination signal, and is physically destroyed by Silo 1 (Donald orders the bombing)**; **Silo 18 Great Uprising**: porter **Mission Jones** is drawn in; Donald finds that the core is the old teacher **Mrs. Crowe**, who remembers the old world (immune to the amnesia drug), and she is "removed"; Donald and Thurman choose **reset** rather than termination: records wiped, the whole silo drugged; Donald finds out where Helen is; he puts on a hazmat suit and walks toward Silo 2 to die, and is dragged back | Shift (Second Shift: Order) |
| 2212–2345 | While Donald sleeps, his and Thurman's identities are swapped in the archives (Anna's doing) | Shift |
| 2312 | **Silo 17 falls**: during a rebellion, 16-year-old **Jimmy Parker** is locked by his father (IT senior staff) into the hidden bunker beneath the server room; both parents die; the airlock is opened and Silo 1 closes the silo; Jimmy and his cat Shadow survive alone, and he becomes **Solo** | Shift (Third Shift: Pact) |
| ~2342 | **Allison** (wife of Silo 18 sheriff Holston) discovers the outside view is faked, demands to go out, and dies after cleaning | Wool, part one background |
| 2345 | **Main story**: Holston goes out to clean and dies; Mayor **Jahns** and her deputy **Marnes** go down to recruit the mechanic **Juliette Nichols** as sheriff; **Bernard** (IT head) poisons Marnes's canteen, and Jahns drinks from it by mistake and dies; Bernard becomes acting mayor under the Pact; Juliette's friend **Walker** secretly makes a hazmat suit from quality materials; Juliette refuses to clean and crosses the hill to Silo 17, meeting Solo; the Mechanical uprising is bloodily suppressed by Bernard; Bernard admits killing the mechanic George; **Lukas Kyle** becomes IT head (remote induction by Donald; Lukas does not know who is behind the voice on the line); Donald discovers the truth of the 2052 swap, poisons Anna, and finds the hidden Pact: **only one silo can survive**; Donald wakes the real Thurman, shoots and wounds him, refreezes him, wakes Charlotte, and establishes contact with Silo 18 | Wool + Shift (Third Shift) |
| After 2345 | **Dust**: Juliette becomes mayor and starts the digger toward Silo 17; Donald and Charlotte repair the drone and find green land beyond the hills; Anna's body is found, and Thurman wakes again and retakes Silo 1; Silo 18 riots, and Thurman terminates that silo with nanomachines; **Lukas dies**; about 200 people escape through the tunnel into Silo 17, and **Shirly seals the tunnel**; Darcy covers Charlotte's escape and sacrifices himself; Donald, shot, detonates and **perishes together with Silo 1 and Thurman**; Juliette leads the survivors out of the toxic dust belt and reaches **Seed**: the air is breathable and the ecology has recovered | Dust |
| 2550 | The originally scheduled **E-Day**: the computer algorithm selects the only winning silo to return to the surface, and all others are terminated (the plan is voided with the destruction of Silo 1) | Shift (Third Shift) (as retold by Wikipedia "Silo (series)") |

### 1.2 Key spans (directly quotable in game narrative)

- Sealing → main story: **293 years** (2052→2345).
- Silo 18 reset → main story: **133 years** (2212→2345)—so the Great Uprising survives only as legend.
- Solo's solitary life: **34 years** (2312→2345).
- Total founding plan length: about **500 years** (corresponding to Silo40's 500-year countdown).
- Donald from designing the bunker to blowing up Silo 1: nearly **300 years**.

## 2. Adaptation-side chronology (abstract overview)

The adaptation side uses another chronology and rewrites a large number of prehistory characters and events. To avoid mixing the two chronologies, this section keeps only the stage structure and does not write specific years, names or episode numbers; the reusable value lies in "how the stages connect", not in retelling the plot.

### 2.1 Around the Great Uprising

- The Great Uprising is written as a self-purge led by the local IT head: burning books, wiping servers, drugging the water supply, and pinning the official narrative on the rebels; the ringleader is ruined and his descendants are sentenced to hard labor.
- After that, a public ritual of "commemorating the victory over the rebellion every year" forms: floating lanterns, stair slides, a mayor's speech, and a reenactment of the falsified history.
- In normal times a rebellion occurs about once every 20 years, each ignited by "the memory of the last rebellion".

### 2.2 The eve of the main story

- A sheriff demands to go out because of his wife's death, and dies after cleaning.
- The mayor and her deputy go down to recruit a mechanic, and are poisoned on the way back; the IT head becomes acting mayor under the pact.
- The mechanic refuses to clean, crosses the hill to the neighboring silo, and meets its only adult survivor.
- The Mechanical uprising is suppressed, and the IT head admits killing the mechanic; the systems analyst becomes IT head.
- Inside the command bunker, a final document of "keep only one silo" is found, and it begins to intervene in local politics.

### 2.3 After the main story

- The mechanic becomes mayor and starts the digger to tunnel sideways toward the neighboring silo.
- The command bunker falls into internal strife, and a drone finds green land beyond the toxic zone.
- The neighboring silo riots and is terminated by nanomachines; about 200 people escape through the tunnel into another silo, and the tunnel is sealed.
- The command bunker is detonated, and the survivors walk out of the toxic dust belt and reach Seed.

### 2.4 The prehistory line of bunker construction

- The adaptation side rewrites the construction prehistory as an investigation line of "disaster—bunker construction—memory experiment": the memory of the disaster is technologically erased, the bunker plan is packaged as public works, and memory repair and identity misidentification become long-term hazards.
- Reusable mechanics: **official rewriting of disaster memory**, **cover of public works**, **identity misidentification caused by memory repair**; specific characters and institution names are not kept.

## 3. Boundaries for using the two chronologies

| Event | Novel chronology | Adaptation-side relative chronology | Usage suggestion |
| --- | --- | --- | --- |
| World end/sealing | 2052 | About three centuries before the main story | The game uses the novel anchors |
| Great Uprising (Silo 18) | 2212 | The starting point of the post-uprising chronology | Write only "over a hundred years ago", no specific year |
| Great Uprising to now | 133 years (to 2345) | Over a hundred years before the main story | The basis for "only legend remains" |
| Silo 17 fall | 2312 | Decades before the main story | Write only the relative order |
| Main story | 2345 | Over a hundred years after the Great Uprising | The game does not enter the main story directly |
| 500-year endgame | E-Day 2550, the algorithm selects one silo | Not yet revealed | Keep only the mechanic of "the algorithm selects one silo" |

## Sources

- The Astromech: Silo / Wool Timeline — https://www.theastromech.com/2026/10/silo-wool-timeline-every-key-date-from.html
- Wikipedia: Silo (series) — https://en.wikipedia.org/wiki/Silo_(series)
- The Astromech: Every Known Silo — https://www.theastromech.com/2026/10/every-known-silo-in-hugh-howeys-silo.html
- The Astromech: Donald Keene character analysis — https://www.theastromech.com/2026/10/donald-keene-architect-sleeper-and-man.html

## docs/research/03-characters-and-factions.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/docs/research/03-characters-and-factions.md

# Silo characters and factions research

> Purpose: the setting basis for NPC design, factions (political camps) and department actions (profession actions).
> Criteria: novel characters keep their original names and functions; the adaptation side keeps only "function slots" and faction dynamics, and does not write specific names, organization names or plot sequences.

## 1. Department power map

### 1.1 Novel side (canon-explicit)

```text
Silo 1: Shepherd (Donald / Thurman)
   └─ hidden line (only local silo IT heads contact it; in the heads' eyes the other end is a system, and only a very few realize a person is behind it)
Silo 18 surface order: Mayor (Jahns) → Sheriff (Holston→Juliette)
Silo 18 real power: IT head Bernard (automatically becomes acting mayor after the mayor's death under the Pact)
Down Deep: Mechanical (Knox / Walker / Shirly)—knows "how things turn", systematically kept in the dark
```

- The IT–Mechanical opposition is the novel's main axis: "IT knows what is true and hides it; Mechanical knows how things actually turn and cannot stop testing. Juliette's victory is the mechanics' victory." [Canon-explicit]
- Messages between departments travel by Porters (human transport up the stairs), who have their own subculture and carry messages faster than IT would like. [Canon-explicit]

### 1.2 Adaptation side (function-slot abstraction)

```text
Surface: Mayor (can be deputized, can be sidelined)
      ├─ Sheriff Department (law enforcement and public order)
      └─ Judicial (judges, armed enforcement, contraband confiscation, mine-labor sentencing)
Hidden: IT (archives, surveillance, hidden command channel, water-supply drugging authority)
Bottom: Mechanical + Supply + Medical + Mines + Farms
```

- **Dual law-enforcement checks**: Sheriff and Judicial coexist, with Judicial actually stronger; the judicial system controls contraband, surveillance and the entry point of punishment.
- **Hidden surveillance**: the physical entrance to the silo-wide hidden cameras is behind a secret door in the cleaning-supplies room, guarded for generations by a family of cleaners; surveillance authority can operate independently of formal police power.
- **IT's dual identity**: on the surface a technical department, it actually also holds archives, surveillance, external commands and water-supply drugging authority.
- The above keeps only mechanic slots, bound to no specific names or plots. [Adaptation-side abstraction]

## 2. Novel character cards (canon-explicit)

### Silo 18

| Character | Identity | Function and key role | Source |
| --- | --- | --- | --- |
| Holston (sheriff) | Allison's husband | Investigates the truth of his dead wife and demands to go out; the visor's green view tricks him into cleaning, and after taking off the helmet he sees the real wasteland and dies beside his wife's body | Wool 1 "Holston" |
| Allison | Holston's wife | Discovers the outside image is faked, demands to go out, and dies after cleaning; her discovery is the starting point of the main-line truth | Wool 1 |
| Mayor Ruth Jahns | Elected mayor | Goes down a hundred floors to recruit Juliette; drinks poison by mistake on the way back and dies, triggering a succession crisis | Wool 2 "Proper Gauge" |
| Deputy Marnes | Deputy sheriff | Strongly recommends Juliette; is poisoned and disguised as a suicide | Wool 2–3 |
| Bernard Holland | IT head | Poisons the mayor and deputy → acting mayor; bloodily suppresses the Mechanical uprising; admits killing the mechanic George; after being exposed, is sent outside to die | Wool 3–5 |
| Juliette Nichols | Mechanic→sheriff→mayor | A friend saves her with quality tape; refuses to clean and crosses the hill to Silo 17; after clearing her name and returning, is elected mayor; in Dust starts the digger and leads the group to Seed | Wool 3–5, Dust |
| Lukas Kyle | IT systems analyst | Studies the star map and falls in love with Juliette; condemned to cleaning for denouncing Bernard's atrocities; becomes IT head after exposing Bernard; dies in Silo 18's termination in Dust | Wool 3–5, Dust |
| Walker | Mechanical old master | Secretly swaps in good tape for Juliette; a key minor character who changes history | Wool 4 |
| Knox | Mechanical head | Rallies Supply into the fight with a speech, a turning point in the civil war inside the silo | Wool 4 (secondhand retelling, recommend checking the novel) [Uncertain] |
| Shirly | Mechanical | In Dust seals the tunnel between the two silos, sacrificing herself to hold the rear | Dust |
| Solo (Jimmy Parker) | The only adult survivor of Silo 17 | As a boy witnessed the silo's fall and has lived alone for 34 years; teaches Juliette cross-silo communication; cares for children in Dust | Shift 3, Wool 4–5, Dust |

### Silo 1 / construction prehistory

| Character | Identity | Function and key role | Source |
| --- | --- | --- | --- |
| Donald Keene | Architect/congressman, bunker designer | Deceived into designing a prison; uses the alias Troy during shifts; signs off on killing Silo 12; bombs Silo 40; rebels after discovering the "keep only one silo" endgame; blows up Silo 1 and perishes with it | Shift all three parts, Dust |
| Senator Paul Thurman | Project mastermind | Launches doomsday on "preemptive" logic; extends life with nanomedicine; after waking again terminates Silo 18; dies in the Silo 1 explosion | Shift, Dust |
| Anna Thurman | Thurman's daughter | Swaps Donald's/Mick's assignments; swaps Donald's and her father's identity records; poisoned by Donald | Shift |
| Helen (Karma Brewer) | Donald's wife | Mistakenly enters Silo 2, rebuilds a family with Mick Webb, dies at 82; Donald finds her whole life in the database | Shift |
| Charlotte Keene | Donald's sister, military drone pilot | Woken up; the drone flies out of the toxic zone and photographs blue sky and green land; reunites with the survivors | Shift 3, Dust |
| Victor | Psychologist | Designs the shift psychological architecture; commits suicide after obsessing over the Silo 12 report—"the person who builds the machine cannot live inside the machine" | Shift |
| Erskine | Nanotechnology engineer | Discovers that a hostile force weaponized nanomachines, and is the theoretical driver of the doomsday plan | Shift |
| Darcy | Silo 1 security officer | Sympathizer; shot dead while covering Charlotte's escape | Dust |
| Mission Jones | Silo 18 porter | A participant in the 2212 Great Uprising, memory-wiped into an obedient citizen, hinted to be Allison's ancestor | Shift 2 |
| Mrs. Crowe | Old teacher | Spiritual core of the Great Uprising, immune to the amnesia drug, "removed" | Shift 2 |

## 3. Adaptation-side character function slots (abstract)

The adaptation side renames, merges or expands many characters. What is useful for the game is not specific names but the **function slots**:

| Function slot | Mechanic role | Reusable point |
| --- | --- | --- |
| Surface mayor | Provides formal legitimacy; can be deputized, sidelined or installed as a puppet | Succession crisis, source of legitimacy, faction wooing |
| Sheriff | Entry point of law enforcement; can be planted, coerced or turned by the top | Investigation line, witness protection, enforcement resources |
| Judicial head | The intersection of judges and armed enforcement; controls contraband and punishment | Impeachment, confiscation, mine labor, surveillance authorization |
| IT head | The intersection of archives, surveillance, external commands and water-supply drugging authority | Behind-the-scenes authority, information monopoly, succession struggle |
| Hidden surveillance head | A surveillance network independent of formal police power | Surveillance, informants, information asymmetry |
| Armed enforcement chief | Quelling unrest, arrests, silencing | Suppression, escalation of violence, defection within the system |
| Mechanic/engineer | Holder of how the facility actually runs | Repair rights, countering monopoly, tunnels and the digger |
| Memory keeper | A living carrier of old-world memory | history burden, memory fragments, suppression and awakening |
| Mine-layer head | The intersection of resources and penal labor | Mine labor, contraband circulation, bottom-layer mobilization |
| Supply head | The intersection of rationing and inventory | Supply cutoff, hoarding, black market, faction deals |

These function slots can be mapped to NPCs with any names without changing the mechanics. [Adaptation-side abstraction]

## 4. Hidden-line organizations and hidden mechanics (abstract)

| Organization/mechanic | Nature | Means | Mechanic value |
| --- | --- | --- | --- |
| **Memory preservation network** | Grassroots memory keepers | Preserve old-world memory with forbidden relics; drugged and sterilized-style suppressed | A living carrier of history burden; the harsher the suppression, the stronger the awakening |
| **Hidden surveillance unit** | IT hidden-side monitors | Silo-wide hidden cameras; the monitoring room is behind a secret door in the cleaning room | Information asymmetry, informants, counter-reconnaissance |
| **Armed enforcement unit** | Judicial armed force | Quelling unrest, arrests, silencing | Suppression tool, violence within the system |
| **Hidden command channel** | The local IT's "voice of command" | Appointments, emergency orders, assessing the silo's survival probability | Invisible authority, disenchantment node, precondition for endgame rebellion |
| **Superior handling document** | A superior document carrying the termination mechanism | Specifies termination conditions and execution method | Endgame-level threat, information fragment target |
| **Post-rebellion governing body** | A new governing arrangement after rebellion | The dominant faction installs a puppet mayor | Regime change, legitimacy rebuilding |
| **Outside-silo marginal groups** | Groups outside or on the margins of the silo | Kidnapping, smuggling, intelligence trading | External variables, cross-silo operations |
| **Bunker construction plan** | Public works on the construction-prehistory side | Interwoven with disaster memory and memory experiments | Prehistory investigation line, conspiracy revelation |

All of the above are function abstractions, using no specific organization names, character names or proper nouns. [Adaptation-side abstraction]

## 5. Faction dynamics quick notes (directly mappable to game factions)

1. **The deceived order faction** (IT/Judicial top): legitimacy comes from the creed "it is toxic outside" and the pact; means = surveillance, drugging, framing; weakness = dependence on the hidden command channel, internal division.
2. **The technical truth faction** (Mechanical and old-hard-drive finders): legitimacy comes from "things really do turn"; means = repair rights, tape, broadcasts; weakness = dispersed, unarmed.
3. **The memory-preservation faction** (grassroots memory network and old-history holders): does not seize power, only preserves the "historical baggage"—corresponding to the game's history burden mechanic.
4. **The conscience-within-the-system faction** (defectors in Judicial, IT and Mechanical): turning within the system, the hinge of regime change.
5. **External variables** (the command bunker, cross-silo agents, the construction-prehistory conspiracy line): can at any time escalate the in-silo game into a life-or-death event (the termination mechanism).

## Sources

- Wikipedia: Silo (series) — https://en.wikipedia.org/wiki/Silo_(series)
- The Astromech: Every Known Silo — https://www.theastromech.com/2026/10/every-known-silo-in-hugh-howeys-silo.html
- The Astromech: Silo / Wool Timeline — https://www.theastromech.com/2026/10/silo-wool-timeline-every-key-date-from.html

## docs/research/04-books-vs-show.md

Source: https://github.com/SamuelCheston/Silo40/blob/main/docs/research/04-books-vs-show.md

# Research on mechanic differences between the original and the adaptation

> Purpose: avoid mixing the two settings in copy; identify mechanic increments the adaptation side can lend, and material in the original not yet adapted.
> Criteria: compare only structure and mechanics, do not retell specific plots; the adaptation side's names, organization names, episode numbers and years are never written, and function slots are used throughout.

## 1. Structural differences

| Dimension | Original | Adaptation side | Mechanic impact |
| --- | --- | --- | --- |
| Narrative division | Wool (present tense) → Shift (prequel, three parts) → Dust (endgame) | Main story + prehistory line + endgame, advancing by season | The original suits a "historical baggage" timeline; the adaptation side suits an "investigation line" mystery |
| Chronology | CE 2049–2550 | Its own "post-Great-Uprising" chronology + prehistory line | The two chronologies cannot be mixed; the game uses the original's anchors |
| Protagonist perspective | Dual protagonists: the mechanic and the bunker builder, with the reader knowing the truth before the characters | Single protagonist: the mechanic line dominates, and the builder line becomes an investigation line placed later | Dual protagonists suit a narrative of "truth known, characters not"; a single protagonist suits "layer-by-layer revelation" |
| Truth pacing | The builder line reveals the endgame early | Endgame information is split into investigation nodes across seasons | The game can borrow "fragmentary revelation" without copying the seasonal structure |

## 2. Rewriting of character functions

The adaptation side renames, merges or expands many characters. What matters to mechanic design is "how the function slots change", not the names themselves:

| Original function slot | Adaptation-side treatment | Mechanic impact |
| --- | --- | --- |
| Construction-prehistory protagonist: architect/congressman, alias after shifts | Changed to a politician with an engineering-soldier background, keeping the alias and identity misidentification | The motif "the builder is trapped by his own machine" is kept, but the prehistory investigation line suits game fragments better |
| Protagonist's spouse: the separated wife | Changed to an independent investigator actively pursuing the truth | The spouse turns from "the one being sought" into "a parallel investigator", adding a dual-line narrative |
| Project mastermind: male senator | Changed to a female senator, keeping the daughter as an aide | The power-family structure is kept; gender and position can be swapped |
| Pilot sister: drone pilot | Moved earlier into the prehistory line and given memory erasure | "Memory is unreliable" becomes the core mechanic of the prehistory line |
| Project psychologist: designs the shift psychology architecture then commits suicide | Changed to a memory-science doctor | From "the designer crushed by the plan" to "the inventor and user of memory technology" |
| No corresponding character | Adds a capital sponsor | The original writes the doomsday conspiracy as a state act; the adaptation side adds a capital dimension |
| No corresponding character | Adds a mysterious agent | Provides a cross-season hook for the investigation line |

**Conclusion**: character names and relationships can be replaced wholesale, but the following function slots must be kept—**the bunker builder, the project mastermind, the memory-technology expert, the mechanic protagonist, the IT head, the judicial enforcer, the memory keeper**. Game NPC design should bind to function slots, not to any one version's names.

## 3. Differences in handling similar plot nodes

The table below compares only "how the same function node is handled in the two narratives", and writes no specific names or episode numbers:

| Function node | Original treatment | Adaptation-side treatment | Mechanic difference |
| --- | --- | --- | --- |
| The mayor's death | The IT head poisons the deputy's canteen, and the mayor drinks by mistake | The judicial system's enforcer does it, with the IT head as the structural power behind | From "personal murder" to "systemic violence"; the legitimacy of the succession crisis is more fragile |
| The deputy's death | Disguised as a suicide | Also killed by a judicial enforcer | Silencing within the enforcement system is more direct |
| The mechanic's death | An early-dying mechanic, as the prehistory of the uprising | The protagonist's lover/repair-shop geek, who kills himself to avoid torture | From "background event" to "protagonist's motive", with stronger emotional leverage |
| Green-view broadcast | No corresponding sequence | The rebels hijack the silo-wide screens to play the green view, and witnesses are drugged and memory-wiped | Adds a "truth spreading vs memory control" race mechanic |
| Truth of the Great Uprising | A reset led by the command bunker: remove the immune, drug, wipe records | The local IT head actively burns books, drugs, wipes records, and frames the rebels | From "external handling" to "local self-preservation"; the ringleader's motives are more complex |
| Uprising leader | An old teacher immune to the amnesia drug + a transport worker | No corresponding characters; the memory-preservation line becomes a grassroots network and underground diaries | From "individual leader" to "network and text", better suited to a fragment system |
| IT head's fate | Exposed and sent outside, dying in the airlock flames | Badly wounded → fakes death → hides → public confession, cleaning to death without a hazmat suit | From "executed" to "self-sacrifice", reusable as a "villain publicly goes to die" event |
| After the protagonist returns | Clears her name, is elected mayor, immediately digs the tunnel | Drugged and memory-wiped, installed as a puppet mayor, then recovers her memory | Adds a "memory taken away" middle section, good for political suspense |
| Systems analyst's fate | Dies when the neighboring silo is terminated | Survives and carries out missions toward the neighboring silo | The adaptation side keeps room for a sequel; the game can choose as needed |
| How the neighboring silo falls | Rebellion, the command bunker opens the airlock and closes the silo, a boy hides in the server bunker | Refusing to clean ignites a rebellion, bombs flood the silo, the IT head is killed, and after rushing out of the airlock they are killed by drones and poison | From "closing the silo" to "killed externally after breaking out"; the external threat is more visible |
| Cross-silo communication | Contacts each silo via the neighboring silo's equipment | Isomorphic, adding radio code phrases and evasion of eavesdropping | Communication becomes a mechanic that can be eavesdropped on and faked |

## 4. Mechanic-layer differences

| Mechanic | Original | Adaptation-side abstraction | Mechanic difference |
| --- | --- | --- | --- |
| Voice of command | A real-person command chain (Shepherd) in the command bunker; but each silo's IT thinks it is dealing with a system, and only a very few realize a person is behind it | The "voice of command" in the local IT's secret room, ultimately proven to be a person speaking | From "institutional command" to "disenchantment of invisible authority" |
| Emergency manual | A handling manual inside the command bunker | An emergency manual readable by each silo's IT head + a superior handling document | Information assets go from one layer to two; players can compete for copies |
| Amnesia drug | Command-bunker shift drugs + reset drugging | Can be drugged locally, or silo-wide via the water supply system | The water supply system becomes a mechanic node that can be contested and contaminated |
| Termination mechanism | Remote release of "poison gas" (nanomachines) | A layered transport pipe network: command bunker → hub → each silo, pumping in the poison; key pipe sections can be sealed off | From "invisible remote means" to "a physical network that engineering can counter" |
| Cleaning suit lethality | Inferior heat-seal tape + airlock nanomachine corrosion | Inferior heat-seal tape is isomorphic; airlock flame sterilization | Supply chain and repair rights become part of hidden power |
| 500-year endgame | E-Day 2550: the algorithm selects one silo, the rest are terminated | Not yet revealed, but the direction of "the algorithm selects people" has been introduced | The endgame can be deferred, but the "single winner" mechanic can be seeded early |
| Seed | Explicitly exists; all diggers point to it | Not yet named | The escape facility and digger network can be reused independently |
| Silo 40 | In 2212 leads 11 silos to disconnect and is physically destroyed; survivors scatter | Not mentioned as of the existing adaptation content | This is the project's safest and most valuable original space |

## 5. Mechanic increments the adaptation side can lend

The following keeps only mechanics, not names, characters or plots:

- **Annual commemorative ritual**: reenacts the falsified history through celebration; boosts cohesion short-term, and can be infiltrated by the truth faction long-term.
- **Forbidden relic system**: grading, registration, confiscation and mine-labor punishment of old-world items; can carry information fragments and black-market trading.
- **Long-term underground living syndrome**: environmental disease, official propaganda and enforcement exemption; can serve as a cross lever of panic and legitimacy.
- **Grassroots memory-preservation network**: preserves old-world memory through objects and oral accounts; the harsher the suppression, the stronger the burst at awakening.
- **Hidden surveillance and the secret door in the cleaning room**: surveillance authority independent of formal police power; usable as counter-reconnaissance and informant mechanics.
- **Encrypted archives + decoding book combination**: truth relayed across generations in fragments; suits the game's fragment-collection chain.
- **Underground diaries/first-hand sources**: record the scale of suppression and the number of the dead; usable as hard evidence of the history burden.
- **Post-rebellion governing body**: a new governing arrangement and puppet mayor after a coup; suits regime-change scripts.
- **Construction-prehistory investigation line**: disaster memory erased, public works as cover, memory repair causing identity misidentification.
- **Layered transport pipe network and hub topology**: the termination mechanism can be countered by engineering, but only the corresponding channel can be sealed.

## 6. Original material not yet adapted

The following is content from the novel Dust that the adaptation side has not yet presented, and it **can be prioritized for the game** (to be re-checked after later adaptations air):

1. The digger tunnels sideways through to connect the two silos; the tunnel is the theme of "an act that invites destruction".
2. Silo 18 is terminated by Thurman with nanomachines; about 200 people escape through the tunnel into Silo 17; Shirly seals the tunnel to hold the rear.
3. Donald/Charlotte's drone finds green land beyond the toxic zone ("the world was not destroyed, only walled in").
4. Donald and Juliette probe each other over the radio ("two protagonists meet by voice").
5. Silo 1 civil war: Anna's body is found → Thurman wakes and seizes power → Donald's escape fails → Darcy sacrifices himself → Donald detonates Silo 1.
6. Every digger points to Seed; the survivors trek through the toxic dust belt, find that the world has healed, and reach Seed.
7. The novel's endgame tone: "Donald did not choose a better winner, but removed the only authority with the right to choose."

## Sources

- Wikipedia: Silo (series) — https://en.wikipedia.org/wiki/Silo_(series)
- The Astromech: Every Known Silo — https://www.theastromech.com/2026/10/every-known-silo-in-hugh-howeys-silo.html
- The Astromech: Silo / Wool Timeline — https://www.theastromech.com/2026/10/silo-wool-timeline-every-key-date-from.html