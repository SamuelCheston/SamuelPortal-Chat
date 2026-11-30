---
title: Avalon-Helper documentation
url: https://github.com/CoreMatch/Avalon-Helper/blob/master/docs/LINEAGE-COPYCAT.md
publishedAt: 2026-11-25
summary: Game-engine helper for Avalon: runs the Rusted Warfare engine as a standalone JVM process driven over a stdin/stdout wire protocol.
tags: asm, avalon, engine-bridge, game-engine, game-server, gradle, headless, jvm, kotlin, rusted-warfare, wire-protocol
lang: en
status: canonical
source: github
topic: docs
repo: CoreMatch/Avalon-Helper
branch: master
fetchedAt: 2026-11-30T09:56:02.204Z
---
# Avalon-Helper documentation

> Source: https://github.com/CoreMatch/Avalon-Helper/blob/master/docs/LINEAGE-COPYCAT.md
> Repository: CoreMatch/Avalon-Helper
> Branch: master
> Description: Game-engine helper for Avalon: runs the Rusted Warfare engine as a standalone JVM process driven over a stdin/stdout wire protocol.
> Topics: asm, avalon, engine-bridge, game-engine, game-server, gradle, headless, jvm, kotlin, rusted-warfare, wire-protocol
> Last updated: 2026-11-25
> Fetched at: 2026-11-30T09:56:02.204Z
## docs/LINEAGE-COPYCAT.md

Source: https://github.com/CoreMatch/Avalon-Helper/blob/master/docs/LINEAGE-COPYCAT.md

# Lineage comparison: this repository's copycat audit against upstream RW-HPS

Audit date: 2026-11-07 · read-only analysis (no code changes, no license changes) · reproducible (see §6 and `scripts/lineage-report.sh`)

This document answers one question: **how much code in this repository (Avalon-Helper, formerly an RW-HPS fork) still comes from upstream RW-HPS (original author deng-rui; the personal repository has been deleted) in lineage terms.** The determination is made at file and line level, with the conclusion up front: **this repository is a derivative work of upstream, and is mainly "upstream code as-is + localized modifications"**; the in-house portion is concentrated in the `Helper/` module and a few rewritten files.

---

## 1. Comparison baseline

| Item | Value |
|---|---|
| Upstream baseline | `upstream/master` = the RW-HPS organization repository (`https://github.com/RW-HPS/RW-HPS.git`) master @ **`239a7773`** ("Chinese") |
| Topological fact | `git merge-base master upstream/master` = `239a7773` = upstream HEAD—**the fork point is upstream HEAD**; at fork time the Kotlin tree was byte-for-byte identical to upstream |
| deng-rui personal repository | Deleted by the author; the organization repository baseline is the authoritative baseline (the fork's Kotlin part being fully identical to the organization repository master is guaranteed by the topological fact above) |
| This repository's HEAD (at audit time) | `107778fe` (after the rename surgery; the mechanical rename of package name `net.rwhps.server.*` → `io.github.corematch.avalonhelper.*` does not affect lineage determination; blame traces by content) |

## 2. Determination method

1. **File level**: each `.kt/.java` file in the current tree is reverse-mapped by package name to the upstream path (`io/github/corematch/avalonhelper` → `net/rwhps/server`, `.../asm` → `net/rwhps/asm`), and blob hashes are compared: identical / has a counterpart but modified / no upstream counterpart.
2. **Line level**: `git blame --line-porcelain` attribution by `author-mail`. Upstream identity set: `dr@der.kim`, `deng-rui@*`, `493505110@qq.com`, `zerodegress@outlook.com`, `*@users.noreply.github.com` (upstream contributors); own identity: `me@samuelcheston.com`.
3. **Structural evidence**: file-level hashes and line-level attribution cover each other, without relying on subjective judgment.

## 3. Overall numbers (actual run on 2026-11-07)

- Tracked `.kt/.java` files: 383 (upstream tree 517; repository slimming deleted about 134 upstream files and added 8 in-house files)
- Total lines: **33,122**; upstream-author lines **30,192 (91.2%)**; SamuelCheston lines **2,926 (8.8%)**
- Binned by per-file upstream share: **≥90%: 297 files**; 50–90%: 79 files; 1–50%: 0 files; **0%: 7 files** (bimodal distribution: either basically as-is or purely in-house)
- Byte-for-byte identical to upstream blobs: **3** (`buildSrc/src/main/kotlin/{Data,Utils,Versions}.kt`)

## 4. Per-directory grading

| Directory | Grade | Supporting evidence |
|---|---|---|
| `Server-Core/src` (335 files) | **upstream as-is (modified)** | 94.0% of lines attributed to upstream; 262 of these files have ≥90% upstream share. Modifications are mainly repository slimming deletions, hub surgery wiring and comments |
| `ASM-Framework/src` (37 files) | **upstream as-is (modified)** | 95.2% upstream lines |
| `buildSrc` (3 files) | **upstream as-is (byte-for-byte)** | Fully identical to upstream blobs |
| `Helper/` (4 files, 1,025 lines) | **rewritten/in-house** | 0% upstream lines: `HelperMain.kt` (411 lines, protocol main loop), `GoBridge.kt` (368 lines, engine bridging), `ConnectionAgreement.kt` (226 lines, virtual connection patch class), `HelperEvents.kt` (20 lines) |
| Individual `Server-Core` files | **rewritten/in-house** | `SimpleTimeTask.kt` (113 lines, rewrite replacing upstream TimeTaskQuartz), `NetStaticData.kt` (44 lines, hub surgery rewrite), `LwjglClassProperties.kt` (22 lines) |
| 50–90% bin (79 files) | **upstream as-is (local changes)** | For example `BeanCoreConfig.kt` (79%), `Application.kt` (83%), `Initialization.kt` (66%), `CustomServerSocket.kt` (82%)—changes are deletions/comments/a small amount of new wiring |
| `data/gameData` | upstream assets | game data files (not code), provided with upstream |
| `LICENSE` | upstream original text | AGPL-3.0 original text retained |

> Note: `IProtocolProvider.kt` / `ProtocolProvider.kt` / `FakeProtocolProvider.kt` were renamed from upstream `IRwHps.kt` / `RwHps.kt` / `FakeRwHps.kt`; the file-level mapping falls into "no upstream counterpart" because the file names changed, but line-level blame still traces them to upstream lines—line-level attribution prevails.

## 5. In-house portion list (every line traceable to a SamuelCheston commit)

| File | Lines | Nature |
|---|---|---|
| `Helper/src/main/kotlin/.../helper/HelperMain.kt` | 411 | helper protocol main loop (protocol v2/v2-ext helper side), no upstream counterpart |
| `Helper/src/main/kotlin/.../inject/go/GoBridge.kt` | 368 | engine bridging (reflection handles + all v2-ext operations), no upstream counterpart |
| `Helper/src/main/kotlin/.../net/core/ConnectionAgreement.kt` | 226 | virtual connection patch class (replaces the same-named upstream class at build time), newly written for the helper shape |
| `Helper/src/main/kotlin/.../helper/api/HelperEvents.kt` | 20 | helper event interfaces |
| `Server-Core/.../core/thread/SimpleTimeTask.kt` | 113 | equivalent rewrite of upstream TimeTaskQuartz |
| `Server-Core/.../data/global/NetStaticData.kt` | 44 | hub surgery rewrite (directly assigns the protocol instance) |
| `Server-Core/.../redirections/lwjgl/LwjglClassProperties.kt` | 22 | property-key constant rewrite |

## 6. Reproduction

```bash
# from this repository root (requires the upstream remote: https://github.com/RW-HPS/RW-HPS.git)
bash scripts/lineage-report.sh
# output: file-level three-way classification + line-attribution summary + module-level shares + list of 0%-upstream files
# detail: /tmp/lineage-blame.csv (file,total,upstream,samuel,other)
```

Single-command equivalents:

```bash
git merge-base master upstream/master          # = 239a7773 = upstream HEAD
git blame --line-porcelain master -- <file> | grep '^author-mail' | sort | uniq -c
```

## 7. Conclusion: being a derivative work ≠ risk

- **Determination**: this repository is unquestionably a derivative work of upstream RW-HPS—91.2% of lines directly belong to upstream authors, and 297 files are ≥90% as-is. The in-house 8.8% (the Helper module, etc.) is combined with upstream code into the same program, which does not change the overall characterization.
- **Legal posture**: AGPL-3.0 **allows** derivation (modification and redistribution); the obligations are license copyleft + retaining copyright and license notices + providing source code. Current state of this repository: `LICENSE` is the AGPL original text, 386 source files retain the upstream copyright notice header, and the repository is public—**exactly the compliant posture AGPL requires for derivative works**.
- **Risk lies only in**: denying lineage, stripping license or copyright notices, or closed-source distribution. The current posture is the opposite, so "being a derivative" itself does not create legal risk for this repository.
- Renaming (package name/repository name/artifact name) is an identity change and does not change lineage; this document is the explicit record of that lineage.

## docs/REPO-SLIM.md

Source: https://github.com/CoreMatch/Avalon-Helper/blob/master/docs/REPO-SLIM.md

# REPO-SLIM: repository slimming judged by the Helper compile/run closure (final version)

> Note: this document is the record from the time of slimming; class names have been synced to their current names (the protocol-provider family) per the 2026-11-07 rename. `Go-Server/` here has now moved to a separate repository
> [Avalon](https://github.com/CoreMatch/Avalon) (the Go runtime body).

Dates: 2026-11-04 to 2026-11-05 · baseline: `master` @ `b0fbccfa` (before round one)
Six rounds: round one `89dc0d0a` (conservative tier), round two aggressive tier `0e82df79…a7cddd6c`,
round three IP-locating whole chain `2a096b08…007e1f10`, round four plan A closure continuation + netty exclusion
`589ce2b6…350a00b2`, hub surgery trials `8450dcda`/`a477d340`,
round five relay cluster deletion + hub narrowing `81bbc009…b8815069`,
round six phase-two wrap-up (Initialization slimming + dependency handling + mechanical items)
`8f0e16ef…1f61920a` (this one).

Current repository state: upstream Kotlin retains only one responsibility—**providing the game kernel (Helper) to the Go Server**.
`Go-Server/` references no Kotlin source (it only launches Helper.jar at runtime via `gameHelperPath`), and neither round of slimming changed a single line of Go-Server.

## Determination method (three-way cross-check + runtime measurement)

1. **Gradle module graph**: `:Helper → :Server-Core → { :ASM-Framework, :TimeTaskQuartz(removed) }`.
2. **Source references**: imports (including Java semicolon suffixes/wildcards) + fully qualified class names + same-package type names, with class-level fixpoint.
3. **String/reflection references**: full-text scan of both dotted and slashed class-name forms; additionally, per `HessClassPathProperties`
   (`headlessPath=…plugin.internal.headless.inject`, `fastASMClassPath`, `GameHessPath=com.corrodinggames.rts`),
   the loading chain is retained as a whole by package prefix; `HelperMain` reflection points (the `PluginManage.pluginData` field) are checked separately.
4. **Runtime measurement**: `-Xlog:class+load` on a real match collects actually loaded classes: 230 in round one,
   **224** re-measured after round-two pruning (relay protocol classes and Quartz confirmed no longer loaded).

## Round one (conservative tier, merge `89dc0d0a`)

- Deleted: `Server-All/`, `Java-Doc/`, `UPList/`, 3 module directories; 12 zero-reference files in Server-Core;
  dead CI (Server-All workflow) and 4 dead build notes (`8b5cceb4`/`8db946e5`/`99e0fef2`).
- Failure record: the first attempt deleted 44 files, and `compileJava` failed (`ReliableSocket.java` wildcard import depended on
  `rudp/impl/Timer.kt`, an edge missed by the scan); the whole segment was rolled back, and deletion was redone after switching to conservative rules.

## Round two (aggressive tier, batch commits + four checks per batch)

Four checks = clean clone `./gradlew :Helper:jar` (JDK17) → `go build/vet/test ./...` (49 packages)
→ `TestRealHelperV2Ext` → `TestE2ERealGameToSettlement` (all using the batch's newly built jar, `-count=1`).

| Batch | Commit | Content | Verification |
| --- | --- | --- | --- |
| 1 | `0e82df79` | 5 hub dereferences (`Initialization` resource anchor `Main::class`→`Initialization::class`; `Data.vote` field, `ClientCommands` /vote registration, `GameVersionServer` chat-vote dispatch, `ServerRoom` stopVote), delete `Main.kt` + the whole `command/` chain of 6 files | all green (9.95s/13.00s) |
| 2 | `92b27bea` | Prune `PluginManage→PluginsLoad` (set the init table empty, delete the addPluginClass overload; keep the `pluginData` field and run* methods—HelperMain reflection depends on them), delete `custom/`, `plugin/beta/**` 17 files, `plugin/center`, `PluginsLoad`, `JavaScriptPluginGlobalContext`, `GetVersion`, `moreheadless`, `Server-Core/src/test/**` 24 files, 48 deletions in total | all green (9.29s/12.41s) |
| 3 | `ede1145c` | Prune the 4 relay registrations of `Initialization.loadService` and the `initGetServerData` statistics beacon (relay.der.kim); keep the `ProtocolProvider`/`FakeProtocolProvider`/`GameVersionPacket`/`PacketType` registrations (`CustomServerSocket.run()` obtains `ProtocolProvider` at runtime through the `ProtocolRegistry` fallback, confirmed by class-load logs). **Failure record**: the first edit mistakenly cut off the trailing `init{}` block, causing a helper startup NPE (i18NBundleMap not initialized); it passed after restoring the init block | all green (9.44s/12.92s) |
| 4 | `78ecd98e` | Remove the `TimeTaskQuartz/` module and the org.quartz dependency: add `core/thread/SimpleTimeTask.kt` (a ScheduledExecutorService equivalent, API/semantics aligned with TimeTaskManage), switch `Threads.kt`; also delete `Initialization.loadLib` (its only caller Main.kt was already deleted), `LibraryManager.kt`, `LibraryManagerError.kt`, the settings include and the Dokka entry. **Failure record**: missed deleting `project(":TimeTaskQuartz")` in `Server-Core/build.gradle.kts`, a configuration-time error; passed after adding the deletion | all green (10.62s/13.10s) |
| 5 | `4e7182f4` | Delete `inject/ex/FFA_X.kt`. Triple verification: zero references in the whole repository; `game-lib.jar` strings scan found 0 references by name; 0 loads in real-match class loading (the class is upstream's @DidNotFinish "ONLY Test" experiment whose trigger wiring never existed) | all green (10.30s/13.05s) |
| 6 | `a7cddd6c` | New CI `.github/workflows/helper.yml`: JDK17 build `:Helper:jar` + artifact upload, without introducing a release pipeline | all green (9.75s/12.86s) |

## Retained red lines (untouched)

`Go-Server/` (not a line changed), `Helper/` source, the `Server-Core` headless loading chain
(`GameModularReusableLoadClass`/`GameStartInit`/`HeadlessProxyClass`/`HessMain` chain),
`dependent/redirections/**`, `ASM-Framework/`, `Server-Core/libs/*.jar` (including the closed-source game-lib.jar),
`data/gameData/`, `plugin/internal/headless/**` (the kernel injection chain; the loading chain is copied by package prefix),
`com/corrodinggames/**` engine bridging patches (referenced by GoBridge/LinkGameNet etc.).

## Remaining undecided / minefields (why deletion stopped)

| Area | Runtime fact pinning it | Conclusion |
| --- | --- | --- |
| ~~relay class cluster~~ | **Deleted in round five** (`81bbc009`/`9fcb4e21`): pure static surgery after the trial-two clearing, 9 of 11 files deleted (`RelayServerType.kt` kept because inject live dispatch reaches it), class-load cross-check 0 loads | cleared |
| Rest of `net/` (NetService/NetStaticData/netconnectprotocol.realize etc.) | `CustomServerSocket` (engine bridging) directly constructs `ProtocolProvider` at runtime and directly assigns `NetStaticData.ProtocolProvider` (after round-five batch 3, the `ProtocolRegistry` registry was deleted) → `GameVersionPacket` | real runtime dependency, retained |
| `core/Application.kt` + `core/NetServer.kt` | `Data.kt:123` god-object field `val core = Application()`. Hub trial three analysis: 20 live read sites (admin/settings/serverHessUuid/http), lazy is feasible but the deferral window is ≈0 and it does not unlock deletion | retained; deleting = rewriting 20 read sites + replacing Administration/PluginData/HttpRequestManage, a large rewrite, recommended last or not at all in phase two |
| Unloaded parts of `game/`, `io/`, `util/`, `struct/`, `func/` | Statically referenced by the runtime chains above and by `Data.kt` (god object); same-package references cannot be statically exhausted | conservatively retained; further deletion needs per-class runtime verification. After round five's closure rescan (class-load union seeds), 8 files remained outside the closure, all in conservative areas: `FastIntValueClass` (ASM redirection), `SyncByteArrayChannel`/`DynamicPrintStream` (io), `IntSeq`/`SeqSave`/`LongIntMap`/`IntMap`/`ObjectIntMap` (struct containers; the latter two are zero-reference zero-load classes newly exposed after relay deletion, retained and recorded per area discipline) |
| `resources` (HZK16/ASC16 fonts, libs.zip etc.) | Statically referenced by retained class `Font16` and the engine loading chain | retained (ip2location.7z 7.5M was deleted in round three) |

## Final size comparison

| Metric | Original `b0fbccfa` | After round one `89dc0d0a` | After round three `ed92ff0f` | After round four `5c660dd3` | After round five `baabca44` | Final (round six) | Change (cumulative) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `git archive` bytes | 33,546,240 | 33,495,040 | 25,344,000 | 25,180,160 | 25,077,760 | **25,036,800** | **−8,509,440 B (−25.4%)** |
| Kt/Java lines | 45,599 | 45,028 | 38,847 | 35,628 | 32,972 | **32,666** | **−12,933 lines (−28.4%)** |
| Kt/Java files | 521 | 509 | 446 | 396 | 382 | **380** | **−141 files (−27.1%)** |
| Helper.jar artifact | — (no such artifact) | — | 28,665,640 | 25,338,175 | 25,263,098 | **23,307,355** | **−5,358,285 B (−18.7%)** |
| Gradle modules | 6 | 5 | 4 | 4 | 4 | **4** (Helper/Server-Core/ASM-Framework/buildSrc tools) | −2 (Server-All, Java-Doc, UPList, TimeTaskQuartz removed) |

**Remaining size composition** (why the byte change is small): `data/gameData` 9.7M (required for helper to run),
`Server-Core/libs` 4.2M (closed-source engine jars), `Server-Core/src/main/resources` ≈6.6M
(libs.zip 6.4M engine loading source + fonts/language packs; ip2location.7z 7.5M already deleted), all within the retained red lines;
Go-Server 2.2M untouched. The deletable source portion dropped from 45.6K lines to 35.6K lines, and upstream's "neither fish nor fowl"
release surface (Server-All entry, plugin ecosystem, command system, relay server, CI/docs) has been fully dismantled.

## Round three (2026-11-05): complete removal of the IP-locating feature (author's decision)

The author judged: "just delete what the Go Server does not use"—no empty implementation placeholder, remove the whole chain.

**Why it is safe**: in the Go+helper shape, all connections are established through GoBridge on the loopback address `127.0.0.1`
(HelperMain.openConn), and country-query output is always empty; on the replay-profile side, a whole-repository grep confirms that `IPCount`
is only written and never read (`Event.kt` only serializes the whole `infoObject` into profiles/replay material, with no required deserialization
dependency), so deletion does not affect replay generation or reading. On the Go side this chain has been an empty placeholder since the port
(`internal/util/ip` comment "Q7=C not implemented yet"), and the `IPCount` in the only production landing point `player.InfoObject` has no readers either;
`GetAllRelayIpCountry` is only called by tests.

**Deletion list** (`2a096b08` Kotlin side / `bee634c7` Go side):
- `util/IPCountry.kt`, `resources/ip2location.7z` (7.5M, IP2Location LITE DB5)
- the `net.renfei:ip2location` dependency (build.gradle.kts + maven/Server-Core/implementation.txt)
- the `ipCountry/ipCountryAll` fields and all constructor assignments in both `ConnectionAgreement` copies (Server-Core + Helper patch);
  the `AbstractNetConnect` passthrough property
- the `"IPCount"` field in `PlayerHess.infoObject` and Go `player.InfoObject`
- `RelayRoom.getAllRelayIpCountry` (zero calls) and Go `room.GetAllRelayIpCountry` (tests only)
  plus `IPCountry()` in the `RelayConnect`/player interfaces and 7 test mocks
- `Initialization.loadIpBin` (an empty shell commented out upstream long ago) and `BeanCoreConfig.ipCheckMultiLanguageSupport`
- Go `internal/util/ip/ipcountry.go`, the `agreement.go` field and assignment, and the `connect.go` method

**Verification** (batch's new jar, `-count=1`): clean clone `:Helper:jar` succeeded (artifact 37.5M→**28.7M**,
−8.8M); `go build/vet/test` 49 packages all green; `TestRealHelperV2Ext` PASS 8.63s;
`TestE2ERealGameToSettlement` PASS 11.72s—**normal start and settlement without the IP library**:
two clients + two AIs really enter the room, `结算: 获胜=[AI - Hard] 地图="Crossing Large (10p)"
回放="…[v1.15] (5 Nov 2026 01.19.31).replay" 时长=8s`, and the replay file is generated normally.

Zeroing confirmed: `grep -rn "IPCountry|ip2location|ip2region|net.renfei|ipCountry|IPCount"`
on Server-Core/Helper/Go-Server sources is all empty.

## Round four (2026-11-05): executing plan A—class-level closure continuation + netty packaging exclusion

The decision report (the Java-shell decision document in SamuelPortal-docs) approved "plan A step one". Baseline `ed92ff0f`.

**Determination method (class-level closure, three-way cross-check + runtime seeds)**:
- Seeds = Helper 4 files + runtime class-load log 224 classes (measured after round three) + the `inject/**`
  conservative area 22 files (their static dependencies retained too);
- Edges = imports (including wildcards/members) + full-text FQN (both dotted/slashed forms, covering strings/reflection)
  + same-package type names; comments stripped;
- Conservative rules: unresolved package-level edges retain the whole package (`func`/`util.inline`/`util.file.plugin.value`/
  `rudp.impl`/`game.headless.core`/`netconnectprotocol.internal.server`);
  `com/corrodinggames/**` engine bridging is always retained;
- Result: 351 files inside the closure / 56 outside. The 56 files were manually checked one by one (enumerating referrers,
  cross-checking the runtime list, grepping resources and build scripts, grepping Go-side strings, ServiceLoader registration points,
  live-listener event coverage): **50 files deletable, 6 files in the conservative retained area recorded as skipped**.

**Batch execution** (each batch has four hard checks: clean clone JDK17 `:Helper:jar` → `go build/vet/test`
49 packages → `TestRealHelperV2Ext` → `TestE2ERealGameToSettlement`, with the batch's new jar and `-count=1`):

| Batch | Commit | Content | Verification (V2Ext / E2E) |
| --- | --- | --- | --- |
| A | `589ce2b6` | `Helper/build.gradle.kts` fat-jar packaging excludes `io/netty/**` (build-level, zero source changes). netty entered the package transitively through the 5 Server-Core `api` modules: 2,162 entries / 6,849,149 B uncompressed; runtime class loads 0 hits. jar 28,665,640 → 25,471,228 (**−3,194,412 B**), `unzip -l` netty entries 0 | 8.96s / 11.48s all green |
| B | `bd632f12` | net protocol cluster 5 files / 450 lines: `TypeHttp`/`TypeRelay`/`TypeRelayRebroadcast`/`TypeRemoteControl`/`GameVersionRelayRebroadcast`. Only dead islands referencing each other; ServiceLoader protocol registrations are all explicit (`Initialization.kt:146-151`, `inject/GameEngine.kt:118-119`), and none of the five is registered; relay capability has been taken over by a Go-side implementation | 8.91s / 12.19s all green |
| C | `3730d349` | game/core/data/dependent 15 files / 925 lines: `Event.kt`+`EventGlobal.kt` (legacy from the old standalone-server console; zero instantiation in the whole tree), 5 dead event classes (not handled by live listeners), `GameExternalUnits`/`GameFactoryBuildUnits`/`TeamManage`/`TimeTaskData`/`BeanGithubReleasesApi`/`RCN` (zero references; RCN only a string prefix), `HotLoadClass`/`DynamicByteClassLoader` | 9.61s / 12.21s all green |
| D | `350a00b2` | util 30 files / 1,844 lines + `Sensitive_Thesaurus.txt` (2,156 lines, BadWord.java data): algorithms 4, compression 5, console 2, classload/file/plugin/game/log/alone/annotations etc., all zero-reference or dead islands referencing each other | 9.04s / 12.00s all green |

The E2E settlement evidence is consistent across all four batches: `结算: 获胜=[AI - Hard] 地图="Crossing Large (10p)" … 时长=8s`,
and the replay file is generated normally; entries under `io/github/corematch/avalonhelper` inside the jar went 762 → 695, with all dead classes zeroed.

**This round's numbers**: 50 files / 3,219 lines deleted + 22,424 B of resources; `git archive`
25,344,000 → 25,169,920 (−174,080 B); Helper.jar 28,665,640 → 25,337,804
(−3,327,836 B, of which netty exclusion −3,194,412 B and dead classes −133,424 B).

**Skip list (outside the closure but conservatively retained, for reference during hub-surgery stage)**:

| File | Reason retained |
| --- | --- |
| `dependent/redirections/fast/FastIntValueClass.kt` | ASM redirection retained area (sibling classes are explicitly registered via `LwjglRedirections`; this class has zero registration and zero loads and is theoretically deletable, but per the red line it is untouched) |
| `io/input/SyncByteArrayChannel.kt`, `io/output/DynamicPrintStream.kt` | io serialization retained area (zero references zero loads, untouched per the red line) |
| `struct/list/IntSeq.kt`, `struct/list/SeqSave.kt`, `struct/map/LongIntMap.kt` | struct container retained area (zero references zero loads, untouched per the red line) |
| `core/Application.kt`, `core/NetServer.kt` | inside the closure—pinned by the `Data.kt:123` god-object field initialization, a hub boundary |

**Stop when you reach the hub**: the `Data.kt` god object, the `NetStaticData` relay cluster (`RelayRoom`/
`GameVersionRelay`/`internal/relay`), the `CustomServerSocket→ProtocolRegistry→ProtocolProvider→
GameVersionPacket` runtime chain, Helper/inject/ASM/libs.zip/io/game core/data/gameData
are all untouched. Closure rerun final state: only the 6 conservative-area files above remain outside the closure.

## Hub-surgery feasibility trials (2026-11-05, phase-two pre-research for decision report §C.2)

Three trials, two independent branches, discipline: merge only after four hard checks are all green. Result: **two trials, two passes, two merges,
no rollback**; hub surgery is feasible, but the payoff shape differs from expectation (unlinking is easy; deleting files is still constrained by the static reference surface).

### Trial one (merged): `CustomServerSocket→ProtocolRegistry→ProtocolProvider` fallback chain—**can be unlinked**

- Experiment branch `exp/hub-trial-1`: `8576c0bf` → merge `8450dcda`.
- Original chain: `CustomServerSocket.run()` → `ProtocolRegistry.addProtocolProvider` → ServiceLoader
  looks up `"ServerProtocol"` (**never registered**, always throwing `ImplementedException`) → falls back to `"IProtocolProvider"`
  → reflectively constructs `ProtocolProvider`. An exception-driven deterministic fallback.
- Change: the call site directly constructs `ProtocolProvider(classLoader, ServerProtocol)`, explicitly registered through a newly added
  `ProtocolRegistry.registerProtocolProvider` (same key); the read surfaces `firstServer`/
  `NetStaticData.ProtocolProvider` are unchanged, semantically equivalent.
- Verification: clean clone `:Helper:jar` 13.7s (javap confirms the new method is in the jar); go build/vet/test
  49 packages 22.2s with no FAIL; V2Ext 9.79s; E2E 12.46s `结算: 获胜=[AI - Hard]`.
- **Dead files: 0**. `ProtocolRegistry` did not lose its callers—`NetStaticData.firstServer`
  (the lazy ProtocolProvider provider) and the `NetService` mix branch (`mixProtocolEnable` defaults to false,
  dead at runtime, alive statically) still reference it. The same holds for the kept `"IProtocolProvider"→ProtocolProvider` registration (fallback path static reference).
- Conclusion: the fallback chain can be unlinked with zero risk, but **unlinking itself produces no deletable files**—the payoff is making explicit
  "where the implementation class is decided" for later surgery.

### Trial two (merged): `NetStaticData` relay cluster—**solvable; the relay cluster is proven to be a pure placeholder**

- Branch `exp/hub-trial-2-lazy-relayroom`: `7fb71ac2` → merge `a477d340`.
- Change: `relayRoom` goes from immediate construction in an object field to `by lazy` (SYNCHRONIZED), retaining
  the original semantics of "resetting `closeRoom=false` on every access". Cost = 1 property.
- Verification: clean clone `:Helper:jar` 15.2s; go build/vet/test 49 packages 20.5s with no FAIL;
  V2Ext 8.40s; E2E 12.81s `结算: 获胜=[AI - Hard]`.
- **Runtime evidence** (new jar + `JAVA_TOOL_OPTIONS=-Xlog:class+load`, rerunning E2E,
  `/tmp/exp2-classlog.log` 5,525 lines): `NetStaticData` **0 loads** (even the object itself was
  never initialized), `RelayRoom`/`GameVersionRelay`/`GroupNet` 0 loads; by contrast
  `CustomServerSocket` 4.027s and `ProtocolProvider` 0.49s load normally.
- Answer to the key question: **in the helper shape the relay cluster is a pure placeholder**—the only reachable point
  `GameVersionRe

## docs/Summon.md

Source: https://github.com/CoreMatch/Avalon-Helper/blob/master/docs/Summon.md

# Unit Name
## Summon use

extractor
landFactory
airFactory
seaFactory
commandCenter
turret
antiAirTurret
builder
tank
hoverTank
artillery
helicopter
airShip
gunShip
missileShip
gunBoat
megaTank
laserTank
hovercraft
ladybug
battleShip
tankDestroyer
heavyTank
heavyHoverTank
laserDefence
dropship
tree
repairbay
NukeLaucher
AntiNukeLaucher
mammothTank
experimentalTank
experimentalLandFactory
crystalResource
wall_v
fabricator
attackSubmarine
builderShip
amphibiousJet
supplyDepot
experimentalHoverTank
turret_artillery
turret_flamethrower
fogRevealer
spreadingFire
antiAirTurretT2
turretT2
turretT3

# have no idea (FFA Server)

damagingBorder
zoneMarker
editorOrBuilder
modularSpider
