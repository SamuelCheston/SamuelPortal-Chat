---
title: Samuel's projects: name history
publishedAt: 2026-11-30
summary: Confirmed rename dates for Armorial, plus old-name mappings for MC-Contract, HRPAuth-Velocity, Cupbearer, SamuelPortal and Avalon-Helper.
tags: Armorial, HRPAuth, rename, rebrand, history
lang: en
---

# Samuel's projects: name history

## Armorial rename timeline
- 2026-10-06: Yggdrasil and skin capabilities were split out of the core into the independent HRPAuth-Yggdrasil-API and HASkinLib services. This was a service split, not a rename.
- 2026-11-23: HRPAuth published the 1.3.0 release.
- 2026-11-25: HRPAuth was rebranded as Armorial. The core rebrand commit was at 13:22:01Z and the WebUI rebrand commit at 15:14:31Z, producing Armorial-Core and Armorial-WebUI. Armorial is the general identity/OAuth2 core brand; Yggdrasil, HASkinLib and the other services keep their own names.

## Renamed projects
- MC-Contract was formerly HA-Contract; it defines the ecosystem's versioned API and error contracts.
- HRPAuth-Velocity was formerly HRPAuth-Spigot; it now targets the Velocity proxy runtime and handles in-game identity binding.
- Cupbearer was formerly HA-Services-Deployer; it is the artifact deployment orchestrator.
- Cupbearer-WebUI was formerly HA-Services-MaintenanceView; it is Cupbearer's browser operations interface.
- SamuelPortal-Classic was formerly SamuelPortal; it is the Astro personal portal and blog.
- Avalon-Helper was formerly RW-HPS; it is Avalon's JVM game-simulation companion process.

## Service split versus rebrand
The 2026-10-06 change separated services and changed no names: the Yggdrasil and skin responsibilities moved out of the core. The 2026-11-25 change renamed the remaining identity core and its web interface to Armorial. Entries without a date record only confirmed old-name mappings, not a rename date.
