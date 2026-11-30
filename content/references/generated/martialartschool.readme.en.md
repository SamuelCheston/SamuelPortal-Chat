---
title: MartialArtSchool README
url: https://github.com/SamuelCheston/MartialArtSchool/blob/main/README.md
publishedAt: 2026-11-07
summary: Theme-swappable strategy-game framework on Wails (Go + React + SQLite); first theme instance is a martial-arts school.
tags: desktop-app, game-framework, go, react, sqlite, strategy-game, theming, typescript, vite, wails
lang: en
status: canonical
source: github
topic: readme
repo: SamuelCheston/MartialArtSchool
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# MartialArtSchool README

> Source: https://github.com/SamuelCheston/MartialArtSchool/blob/main/README.md
> Repository: SamuelCheston/MartialArtSchool
> Branch: main
> Description: Theme-swappable strategy-game framework on Wails (Go + React + SQLite); first theme instance is a martial-arts school.
> Topics: desktop-app, game-framework, go, react, sqlite, strategy-game, theming, typescript, vite, wails
> Last updated: 2026-11-07
> Fetched at: 2026-11-30T09:56:02.204Z
# MartialArtSchool Framework

`MartialArtSchool` is a new game framework evolved from `Silo40`, currently built on the combination **Wails + Go + React + Vite + SQLite**.

The goal of this version is not to simply copy the old project, but to first establish "a skeleton that can swap themes repeatedly":

- The Go backend remains the authoritative source for game state, the event queue and the content system
- The React frontend handles theme presentation, interaction orchestration and replaceable theme configuration
- `frontend/src/gameTheme.ts` collects the theme-layer copy, character display names and starting options
- The first theme instance is currently `MartialArtSchool`

## Current scope

- Project-level migration is complete: module name, application name, database name, entry configuration
- The frontend theme layer is established: academy lottery, martial-arts school copy, hall display names, starting traits
- Some underlying domain naming from the `Silo40` era remains as a compatibility layer and can be abstracted further later

## Directory highlights

- `internal/config/game_theme.go`: application-level theme configuration
- `frontend/src/gameTheme.ts`: frontend theme configuration
- `internal/engine/`: event-driven core and mechanics system
- `internal/service/`: game sessions, event queue, content loading
- `events/`: file-driven content events

## Running

1. Install the [Wails CLI](https://wails.io/docs/gettingstarted/installation)
2. Install Go and Node.js
3. Install dependencies in `frontend/`
4. Run:

```bash
wails dev
```

## Suggested next steps

- Continue pulling backend professions, story events and resource naming out of `Silo40` semantics into a genuinely theme-agnostic layer
- Add a dedicated set of event content and profession actions for `MartialArtSchool`
- Keep pushing theme configuration down into backend initialization and content assembly
