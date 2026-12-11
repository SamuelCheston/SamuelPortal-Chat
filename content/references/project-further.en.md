---
title: Samuel's projects: further reference
publishedAt: 2026-11-30
summary: Further per-project reference: role, responsibilities and upstream/downstream relationships beyond the stack.
tags: project reference, ADR, knowledge base, wiki, API contracts, roadmap, runbook
lang: en
---

# Samuel's projects: further reference

This is the second layer of the project catalogue. When a project is named directly, one paragraph covers its role, responsibilities and relationships; follow the project links to go deeper into the corresponding repository.

## ha-ui
- Role: source-level design system for the MatchCore desktop toolchain.
- Further: provides Tailwind v4 `--ha-*` tokens, Radix interaction primitives, Lucide icon wrappers and a dark arena style for MatchCoreArena-Client, SamuelClient and the operations panels; it is a private source package, not an npm theme package.
- Links: [README](https://github.com/CoreMatch/ha-ui/blob/main/README.md).

## ha-assets
- Role: shared SVG visual vocabulary for MatchCoreArena-Client and SamuelClient.
- Further: 104 SVGs map to 48 stable IDs covering icons, states, flows, ranks, patterns and brand marks; they follow the host theme through `currentColor` and `--ha-*` variables, with a manifest and a contact sheet.
- Links: [README](https://github.com/SamuelCheston/ha-assets/blob/main/README.md) · [asset manifest](https://github.com/SamuelCheston/ha-assets/blob/main/manifest.json).

## Armorial-WebUI (formerly HRPAuth-WebUI)
- Role: Armorial's bilingual account portal and ecosystem page container.
- Further: provides login, account security, skin management and ecosystem service pages; SDKs are injected at build time rather than loaded at runtime, and a dual-backend configuration connects the identity core and the skin service. The knowledge entry currently lives on the default branch `104`.
- Links: [knowledge](https://github.com/CoreMatch/Armorial-WebUI/tree/104/knowledge) · [README](https://github.com/CoreMatch/Armorial-WebUI/blob/104/README.md).

## Armorial-Core (formerly HRPAuth)
- Role: the ecosystem's Go identity core and OAuth2 authorization center.
- Further: manages accounts, four types of second factor, token lifecycle, service registration and the microservice extension layer; Yggdrasil and skin services have been split out. The knowledge base records architecture, configuration migration, internal validation and single-binary/container deployment.
- Links: [knowledge](https://github.com/CoreMatch/Armorial-Core/tree/main/knowledge) · [README](https://github.com/CoreMatch/Armorial-Core/blob/main/README.md).

## HA-WebUI-SDKHandler
- Role: build-time aggregator for the Armorial front-end SDK.
- Further: polls hosted SDK packages, injects the extensions into the WebUI template, then rebuilds and publishes static artifacts; the knowledge base also records the `npm install` policy deviation and the known boundary that releases are non-atomic and lack rollback.
- Links: [knowledge](https://github.com/CoreMatch/HA-WebUI-SDKHandler/tree/main/knowledge) · [README](https://github.com/CoreMatch/HA-WebUI-SDKHandler/blob/main/README.md).

## HRPAuth-Backend-PHP
- Role: archived PHP-era backend.
- Further: preserves the old MVC skeleton, the Yggdrasil module, API analysis and database schema; it is the dual-channel development/test predecessor of HRPAuth-Legacy. The default branch is `525`, and it no longer represents the current architecture.
- Links: [historical docs](https://github.com/CoreMatch/HRPAuth-Backend-PHP/tree/525/docs) · [README](https://github.com/CoreMatch/HRPAuth-Backend-PHP/blob/525/README.md).

## HRPAuth-Legacy
- Role: frozen historical snapshot of the PHP backend.
- Further: keeps the old `zggdrasilapi` front controller, MySQL schema, entry layout and Vite frontend; the knowledge base frames it as the historical archive from before the Go core, not a reference for current service boundaries.
- Links: [knowledge](https://github.com/CoreMatch/HRPAuth-Legacy/tree/main/knowledge) · [docs](https://github.com/CoreMatch/HRPAuth-Legacy/tree/main/docs).

## HRPAuth-Yggdrasil-API
- Role: Yggdrasil microservice for Minecraft clients.
- Further: split out of the identity core, it handles the standard authentication, session and profile protocols while delegating account validation to Armorial-Core; the knowledge base records the service boundary, game-data ownership, session renewal and the still-running decoupling audit.
- Links: [knowledge](https://github.com/CoreMatch/HRPAuth-Yggdrasil-API/tree/main/knowledge) · [README](https://github.com/CoreMatch/HRPAuth-Yggdrasil-API/blob/main/README.md).

## Scribe
- Role: lazy gateway that migrates old Yggdrasil users to Armorial.
- Further: transparently proxies to the legacy upstream, races the first authentication, then creates a permanent binding and fixes the winning upstream; passwords are never stored, and further operations are blocked until the migration result is known. The roadmap shows M0–M6 complete, with M7 canary rollout and external acceptance still in progress.
- Links: [ADR](https://github.com/CoreMatch/Scribe/blob/main/docs/adr/ADR-0001-lazy-migration.md) · [knowledge](https://github.com/CoreMatch/Scribe/tree/main/docs/knowledge) · [roadmap](https://github.com/CoreMatch/Scribe/blob/main/docs/roadmap.md) · [runbook](https://github.com/CoreMatch/Scribe/blob/main/docs/runbook.md).

## WinnerProxy
- Role: dispatcher for Minecraft session validation and profile requests.
- Further: routes `hasJoined` and profile queries to Armorial or Mojang according to the account source; the knowledge base records the service scope, three-stage validation, upstream drift and legacy dead calls, while the contract entry belongs to MC-Contract.
- Links: [knowledge](https://github.com/CoreMatch/WinnerProxy/tree/main/knowledge) · [README](https://github.com/CoreMatch/WinnerProxy/blob/main/README.md).

## HASkinLib
- Role: skin texture storage and preview service for the HA ecosystem.
- Further: owns the upload pipeline, gallery, file-deletion semantics and its own database migration, validating users through the identity core HTTP API; it has a different responsibility from HASkinProxy and the two do not call each other.
- Links: [knowledge](https://github.com/CoreMatch/HASkinLib/tree/main/knowledge) · [API docs](https://github.com/CoreMatch/HASkinLib/blob/main/docs/skinlib-api.md).

## HASkinProxy
- Role: protocol translation proxy between Yggdrasil and CustomSkinLoader.
- Further: lets CSL clients load skins from a Yggdrasil-compatible authentication service; the project knowledge base notes that the main line is on the default branch `10426`, while `main` is archived, and that it must not be confused with HASkinLib, which owns texture storage.
- Links: [knowledge](https://github.com/CoreMatch/HASkinProxy/tree/10426/knowledge) · [README](https://github.com/CoreMatch/HASkinProxy/blob/10426/README.md).

## SamuelClient
- Role: Wails cross-platform Minecraft launcher.
- Further: manages Vanilla, Fabric and Forge configurations plus the Java environment, and supports offline and Armorial/HRPAuth sign-in; the knowledge base records the HRPAuth login flow, local HTTP boundary, zero contract coverage and a Microsoft sign-in draft.
- Links: [knowledge](https://github.com/CoreMatch/SamuelClient/tree/main/knowledge) · [README](https://github.com/CoreMatch/SamuelClient/blob/main/README.md).

## HRPAuth-Velocity (formerly HRPAuth-Spigot)
- Role: identity registration, claim and management plugin for the Velocity proxy.
- Further: although it keeps the `HRPAuth` name, its target runtime is Velocity; management and binding operations are relayed through the Yggdrasil API, and service-to-service authentication uses OAuth2 client credentials.
- Links: [knowledge](https://github.com/CoreMatch/HRPAuth-Velocity/tree/main/knowledge) · [README](https://github.com/CoreMatch/HRPAuth-Velocity/blob/main/README.md).

## PHP-zggdrasil-mock
- Role: early PHP Yggdrasil mock service.
- Further: shipped with MySQL demo data for historical integration testing; its responsibility has been replaced by the Go HRPAuth-Yggdrasil-API. The knowledge base states that it is archive-only and not a protocol authority.
- Links: [knowledge](https://github.com/CoreMatch/PHP-zggdrasil-mock/tree/main/knowledge) · [README](https://github.com/CoreMatch/PHP-zggdrasil-mock/blob/main/README.md).

## PHP-yggdrasil-api-debugger
- Role: archived Yggdrasil API debugging workbench.
- Further: sends requests and shows raw responses through a single-page form and the `proxy.php` relay; the knowledge base records that its endpoint coverage has drifted from the current contract and that its embedded analysis describes the old PHP monolith.
- Links: [knowledge](https://github.com/CoreMatch/PHP-yggdrasil-api-debugger/tree/main/knowledge) · [README](https://github.com/CoreMatch/PHP-yggdrasil-api-debugger/blob/main/README.md).

## Avalon
- Role: Go dedicated server runtime for Rusted Warfare.
- Further: owns the gateway, rooms, console and protocol networking, and delegates game simulation to an external JVM Helper subprocess with crash isolation; it also provides a signed plugin system. The README states that it is an unofficial server and that real matches depend on Helper.
- Links: [Helper protocol](https://github.com/CoreMatch/Avalon/blob/main/docs/HELPER-PROTOCOL.md) · [operations](https://github.com/CoreMatch/Avalon/blob/main/docs/OPERATIONS.md) · [plugin docs](https://github.com/CoreMatch/Avalon/tree/main/docs/plugins).

## Avalon-Helper
- Role: Kotlin JVM game-simulation companion process for Avalon.
- Further: drives the RW engine through a strict v4 handshake over a stdin/stdout JSON wire protocol, separates protocol output from engine logs and retains ASM engine loading; it is not a standalone server. The current default branch is `master`.
- Links: [README](https://github.com/CoreMatch/Avalon-Helper/blob/master/README.md) · [lineage](https://github.com/CoreMatch/Avalon-Helper/blob/master/docs/LINEAGE-COPYCAT.md).

## Cascade
- Role: edge reverse proxy for Rusted Warfare group servers.
- Further: routes across multiple backends by exact room code, longest prefix and a default rule, validates Armorial-bound JWTs, supports cleartext and mTLS transport, and hides backend addresses through `/rooms` and `/goto`; eight knowledge documents and a signed plugin system exist, while the README states that production validation has not been obtained.
- Links: [knowledge](https://github.com/CoreMatch/Cascade/tree/main/knowledge) · [plugin docs](https://github.com/CoreMatch/Cascade/tree/main/docs/plugins).

## MCA-Cascade
- Role: allocation-decision integration between Cascade and MatchCoreArena.
- Further: a standard-library-only Go client and routing-decision library that queries group allocation with an OPS Bearer token and produces testable pure decisions; it includes stubs and scenario scripts, but the repository description still marks it as scaffolding rather than a deployable Cascade plugin.
- Links: [README](https://github.com/CoreMatch/MCA-Cascade/blob/main/README.md) · [integration](https://github.com/CoreMatch/MCA-Cascade/tree/main/integration).

## RW-Mod-Injector
- Role: Linux Java agent that assembles declared mods before a player enters a Rusted Warfare room.
- Further: provides SHA-256 and size checks, strict ZIP path protection, pre-assembly snapshot restore and `/inj` hot reload; the README states that it does not bypass anti-cheat, that integrity checks do not authenticate the publisher, and that Cascade delivery has not been production-validated.
- Links: [knowledge](https://github.com/CoreMatch/RW-Mod-Injector/tree/main/knowledge) · [deployment](https://github.com/CoreMatch/RW-Mod-Injector/blob/main/deployment.md) · [development](https://github.com/CoreMatch/RW-Mod-Injector/blob/main/development.md).

## MatchCoreArena-Server
- Role: Go matchmaking and settlement core for MatchCoreArena.
- Further: handles queues, weighted Elo, seasonal ranks, idempotent result reporting, group allocation and room reservation; MySQL is the authority and Redis is only a cache, while the identity core is the main outbound dependency. The knowledge base covers rating, reporting, allocation-proxy routing and multi-stage deployment.
- Links: [knowledge](https://github.com/CoreMatch/MatchCoreArena-Server/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCoreArena-Server/blob/main/README.md).

## BedwarsRel-MCA
- Role: BedwarsRel fork targeting MatchCoreArena.
- Further: adds asynchronous result snapshots, a reporting ledger, backoff retries, dead-letter capped replay and allocation-guided room entry, currently supporting Minecraft 1.8/1.12; game mechanics stay inherited from upstream while MatchCore extensions own the result data flow. The default branch is `master`.
- Links: [knowledge](https://github.com/CoreMatch/BedwarsRel-MCA/tree/master/knowledge) · [README](https://github.com/CoreMatch/BedwarsRel-MCA/blob/master/README.md).

## MatchCoreArena-Client
- Role: player-facing Wails desktop client for MatchCoreArena.
- Further: uses a Go backend and a React frontend to connect to Arena Server for queueing, match history, rank and friends; the client only reads and displays ratings, never calculates them or writes match data, and hands the player to SamuelClient after a group is formed.
- Links: [knowledge](https://github.com/CoreMatch/MatchCoreArena-Client/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCoreArena-Client/blob/main/README.md).

## MatchCoreArena-VelocityGate
- Role: Velocity plugin that routes grouped players.
- Further: queries the MatchCoreArena allocation once per player session, sends grouped players to their registered backend, and distinguishes no allocation, service unavailable and query failure with a fallback to the lobby; it is an allocation router, not a load balancer, and the README states that real-client production validation has not been done.
- Links: [README](https://github.com/CoreMatch/MatchCoreArena-VelocityGate/blob/main/README.md) · [Simplified Chinese README](https://github.com/CoreMatch/MatchCoreArena-VelocityGate/blob/main/README.zh-CN.md).

## MC-Contract (formerly HA-Contract)
- Role: cross-service contract center for the HA/Armorial ecosystem.
- Further: maintains versioned OpenAPI, unified responses, error codes, anchor conventions and drift-check scripts for Avalon, Cascade, Cupbearer, Grail, HASkinLib, MatchCoreArena, Yggdrasil and other services; each repository's knowledge base treats it as the authority on external behaviour.
- Links: [API README](https://github.com/CoreMatch/MC-Contract/blob/main/docs/api/README.md) · [OpenAPI directory](https://github.com/CoreMatch/MC-Contract/tree/main/docs/api/openapi) · [error codes](https://github.com/CoreMatch/MC-Contract/blob/main/docs/api/error-codes.md).

## Tinyvisor
- Role: lightweight single-binary service supervision panel.
- Further: manages scripts and daemons with restart policies, WebSocket live logs, a TUI and PIN-paired web access; Cupbearer's bare-metal orchestrator can use it as the target machine's process manager. The repository has no formal root README, so `docs` is the main design material.
- Links: [orchestrator integration](https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/orchestrator-integration.md) · [PIN design](https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/pairing_pin_design.md) · [key rotation](https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/api-key-rotation.md).

## MatchCoreArena-MaintenanceView
- Role: desktop operations console for MatchCoreArena.
- Further: built with Wails v2, React and MUI, it provides match reporting, queue and allocation views, leaderboards, Elo simulation, configuration backup and restore, and live metrics; operations go through upstream maintenance/OPS proxy endpoints, and external behaviour follows MC-Contract.
- Links: [knowledge](https://github.com/CoreMatch/MatchCoreArena-MaintenanceView/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCoreArena-MaintenanceView/blob/main/README.md).

## BS2HA
- Role: one-off offline migration CLI from BlessingSkin to HRPAuth/Armorial.
- Further: converts an old database dump and textures into dual-baseline SQL with TUI guidance, SHA1/RSA texture signatures and auditable output; the README notes that the tool still works, but the long-term migration path is now Scribe.
- Links: [knowledge](https://github.com/CoreMatch/BS2HA/tree/main/knowledge) · [design](https://github.com/CoreMatch/BS2HA/blob/main/docs/design.md) · [README](https://github.com/CoreMatch/BS2HA/blob/main/README.md).

## BlessingSkin (external reference)
- Role: independent Minecraft skin-site project, not a component of the Armorial ecosystem.
- Further: when comparing the two, describe BlessingSkin's role and features from its own public repository; do not treat the BS2HA migration relationship as BlessingSkin's product boundary.
- Links: [official repository](https://github.com/bs-community/blessing-skin-server) · [README](https://github.com/bs-community/blessing-skin-server/blob/main/README.md).

## Cupbearer (formerly HA-Services-Deployer)
- Role: artifact deployment orchestration backend for the HA ecosystem.
- Further: serves a version manifest and artifacts, and orchestrates bare-metal download → symlink switch → restart → health check → rollback through Tinyvisor, with containers rolling back by digest; the knowledge base states that the server does not verify sha256 and other security boundaries, while external contracts are managed by MC-Contract.
- Links: [knowledge](https://github.com/CoreMatch/Cupbearer/tree/main/knowledge) · [README](https://github.com/CoreMatch/Cupbearer/blob/main/README.md).

## Cupbearer-WebUI (formerly HA-Services-MaintenanceView)
- Role: browser operations console host for Cupbearer.
- Further: provides the seven-step initialization wizard, preflight, deployment, rollback and status views; credentials stay on the server, configuration responses are redacted and the design is fail-closed. The knowledge base states that the project is still WIP, carries no production traffic and has no RBAC.
- Links: [knowledge](https://github.com/CoreMatch/Cupbearer-WebUI/tree/main/knowledge) · [README](https://github.com/CoreMatch/Cupbearer-WebUI/blob/main/README.md).

## Grail
- Role: signed artifact distribution upstream for the HA ecosystem.
- Further: uses content addressing and Ed25519 signatures, supports `ci`, `candidate` and `release` channels, pull-only tiered mirrors, yank and deprecation; the local container chain has passed end-to-end verification, but the README states that no public node exists and production behaviour is unverified.
- Links: [knowledge](https://github.com/CoreMatch/Grail/tree/main/knowledge) · [README](https://github.com/CoreMatch/Grail/blob/main/README.md) · [Grail contract](https://github.com/CoreMatch/MC-Contract/blob/main/docs/api/openapi/grail.yaml).

## SamuelClient-releaser
- Role: signed OTA publish and rollback service for SamuelClient.
- Further: a Cloudflare Worker reads the stable manifest and platform artifacts from R2, while scripts handle signing, publishing, rollback and key management; the repository has no formal README or knowledge base, so the source, `wrangler.jsonc` and scripts are the current material.
- Links: [source](https://github.com/CoreMatch/SamuelClient-releaser/tree/main/src) · [publish script](https://github.com/CoreMatch/SamuelClient-releaser/blob/main/scripts/publish.ts) · [rollback script](https://github.com/CoreMatch/SamuelClient-releaser/blob/main/scripts/rollback.ts) · [Wrangler config](https://github.com/CoreMatch/SamuelClient-releaser/blob/main/wrangler.jsonc).

## SamuelWiki
- Role: the most complete VitePress bilingual knowledge base in the HA ecosystem.
- Further: organises guide, reference, FAQ, changelog, deploy, about and project topics across HRPAuth, the Yggdrasil API, WebUI, HASkinLib, WinnerProxy, MatchCoreArena and SamuelClient; it is suited to cross-project architecture, deployment and usage questions.
- Links: [docs directory](https://github.com/SamuelCheston/SamuelWiki/tree/main/docs) · [reference index](https://github.com/SamuelCheston/SamuelWiki/blob/main/docs/reference/index.md).

## SamuelPortal-Classic (formerly SamuelPortal)
- Role: Astro + TypeScript predecessor personal portal and blog.
- Further: contains about, projects and writing pages, with the project list concentrated in `src/projects.ts` and CI checking page links; the README is thin, so the site structure needs the source to be understood. That list once lagged behind GitHub, and the current portal reference follows repository activity instead.
- Links: [README](https://github.com/SamuelCheston/SamuelPortal-Classic/blob/main/README.md) · [project list source](https://github.com/SamuelCheston/SamuelPortal-Classic/blob/main/src/projects.ts).

## SamuelPortal-Chat
- Role: Next.js AI chat entrance for the current personal portal.
- Further: answers portfolio and ecosystem questions in the first person, with local reference retrieval, fixed skills, a bilingual switch and browser-local history; this file and the project catalogue are its local content references.
- Links: [content references](https://github.com/SamuelCheston/SamuelPortal-Chat/tree/main/content/references) · [fixed skill](https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/content/skills/portal-fixed/SKILL.md) · [retrieval source](https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/lib/retrieval.ts).

## MatchCore-Portal
- Role: Astro bilingual product portal for the MatchCore ecosystem.
- Further: provides a two-page landing for `mcnb.dev` that routes visitors to external services and documentation; the knowledge directory records the static-stack choice, bilingual routing, the division of work with SamuelPortal and the manual deployment convention as numbered ADRs.
- Links: [knowledge](https://github.com/CoreMatch/MatchCore-Portal/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCore-Portal/blob/main/README.md).

## SamuelCheston
- Role: GitHub profile and identity profile repository.
- Further: the README keeps only a short self-introduction and the MatchCore author identity; its value is a single place for identity and licensing notes, and it holds no extra architecture or project documentation.
- Links: [README](https://github.com/SamuelCheston/SamuelCheston/blob/main/README.md).

## HRPAuth-Wiki
- Role: independently maintained bilingual historical wiki of the authentication ecosystem under the `CoreMatch` organisation.
- Further: provides architecture and concept material around HRPAuth, HASkinProxy and WinnerProxy; the knowledge base notes that its content predates the service split and that parts of the historical narrative have been superseded by SamuelWiki and MC-Contract. Current API behaviour follows MC-Contract and the corresponding service repositories.
- Links: [knowledge](https://github.com/CoreMatch/HRPAuth-Wiki/tree/main/knowledge) · [HRPAuth architecture](https://github.com/CoreMatch/HRPAuth-Wiki/blob/main/HRPAuth/architecture.md).

## AccessibilitiesCore
- Role: archived accessibility capability service skeleton.
- Further: a minimal Go + Gin implementation with only the root route and `/healthz`, listening on 8080; it is an early experiment skeleton, not an active accessibility platform, and provides no deployed service.
- Links: [README](https://github.com/SamuelCheston/AccessibilitiesCore/blob/main/README.md).

## Sexual-Repression-Calculator
- Role: fork of a psychological-scale self-assessment web app.
- Further: built with React/TypeScript and rsbuild, with a 39-question quick test and a 117-question full test; data is processed locally in the browser and the Cloudflare Pages deployment configuration is retained. This is a fork of an upstream project.
- Links: [README](https://github.com/SamuelCheston/Sexual-Repression-Calculator/blob/main/README.md).

## Silo40
- Role: silo-survival strategy game built on the Silo40 simulation engine.
- Further: Wails v2, a Go authoritative simulation, a React UI, SQLite and a goja event layer form a layered architecture; knowledge and ADRs record design decisions, while docs/research, story, features and roadmap cover the world view, endings and implementation status. It is the most thoroughly documented game project.
- Links: [knowledge](https://github.com/SamuelCheston/Silo40/tree/main/knowledge) · [ADR](https://github.com/SamuelCheston/Silo40/tree/main/knowledge/adr) · [roadmap](https://github.com/SamuelCheston/Silo40/blob/main/docs/roadmap.md) · [features](https://github.com/SamuelCheston/Silo40/blob/main/docs/features.md) · [ending test coverage](https://github.com/SamuelCheston/Silo40/blob/main/docs/HANDOVER.md).

## MartialArtSchool
- Role: theme-swappable strategy game framework evolved on the Silo40 engine.
- Further: `gameTheme` configuration controls theme copy, and the first instance is a martial arts school; the repository keeps a compatibility layer for Silo40 domain naming, most capabilities outside the theme layer are inherited from Silo40, and there are no formal docs or ADRs yet, only events documentation.
- Links: [README](https://github.com/SamuelCheston/MartialArtSchool/blob/main/README.md) · [events docs](https://github.com/SamuelCheston/MartialArtSchool/tree/main/events).

## Ending count and acceptance coverage

Silo40 has ten ending lines: five positive endings and five failure endings. Each of the ten was exercised by a headless fixed-seed acceptance run.
