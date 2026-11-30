---
title: Samuel's projects: per-project notes
publishedAt: 2026-11-30
summary: English source notes for each project: role, stack where confirmed, problem solved, notable details, status and links.
tags: project notes, portfolio, stack, status
lang: en
---

# Samuel's projects: per-project notes

This page collects my 43 projects and works, from identity, the Minecraft skin site and Rusted Warfare servers to matchmaking and rating, deployment and release, portals and documentation, and simulation games. Related services live in one ecosystem, while independent tools and early experiments stay separate; renamed projects keep their old names. Each entry below is the per-project layer of that catalogue.

## Project map
- Identity and Minecraft: Armorial-Core and Armorial-WebUI form the account and OAuth2 layer; HA-WebUI-SDKHandler assembles service pages at build time; HRPAuth-Yggdrasil-API, HASkinLib, HASkinProxy and WinnerProxy cover Minecraft authentication, textures, CustomSkinLoader and mixed session checks; Scribe and BS2HA handle account migration; HRPAuth-Velocity binds in-game identities; SamuelClient is the launcher.
- Rusted Warfare and matchmaking: Avalon and Avalon-Helper run servers and the JVM simulation; Cascade and RW-Mod-Injector handle edge routing and room mods; MatchCoreArena-Server, MatchCoreArena-Client, MatchCoreArena-VelocityGate, BedwarsRel-MCA and MatchCoreArena-MaintenanceView cover queues, rating, reporting, routing and operations; MCA-Cascade links Cascade to allocation decisions.
- Contracts, deployment and release: MC-Contract defines external APIs; Cupbearer, Cupbearer-WebUI and Tinyvisor deploy and supervise services; Grail distributes signed artifacts; SamuelClient-releaser publishes and rolls back client updates.
- Portals and documentation: SamuelWiki and HRPAuth-Wiki hold the documentation; SamuelPortal-Classic, SamuelPortal-Chat and MatchCore-Portal are the three portals; SamuelCheston is the identity and licensing profile.
- Simulation games and experiments: Silo40 is the simulation engine and game; MartialArtSchool is its first theme instance; AccessibilitiesCore and Sexual-Repression-Calculator are standalone projects.

## Complete project list

ha-ui, ha-assets, Armorial-WebUI, Armorial-Core, HA-WebUI-SDKHandler, HRPAuth-Backend-PHP, HRPAuth-Legacy, HRPAuth-Yggdrasil-API, Scribe, WinnerProxy, HASkinLib, HASkinProxy, SamuelClient, HRPAuth-Velocity, PHP-zggdrasil-mock, PHP-yggdrasil-api-debugger, Avalon, Avalon-Helper, Cascade, MCA-Cascade, RW-Mod-Injector, MatchCoreArena-Server, BedwarsRel-MCA, MatchCoreArena-Client, MatchCoreArena-VelocityGate, MC-Contract, Tinyvisor, MatchCoreArena-MaintenanceView, BS2HA, Cupbearer, Cupbearer-WebUI, Grail, SamuelClient-releaser, SamuelWiki, SamuelPortal-Classic, SamuelPortal-Chat, MatchCore-Portal, SamuelCheston, HRPAuth-Wiki, AccessibilitiesCore, Sexual-Repression-Calculator, Silo40, MartialArtSchool

## ha-ui (design system)
- Role: source-level design system for the MatchCore desktop toolchain.
- Stack: Tailwind v4 with `--ha-*` design tokens, Radix interaction primitives and Lucide icon wrappers.
- Problem: keep MatchCoreArena-Client, SamuelClient and operations panels on one visual and interaction language with a dark arena style.
- Notable: it is a private source package, not an npm theme package, so consumers use the tokens and components directly.
- Status: current shared design system for the MatchCore desktop tools.
- Links: [README](https://github.com/CoreMatch/ha-ui/blob/main/README.md).

## ha-assets (visual assets)
- Role: shared SVG visual vocabulary for MatchCoreArena-Client and SamuelClient.
- Stack: SVG assets themed through `currentColor` and `--ha-*` variables, with a manifest and a browser contact sheet.
- Problem: give both clients consistent icons, states, flows, ranks, patterns and brand marks without redrawing them per app.
- Notable: 104 SVGs are mapped to 48 stable IDs.
- Status: current shared asset library for both clients.
- Links: [README](https://github.com/SamuelCheston/ha-assets/blob/main/README.md) · [manifest](https://github.com/SamuelCheston/ha-assets/blob/main/manifest.json).

## Armorial-WebUI (account portal)
- Role: bilingual Armorial account portal and ecosystem page host, formerly HRPAuth-WebUI.
- Stack: React; service SDKs are injected at build time rather than loaded at runtime; a dual-backend configuration connects the identity core and the skin service.
- Problem: give one place for login, account security, skin management and ecosystem service pages.
- Notable: the current knowledge entry sits on branch `104`.
- Status: current account UI of the identity chain.
- Links: [knowledge](https://github.com/CoreMatch/Armorial-WebUI/tree/104/knowledge) · [README](https://github.com/CoreMatch/Armorial-WebUI/blob/104/README.md).

## Armorial-Core (identity core)
- Role: Go identity and OAuth2 authorization core of the ecosystem, formerly HRPAuth.
- Stack: Go.
- Problem: own accounts, second-factor authentication, token lifecycles, service registration and the microservice extension layer for connected services.
- Notable: four kinds of second factors, with WebAuthn, TOTP and email verification among them; a versioned configuration schema with a migration chain; single-binary and container deployment; Yggdrasil and skin capabilities have been split out into their own services.
- Status: current, renamed from HRPAuth on 2026-11-25.
- Links: [knowledge](https://github.com/CoreMatch/Armorial-Core/tree/main/knowledge) · [README](https://github.com/CoreMatch/Armorial-Core/blob/main/README.md).

## HA-WebUI-SDKHandler (front-end SDK aggregator)
- Role: build-time aggregator that collects ecosystem service SDKs and injects them into the main web interface.
- Problem: mount per-service pages in Armorial-WebUI without runtime SDK loading.
- Notable: it polls hosted SDK packages, injects extensions into the WebUI template, and rebuilds and publishes the static output.
- Status: current build tool; documented boundaries include an `npm install` policy deviation and a publish step that is not atomic and has no rollback.
- Links: [knowledge](https://github.com/CoreMatch/HA-WebUI-SDKHandler/tree/main/knowledge) · [README](https://github.com/CoreMatch/HA-WebUI-SDKHandler/blob/main/README.md).

## HRPAuth-Backend-PHP (archived PHP backend)
- Role: archived PHP-era backend.
- Stack: PHP MVC skeleton with a Yggdrasil module.
- Problem: historical reference for the old API surface, database layout and interface analysis.
- Status: archived; default branch `525`; it is not the current architecture.
- Links: [docs](https://github.com/CoreMatch/HRPAuth-Backend-PHP/tree/525/docs) · [README](https://github.com/CoreMatch/HRPAuth-Backend-PHP/blob/525/README.md).

## HRPAuth-Legacy (frozen PHP monolith)
- Role: frozen snapshot of the PHP monolith published under the original HRPAuth name.
- Stack: PHP entry layout, MySQL schema and a Vite frontend.
- Problem: preserve the pre-Go history as an archive rather than a service boundary reference.
- Status: frozen; not suitable as a description of the current architecture.
- Links: [knowledge](https://github.com/CoreMatch/HRPAuth-Legacy/tree/main/knowledge) · [docs](https://github.com/CoreMatch/HRPAuth-Legacy/tree/main/docs).

## HRPAuth-Yggdrasil-API (Yggdrasil service)
- Role: standalone Yggdrasil microservice for Minecraft clients.
- Problem: provide standard Yggdrasil authentication, session and profile endpoints separately from the identity core.
- Notable: account validation is delegated to Armorial-Core; the knowledge notes cover the service boundary, game-data ownership, session renewal and an ongoing decoupling audit.
- Status: current Minecraft authentication service.
- Links: [knowledge](https://github.com/CoreMatch/HRPAuth-Yggdrasil-API/tree/main/knowledge) · [README](https://github.com/CoreMatch/HRPAuth-Yggdrasil-API/blob/main/README.md).

## Scribe (lazy account migration)
- Role: lazy migration gateway that moves legacy Yggdrasil users to Armorial.
- Stack: Go, Redis and SQLite.
- Problem: migrate old accounts without forcing users to reset passwords or switch upstreams by hand.
- Notable: it proxies transparently to the old upstream; on first authentication it races the upstreams, establishes a permanent binding and fixes the winning upstream; passwords are never stored; further operations are blocked until the migration result is known.
- Status: roadmap shows M0–M6 core work complete; M7 canary rollout and external acceptance are still in progress.
- Links: [ADR](https://github.com/CoreMatch/Scribe/blob/main/docs/adr/ADR-0001-lazy-migration.md) · [knowledge](https://github.com/CoreMatch/Scribe/tree/main/docs/knowledge) · [roadmap](https://github.com/CoreMatch/Scribe/blob/main/docs/roadmap.md) · [runbook](https://github.com/CoreMatch/Scribe/blob/main/docs/runbook.md).

## WinnerProxy (session dispatcher)
- Role: Minecraft session-validation and profile request dispatcher.
- Problem: serve account bases that mix Armorial accounts and Mojang accounts.
- Notable: it routes `hasJoined` and profile queries to Armorial or Mojang by account origin; the knowledge notes record three-stage verification, upstream drift and leftover dead calls; its contract entry lives in MC-Contract.
- Status: current service.
- Links: [knowledge](https://github.com/CoreMatch/WinnerProxy/tree/main/knowledge) · [README](https://github.com/CoreMatch/WinnerProxy/blob/main/README.md).

## HASkinLib (skin storage)
- Role: skin texture storage and preview service for the HA ecosystem.
- Problem: handle skin uploads, a texture gallery, deletion semantics and texture storage for the skin site.
- Notable: it owns its upload pipeline and database migration, validates users through the identity core HTTP API, and shares texture files with the Yggdrasil service at the deployment layer instead of calling it over HTTP.
- Status: current skin service.
- Links: [knowledge](https://github.com/CoreMatch/HASkinLib/tree/main/knowledge) · [API](https://github.com/CoreMatch/HASkinLib/blob/main/docs/skinlib-api.md).

## HASkinProxy (CustomSkinLoader proxy)
- Role: protocol-conversion proxy between Yggdrasil and CustomSkinLoader.
- Problem: let CustomSkinLoader clients load skins from a Yggdrasil-compatible authentication service.
- Notable: the mainline is on branch `10426` and `main` is archived; it is not the texture store — HASkinLib handles storage and the two do not call each other.
- Status: current for CustomSkinLoader use.
- Links: [knowledge](https://github.com/CoreMatch/HASkinProxy/tree/10426/knowledge) · [README](https://github.com/CoreMatch/HASkinProxy/blob/10426/README.md).

## SamuelClient (Minecraft launcher)
- Role: cross-platform Minecraft launcher built with Wails.
- Problem: manage Vanilla, Fabric and Forge configurations and Java environments, and sign in with Armorial/HRPAuth or an offline account.
- Notable: the knowledge notes cover the HRPAuth login flow, the local HTTP boundary, zero contract coverage and a Microsoft login draft.
- Status: current launcher.
- Links: [knowledge](https://github.com/CoreMatch/SamuelClient/tree/main/knowledge) · [README](https://github.com/CoreMatch/SamuelClient/blob/main/README.md).

## HRPAuth-Velocity (in-game binding)
- Role: Velocity-proxy plugin for in-game identity registration, claiming and management, formerly HRPAuth-Spigot.
- Problem: bind a game identity to a platform account.
- Notable: although it keeps the HRPAuth name, its runtime target is Velocity; management and binding operations are relayed through the Yggdrasil API, and service-to-service authentication uses OAuth2 client credentials.
- Status: current.
- Links: [knowledge](https://github.com/CoreMatch/HRPAuth-Velocity/tree/main/knowledge) · [README](https://github.com/CoreMatch/HRPAuth-Velocity/blob/main/README.md).

## PHP-zggdrasil-mock (archived mock)
- Role: early PHP Yggdrasil mock service with MySQL demo data.
- Problem: support historical integration testing.
- Status: archived; superseded by the Go Yggdrasil API; not an authority for the current protocol.
- Links: [knowledge](https://github.com/CoreMatch/PHP-zggdrasil-mock/tree/main/knowledge) · [README](https://github.com/CoreMatch/PHP-zggdrasil-mock/blob/main/README.md).

## PHP-yggdrasil-api-debugger (archived workbench)
- Role: archived Yggdrasil API debugging workbench.
- Stack: a single-page form plus a `proxy.php` relay that sends requests and shows raw responses.
- Problem: inspect Yggdrasil protocol behaviour during early development.
- Status: archived; its endpoint coverage has drifted from the current contract, and its embedded analysis describes the old PHP monolith.
- Links: [knowledge](https://github.com/CoreMatch/PHP-yggdrasil-api-debugger/tree/main/knowledge) · [README](https://github.com/CoreMatch/PHP-yggdrasil-api-debugger/blob/main/README.md).

## Avalon (Rusted Warfare server)
- Role: Go dedicated server runtime for Rusted Warfare.
- Stack: Go, with the game simulation delegated to an external JVM helper and a signed plugin system.
- Problem: own the gateway, rooms, console and protocol networking for Rusted Warfare.
- Notable: the Helper subprocess runs the simulation with crash isolation; the README states it is an unofficial server and real matches depend on the Helper.
- Status: current server runtime.
- Links: [helper protocol](https://github.com/CoreMatch/Avalon/blob/main/docs/HELPER-PROTOCOL.md) · [operations](https://github.com/CoreMatch/Avalon/blob/main/docs/OPERATIONS.md) · [plugins](https://github.com/CoreMatch/Avalon/tree/main/docs/plugins).

## Avalon-Helper (JVM simulation)
- Role: Kotlin JVM companion process that runs the Rusted Warfare simulation for Avalon.
- Stack: Kotlin/JVM with ASM engine loading.
- Problem: run the game engine while Avalon keeps networking, rooms and plugins.
- Notable: a strict v4 handshake over a stdin/stdout JSON line protocol; protocol output and engine logs are separated; it is not a standalone server; default branch is `master`.
- Status: current companion process.
- Links: [README](https://github.com/CoreMatch/Avalon-Helper/blob/master/README.md) · [lineage](https://github.com/CoreMatch/Avalon-Helper/blob/master/docs/LINEAGE-COPYCAT.md).

## Cascade (edge proxy)
- Role: edge reverse proxy for Rusted Warfare group servers.
- Problem: route clients to the right backend by room code while hiding backend addresses.
- Notable: exact room-code, longest-prefix and default routing rules; validates an Armorial-bound JWT; supports plaintext and mTLS transport; `/rooms` and `/goto` avoid exposing backends; signed plugin system; eight knowledge notes exist.
- Status: the README states it has not yet been validated in production.
- Links: [knowledge](https://github.com/CoreMatch/Cascade/tree/main/knowledge) · [plugins](https://github.com/CoreMatch/Cascade/tree/main/docs/plugins).

## MCA-Cascade (allocation integration)
- Role: allocation-decision integration between Cascade and MatchCoreArena.
- Stack: Go standard library only.
- Problem: query grouped allocation with an OPS Bearer token and turn the result into routing decisions.
- Notable: the client and routing decisions are pure functions and are covered by a stub and scenario scripts.
- Status: still described as repository scaffolding; it is not a directly deployable Cascade plugin.
- Links: [README](https://github.com/CoreMatch/MCA-Cascade/blob/main/README.md) · [integration](https://github.com/CoreMatch/MCA-Cascade/tree/main/integration).

## RW-Mod-Injector (room mods)
- Role: Linux Java agent that assembles declared mods before a player joins a Rusted Warfare room.
- Stack: Java agent.
- Problem: deliver room-declared mods with integrity checks before joining.
- Notable: SHA-256 and size verification, strict ZIP path protection, snapshot restore before assembly and `/inj` hot reload; it does not bypass anti-cheat, and its integrity check does not authenticate the publisher.
- Status: Cascade delivery has not been validated in production.
- Links: [knowledge](https://github.com/CoreMatch/RW-Mod-Injector/tree/main/knowledge) · [deployment](https://github.com/CoreMatch/RW-Mod-Injector/blob/main/deployment.md) · [development](https://github.com/CoreMatch/RW-Mod-Injector/blob/main/development.md).

## MatchCoreArena-Server (matchmaking core)
- Role: Go matchmaking and settlement core for MatchCoreArena.
- Stack: Go, MySQL as the authority and Redis as a cache.
- Problem: run queues, weighted Elo, seasonal ranks, idempotent match-result reporting, group allocation and room reservation.
- Notable: Armorial is the main outbound dependency; the knowledge covers rating, reporting, the allocation proxy route and multi-stage deployment.
- Status: current core service.
- Links: [knowledge](https://github.com/CoreMatch/MatchCoreArena-Server/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCoreArena-Server/blob/main/README.md).

## BedwarsRel-MCA (match reporting)
- Role: BedwarsRel fork that reports finished matches to the matchmaking service.
- Stack: BedwarsRel fork supporting Minecraft 1.8 and 1.12.
- Problem: turn finished games into rating-service reports and guide allocated players into the right game.
- Notable: asynchronous result snapshots, a reporting ledger, backoff retry, dead-letter limits with replay, and allocation-guided joining; game mechanics are inherited from upstream and the MatchCore extension owns the result data flow.
- Status: current; default branch `master`.
- Links: [knowledge](https://github.com/CoreMatch/BedwarsRel-MCA/tree/master/knowledge) · [README](https://github.com/CoreMatch/BedwarsRel-MCA/blob/master/README.md).

## MatchCoreArena-Client (player client)
- Role: player-facing MatchCoreArena desktop client.
- Stack: Wails with a Go backend and a React frontend.
- Problem: let players queue, view match history, rank and friends.
- Notable: the client only reads and displays ratings; it does not calculate scores or write match data, and hands players to SamuelClient after a group is formed.
- Status: current client.
- Links: [knowledge](https://github.com/CoreMatch/MatchCoreArena-Client/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCoreArena-Client/blob/main/README.md).

## MatchCoreArena-VelocityGate (allocation router)
- Role: Velocity plugin that routes grouped players to their registered backend game server.
- Problem: send a queued Minecraft player to the server reserved for their group, with a lobby fallback.
- Notable: one allocation query per player session; it distinguishes no allocation, service unavailable and query failure before falling back to the lobby; it is an allocation router, not a load balancer.
- Status: the README states it has not been validated with real clients in production.
- Links: [README](https://github.com/CoreMatch/MatchCoreArena-VelocityGate/blob/main/README.md) · [Chinese README](https://github.com/CoreMatch/MatchCoreArena-VelocityGate/blob/main/README.zh-CN.md).

## MC-Contract (API contracts)
- Role: cross-service contract centre for the HA/Armorial ecosystem, formerly HA-Contract.
- Stack: versioned OpenAPI, unified response envelopes, error codes, anchor conventions and drift-check scripts.
- Problem: give one external-behaviour authority across Avalon, Cascade, Cupbearer, Grail, HASkinLib, MatchCoreArena and Yggdrasil.
- Notable: it is a contract repository, not a running service; service repositories treat it as the authority for external behaviour.
- Status: current.
- Links: [API README](https://github.com/CoreMatch/MC-Contract/blob/main/docs/api/README.md) · [OpenAPI](https://github.com/CoreMatch/MC-Contract/tree/main/docs/api/openapi) · [error codes](https://github.com/CoreMatch/MC-Contract/blob/main/docs/api/error-codes.md).

## Tinyvisor (process supervisor)
- Role: lightweight single-binary control panel for scripts and daemons.
- Stack: Go backend with an embedded web frontend, shipped as one binary.
- Problem: start, stop and supervise long-running scripts with restart policies, live logs and remote access.
- Notable: WebSocket log streaming, a TUI, PIN-paired web access, and use as the target-machine process manager by Cupbearer's bare-metal orchestrator; the repository has no formal root README and its `docs/` folder is the main design material.
- Status: current tool.
- Links: [orchestrator integration](https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/orchestrator-integration.md) · [PIN design](https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/pairing_pin_design.md) · [key rotation](https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/api-key-rotation.md).

## MatchCoreArena-MaintenanceView (ops console)
- Role: desktop operations console for MatchCoreArena.
- Stack: Wails v2, React and MUI.
- Problem: report matches, inspect queues and allocations, view leaderboards, simulate Elo, back up and restore configuration, and watch live metrics.
- Notable: operations go through upstream maintenance/OPS proxy endpoints, and external behaviour follows MC-Contract.
- Status: current operations tool.
- Links: [knowledge](https://github.com/CoreMatch/MatchCoreArena-MaintenanceView/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCoreArena-MaintenanceView/blob/main/README.md).

## BS2HA (one-off migration)
- Role: one-off offline migration CLI from BlessingSkin to HRPAuth/Armorial.
- Problem: convert a legacy database dump and textures into dual-baseline SQL.
- Notable: TUI guidance, SHA1/RSA texture signatures and auditable output; it still works, but the long-term migration path is now Scribe.
- Status: maintained as a legacy migration tool.
- Links: [knowledge](https://github.com/CoreMatch/BS2HA/tree/main/knowledge) · [design](https://github.com/CoreMatch/BS2HA/blob/main/docs/design.md) · [README](https://github.com/CoreMatch/BS2HA/blob/main/README.md).

## BlessingSkin (external reference)
- Role: independent Minecraft skin-site project; it is not part of the Armorial ecosystem.
- Problem: its own description is a web application that brings custom skins back to offline Minecraft servers.
- Notable: its README documents multiple languages and a plugin system; BS2HA imports data from it, and Scribe is the recommended long-term account migration path.
- Status: external upstream with its own project boundary; compare it using its own public repository, not through BS2HA's migration role.
- Links: [official repository](https://github.com/bs-community/blessing-skin-server) · [README](https://github.com/bs-community/blessing-skin-server/blob/main/README.md).

## Cupbearer (deployment backend)
- Role: artifact deployment orchestration backend for HA services, formerly HA-Services-Deployer.
- Problem: deploy service versions with a manifest, health checks and rollback.
- Notable: on bare metal it drives download, symlink switch, restart, health check and rollback through Tinyvisor; containers roll back by digest; the server does not verify sha256, which is a documented security boundary; external contracts live in MC-Contract.
- Status: current deployment backend.
- Links: [knowledge](https://github.com/CoreMatch/Cupbearer/tree/main/knowledge) · [README](https://github.com/CoreMatch/Cupbearer/blob/main/README.md).

## Cupbearer-WebUI (deployment console)
- Role: browser operations console hosted in front of Cupbearer, formerly HA-Services-MaintenanceView.
- Problem: initialize services, run preflight checks, deploy, roll back and inspect status from a browser.
- Notable: a seven-step initialization wizard, server-side credentials, redacted configuration responses and fail-closed behaviour.
- Status: work in progress; it does not currently orchestrate production traffic and has no RBAC.
- Links: [knowledge](https://github.com/CoreMatch/Cupbearer-WebUI/tree/main/knowledge) · [README](https://github.com/CoreMatch/Cupbearer-WebUI/blob/main/README.md).

## Grail (artifact distribution)
- Role: signed artifact distribution upstream for the HA ecosystem.
- Problem: deliver versioned artifacts with content addressing, signatures and staged channels.
- Notable: Ed25519 signatures, content addressing, `ci`/`candidate`/`release` channels, pull-only tiered mirrors, yank and deprecation; the local container chain has passed end-to-end verification.
- Status: no public node exists yet, and production behaviour is unverified.
- Links: [knowledge](https://github.com/CoreMatch/Grail/tree/main/knowledge) · [README](https://github.com/CoreMatch/Grail/blob/main/README.md) · [contract](https://github.com/CoreMatch/MC-Contract/blob/main/docs/api/openapi/grail.yaml).

## SamuelClient-releaser (client OTA)
- Role: signed OTA publishing and rollback service for SamuelClient.
- Stack: TypeScript, Cloudflare Workers and R2.
- Problem: publish signed client updates and roll back a bad release.
- Notable: the Worker reads a stable manifest and platform artifacts from R2, while scripts sign, publish, roll back and manage keys; the repository has no formal README or knowledge base, so source, `wrangler.jsonc` and scripts are the current material.
- Status: current service.
- Links: [source](https://github.com/CoreMatch/SamuelClient-releaser/tree/main/src) · [publish](https://github.com/CoreMatch/SamuelClient-releaser/blob/main/scripts/publish.ts) · [rollback](https://github.com/CoreMatch/SamuelClient-releaser/blob/main/scripts/rollback.ts) · [Wrangler config](https://github.com/CoreMatch/SamuelClient-releaser/blob/main/wrangler.jsonc).

## SamuelWiki (knowledge base)
- Role: the most complete bilingual knowledge base in the HA ecosystem.
- Stack: VitePress.
- Problem: document cross-project architecture, deployment and usage in one place.
- Notable: it organises guide, reference, FAQ, changelog, deploy, about and project topics, and covers HRPAuth, Yggdrasil API, WebUI, HASkinLib, WinnerProxy, MatchCoreArena and SamuelClient.
- Status: current documentation.
- Links: [docs](https://github.com/SamuelCheston/SamuelWiki/tree/main/docs) · [reference index](https://github.com/SamuelCheston/SamuelWiki/blob/main/docs/reference/index.md).

## SamuelPortal-Classic (previous portal)
- Role: previous personal portal and blog, originally SamuelPortal.
- Stack: Astro and TypeScript.
- Problem: provide about, projects and writing pages before the current chat portal.
- Notable: the project list lives in `src/projects.ts`, CI checks page links, the README is thin, and the list once lagged behind GitHub.
- Status: predecessor portal.
- Links: [README](https://github.com/SamuelCheston/SamuelPortal-Classic/blob/main/README.md) · [project list](https://github.com/SamuelCheston/SamuelPortal-Classic/blob/main/src/projects.ts).

## SamuelPortal-Chat (current portal)
- Role: the current personal portal and AI chat entrance.
- Stack: Next.js, React and TypeScript.
- Problem: answer project, ecosystem and history questions from local reference notes in Samuel's first-person voice.
- Notable: local reference retrieval, a fixed skill, Simplified Chinese and English UI, browser-local conversation history, and optional retrieval of public documentation from an allowlist; this repository is that portal.
- Status: current.
- Links: [references](https://github.com/SamuelCheston/SamuelPortal-Chat/tree/main/content/references) · [fixed skill](https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/content/skills/portal-fixed/SKILL.md) · [retrieval source](https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/lib/retrieval.ts).

## MatchCore-Portal (ecosystem portal)
- Role: bilingual Astro product portal for the wider MatchCore ecosystem.
- Stack: Astro.
- Problem: provide a two-page landing entry on `mcnb.dev` that routes visitors to services and documentation.
- Notable: its knowledge folder uses numbered ADRs to record the static stack choice, bilingual routing, the division of labour with SamuelPortal and the manual deployment policy.
- Status: current portal.
- Links: [knowledge](https://github.com/CoreMatch/MatchCore-Portal/tree/main/knowledge) · [README](https://github.com/CoreMatch/MatchCore-Portal/blob/main/README.md).

## SamuelCheston (identity profile)
- Role: GitHub profile and identity/licensing repository.
- Problem: present Samuel's identity and MatchCore authorship in one place.
- Notable: the README keeps only a short introduction and the MatchCore authorship; there are no architecture or project documents.
- Status: light profile page.
- Links: [README](https://github.com/SamuelCheston/SamuelCheston/blob/main/README.md).

## HRPAuth-Wiki (historical wiki)
- Role: independently maintained bilingual historical wiki for the authentication ecosystem.
- Problem: explain architecture and concepts around HRPAuth, HASkinProxy and WinnerProxy.
- Notable: its content predates the service split, and parts of its history have been superseded by SamuelWiki and MC-Contract; current API behaviour follows MC-Contract and the service repositories.
- Status: historical documentation.
- Links: [knowledge](https://github.com/CoreMatch/HRPAuth-Wiki/tree/main/knowledge) · [HRPAuth architecture](https://github.com/CoreMatch/HRPAuth-Wiki/blob/main/HRPAuth/architecture.md).

## AccessibilitiesCore (archived skeleton)
- Role: archived accessibility service skeleton.
- Stack: Go with Gin.
- Problem: an early experiment around accessibility capabilities.
- Notable: the minimal implementation only has a root route and `/healthz`, listening on port 8080.
- Status: archived; it is not a deployed accessibility platform.
- Links: [README](https://github.com/SamuelCheston/AccessibilitiesCore/blob/main/README.md).

## Sexual-Repression-Calculator (assessment web app)
- Role: fork of a psychology-scale self-assessment web app.
- Stack: React, TypeScript and rsbuild.
- Problem: run a questionnaire entirely in the browser.
- Notable: a 39-question quick form and a 117-question full form, local data processing, and Cloudflare Pages deployment configuration.
- Status: fork of an upstream project.
- Links: [README](https://github.com/SamuelCheston/Sexual-Repression-Calculator/blob/main/README.md).

## Silo40 (simulation game)
- Role: silo-survival simulation strategy game with departments, resources, ideology and events.
- Stack: Wails v2 with a Go authoritative simulation, React UI, SQLite storage and a goja event layer.
- Problem: run a long-horizon survival simulation whose rules, outcomes and victory checks live in one authoritative engine.
- Notable: Go is the single source of truth; JS content events can only read snapshots and return declarative results; runs are seed-deterministic; a headless simulator supports balance runs; the current save version is v17 and unsupported saves fail explicitly instead of being silently migrated; optional LLM-driven NPC decisions are off by default.
- Status: active development; the documented roadmap prioritises test and acceptance evidence before further balance tuning.
- Links: [knowledge](https://github.com/SamuelCheston/Silo40/tree/main/knowledge) · [ADR](https://github.com/SamuelCheston/Silo40/tree/main/knowledge/adr) · [roadmap](https://github.com/SamuelCheston/Silo40/blob/main/docs/roadmap.md) · [features](https://github.com/SamuelCheston/Silo40/blob/main/docs/features.md).

## MartialArtSchool (theme framework)
- Role: theme-swappable strategy game framework evolved from Silo40; its first instance is a martial arts school.
- Stack: Wails, Go, React, Vite and SQLite.
- Problem: keep the simulation skeleton while swapping theme copy, character names and opening options through `gameTheme`.
- Notable: the frontend theme layer covers school assignment, martial-arts copy, hall display names and opening traits; part of the original Silo40 domain naming is retained as a compatibility layer.
- Status: early framework; it has events documentation but no formal docs or ADRs yet.
- Links: [README](https://github.com/SamuelCheston/MartialArtSchool/blob/main/README.md) · [events](https://github.com/SamuelCheston/MartialArtSchool/tree/main/events).

## Project documentation entry

To keep exploring, these entry points lead to cross-project docs, design records, the wiki and API contracts. Per-project roles and upstream/downstream relationships are in the [further reference](https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/content/references/project-further.en.md).

- Cross-project documentation: [SamuelWiki](https://github.com/SamuelCheston/SamuelWiki/tree/main/docs) · [HRPAuth-Wiki knowledge](https://github.com/CoreMatch/HRPAuth-Wiki/tree/main/knowledge) · [MC-Contract API notes](https://github.com/CoreMatch/MC-Contract/blob/main/docs/api/README.md) · [MC-Contract OpenAPI](https://github.com/CoreMatch/MC-Contract/tree/main/docs/api/openapi)
- Design and identity layer: [ha-ui README](https://github.com/CoreMatch/ha-ui/blob/main/README.md) · [ha-assets README](https://github.com/SamuelCheston/ha-assets/blob/main/README.md) · [Armorial-WebUI knowledge](https://github.com/CoreMatch/Armorial-WebUI/tree/104/knowledge) · [Armorial-Core knowledge](https://github.com/CoreMatch/Armorial-Core/tree/main/knowledge) · [HA-WebUI-SDKHandler knowledge](https://github.com/CoreMatch/HA-WebUI-SDKHandler/tree/main/knowledge) · [HRPAuth-Backend-PHP docs](https://github.com/CoreMatch/HRPAuth-Backend-PHP/tree/525/docs) · [HRPAuth-Legacy knowledge](https://github.com/CoreMatch/HRPAuth-Legacy/tree/main/knowledge)
- Minecraft services: [HRPAuth-Yggdrasil-API knowledge](https://github.com/CoreMatch/HRPAuth-Yggdrasil-API/tree/main/knowledge) · [Scribe ADR, knowledge and roadmap](https://github.com/CoreMatch/Scribe/tree/main/docs) · [WinnerProxy knowledge](https://github.com/CoreMatch/WinnerProxy/tree/main/knowledge) · [HASkinLib knowledge](https://github.com/CoreMatch/HASkinLib/tree/main/knowledge) · [HASkinProxy knowledge](https://github.com/CoreMatch/HASkinProxy/tree/10426/knowledge) · [SamuelClient knowledge](https://github.com/CoreMatch/SamuelClient/tree/main/knowledge) · [HRPAuth-Velocity knowledge](https://github.com/CoreMatch/HRPAuth-Velocity/tree/main/knowledge) · [PHP-zggdrasil-mock knowledge](https://github.com/CoreMatch/PHP-zggdrasil-mock/tree/main/knowledge) · [PHP-yggdrasil-api-debugger knowledge](https://github.com/CoreMatch/PHP-yggdrasil-api-debugger/tree/main/knowledge)
- Rusted Warfare and matchmaking: [Avalon docs](https://github.com/CoreMatch/Avalon/tree/main/docs) · [Avalon-Helper docs](https://github.com/CoreMatch/Avalon-Helper/tree/master/docs) · [Cascade knowledge](https://github.com/CoreMatch/Cascade/tree/main/knowledge) · [MCA-Cascade integration](https://github.com/CoreMatch/MCA-Cascade/tree/main/integration) · [RW-Mod-Injector knowledge](https://github.com/CoreMatch/RW-Mod-Injector/tree/main/knowledge) · [MatchCoreArena-Server knowledge](https://github.com/CoreMatch/MatchCoreArena-Server/tree/main/knowledge) · [BedwarsRel-MCA knowledge](https://github.com/CoreMatch/BedwarsRel-MCA/tree/master/knowledge) · [MatchCoreArena-Client knowledge](https://github.com/CoreMatch/MatchCoreArena-Client/tree/main/knowledge) · [MatchCoreArena-VelocityGate README](https://github.com/CoreMatch/MatchCoreArena-VelocityGate/blob/main/README.md)
- Operations, contracts and release: [MatchCoreArena-MaintenanceView knowledge](https://github.com/CoreMatch/MatchCoreArena-MaintenanceView/tree/main/knowledge) · [BS2HA knowledge](https://github.com/CoreMatch/BS2HA/tree/main/knowledge) · [Cupbearer knowledge](https://github.com/CoreMatch/Cupbearer/tree/main/knowledge) · [Cupbearer-WebUI knowledge](https://github.com/CoreMatch/Cupbearer-WebUI/tree/main/knowledge) · [Grail knowledge](https://github.com/CoreMatch/Grail/tree/main/knowledge) · [Tinyvisor docs](https://github.com/SamuelCheston/Tinyvisor/tree/main/docs) · [SamuelClient-releaser source](https://github.com/CoreMatch/SamuelClient-releaser/tree/main/src)
- Portals, archives and games: [MatchCore-Portal knowledge](https://github.com/CoreMatch/MatchCore-Portal/tree/main/knowledge) · [SamuelPortal-Classic project list](https://github.com/SamuelCheston/SamuelPortal-Classic/blob/main/src/projects.ts) · [SamuelPortal-Chat references](https://github.com/SamuelCheston/SamuelPortal-Chat/tree/main/content/references) · [SamuelCheston README](https://github.com/SamuelCheston/SamuelCheston/blob/main/README.md) · [AccessibilitiesCore README](https://github.com/SamuelCheston/AccessibilitiesCore/blob/main/README.md) · [Sexual-Repression-Calculator README](https://github.com/SamuelCheston/Sexual-Repression-Calculator/blob/main/README.md) · [Silo40 knowledge and ADRs](https://github.com/SamuelCheston/Silo40/tree/main/knowledge) · [MartialArtSchool events docs](https://github.com/SamuelCheston/MartialArtSchool/tree/main/events)
