---
title: Tinyvisor documentation
url: https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/api-key-rotation.md
publishedAt: 2026-11-08
summary: Lightweight self-hosted service supervisor: script and daemon management with restart policies, live WebSocket logs, TUI control and PIN-paired web access.
tags: gin, go, ops, process-management, self-hosted, supervisor, tui, websocket, webui
lang: en
status: canonical
source: github
topic: docs
repo: SamuelCheston/Tinyvisor
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# Tinyvisor documentation

> Source: https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/api-key-rotation.md
> Repository: SamuelCheston/Tinyvisor
> Branch: main
> Description: Lightweight self-hosted service supervisor: script and daemon management with restart policies, live WebSocket logs, TUI control and PIN-paired web access.
> Topics: gin, go, ops, process-management, self-hosted, supervisor, tui, websocket, webui
> Last updated: 2026-11-08
> Fetched at: 2026-11-30T09:56:02.204Z
## docs/api-key-rotation.md

Source: https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/api-key-rotation.md

# Handling an apiKey leak and rotation steps

## Background

`config.json` (including `apiKey`) was once tracked by git and entered the commit history, which is equivalent to a leak:
anyone who can read that repository's history can obtain the old key and fully control all of Tinyvisor's
API (add/delete scripts, start/stop processes, read logs, enter terminals).

Handling already performed:

1. `git rm --cached config.json` and ignore it in `.gitignore`—the file remains on
   disk for local instance use, but no longer enters commits.
2. Added `config.json.example` as a keyless template.
3. The old key in this checkout's `config.json` has been rotated to a new random value.

**Note: the old key still exists in git history.** Completely removing it requires rewriting history (not done this time);
therefore the old key must be considered leaked, and any instance that ever ran with it should complete one of the rotations below.

## Rotation steps (per instance)

Tinyvisor reads `apiKey` from `config.json` **at startup** and does not re-read it while running.
So rotation = change the file + restart the instance:

1. Confirm that no automation depending on the old key is currently calling the API (orchestrators, scripts).
   If there is, first prepare a way to inject the new key so callers do not disconnect after the restart.
2. Generate a new key: `openssl rand -hex 16`.
3. Edit that instance's `config.json` and replace `apiKey` with the new value.
4. Restart the Tinyvisor instance (systemd: `systemctl restart tinyvisor`;
   for a foreground process, stop it and start it again).
5. Verify with the new key:
   `curl -H "X-Minivisor-Key: <new key>" http://127.0.0.1:<port>/api/scripts`
   should return 200; a request with the old key should return 401.
6. Update the new key in all callers (for example, HA-Services-Deployer's local credential file).

Instances that have not been restarted will keep working with the old key and will not be interrupted; but the old key is leaked,
so complete the restart switch as soon as convenient using the steps above.

## Prevention

- `config.json` never enters the repository (already gitignored).
- New deployments copy `config.json.example` and generate an `apiKey` locally;
  if left empty, a random key is also generated automatically on first startup.
- Remote pairing uses a one-time PIN (see `docs/pairing_pin_design.md`),
  and long-term keys should not be passed through chat or documentation.
- `build.sh` only copies the `config.json.example` template into `build/`,
  and no longer copies the real `config.json` (fixed on 2026-11-08—the old behavior brought the real
  apiKey into the build copy, which was one of the sources of this leak).

## 2026-11-08 verification and invalidation record

- **The old key is invalidated**: the old apiKey in `config.json` from the era of commits `a7b5f88`–`c2a42fa` is
  considered permanently leaked and no longer valid (the value is not repeated here). Per the author's decision,
  **git history is not rewritten**—once a key is public, rewriting history is only self-deception; rotation is the real damage control.
- Local verification (2026-11-08):
  - No running instance uses the old key (the only instance running at the time was
    `/tmp/tinyvisor-scratch`, which used an independent one-off test key).
  - A full-disk search confirmed that the old key exists only in: git history (retained), the local build copy
    `build/config.json.example` (with the apiKey cleared and replaced), and read traces in local
    IDE/session logs (local files, never entering any repository).
  - Caller check: HA-Services-Deployer's `deploy/secrets/` is empty,
    and no caller holds the old key.
- New instances: leaving `apiKey` empty generates a random key automatically on first startup (see
  `generateRandomString(32)` in `backend/main.go`), with no manual injection needed.

## docs/orchestrator-integration.md

Source: https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/orchestrator-integration.md

# Orchestrator integration interface (consumed by HA-Services-Deployer)

Tinyvisor, as the target machine's process manager, is driven by HA-Services-Deployer's bare-metal orchestration capability.
This document records the interface contract the orchestrator depends on (added 2026-11-08).

## Stable handle: script names are unique

- When creating/updating a script, `name` is forced to be unique; duplicate names return `409 {"error":"脚本名称已存在"}`.
- The orchestrator always addresses by `name` (= project ID), not by internally generated `script-*` IDs.

## By-name endpoints

| Endpoint | Semantics |
|---|---|
| `GET /api/scripts/by-name/:name` | Resolve a script; 404 if it does not exist |
| `PUT /api/scripts/by-name/:name` | Idempotent upsert: create if missing (201, `created:true`), update if present (200, `created:false`); the name in the path overrides the request body |
| `POST /api/scripts/by-name/:name/restart` | Atomic restart (see below) |
| `POST /api/scripts/:id/restart` | Same as above (by ID) |

Authentication is the same as other endpoints: the `X-Minivisor-Key` header (or `?key=`).

## Atomic restart

`restart` = if running, stop (wait for exit, force-kill on timeout) then start; if not running, start directly.
Completed in a single call, avoiding races with the automatic-restart observation window when stop/start are two separate calls.

## Orchestrator-side script conventions

- Script content must end with `exec <binary>`: Tinyvisor sends SIGTERM to the bash process,
  and only after `exec` does the service process replace bash and receive the stop signal directly.
- `workDir` is the deployment root; scripts point to the active version symlink via `exec ./current/<binary>`.
- The orchestrator registers by `restartPolicy`/`autoStart` declarations; scripts are not rewritten when content has not drifted.

## Health division of labor

Tinyvisor only manages process liveness (whether the PTY session exists) and restarts according to policy; application-level health probes
(HTTP probes) are executed by the orchestrator per each project's Manifest, not implemented inside Tinyvisor.

## docs/pairing_pin_design.md

Source: https://github.com/SamuelCheston/Tinyvisor/blob/main/docs/pairing_pin_design.md

# Design for use-and-burn, locally generated pairing PINs

## 1. Background and goals
Currently `PairingPIN` is automatically generated at startup by default and is still retained after a successful pairing, creating a long-lived usable credential window.
Goals:
- Once the pairing PIN is successfully used by the frontend, it immediately becomes invalid (use-and-burn).
- Until a "generate new PIN" request is received, remain in the default unusable state (no usable PIN).
- New PIN generation is limited to a local TUI hotkey, avoiding remote generation abuse.
- A PIN generated on first deployment has no time limit; PINs generated manually afterwards are forced to expire naturally after **10 minutes**.

## 2. Decisions (aligned with your instructions)
| Decision item | Conclusion |
|---|---|
| PIN generation trigger | Local TUI trigger (option A) |
| State when not generated by default | Displayed as "not generated/expired" by default, pairing unavailable |
| Time-limit strategy | First generation unlimited; later generations expire after 10 minutes |
| Handling after PIN use | Immediately clear the in-memory and persisted value, and reset the expiration timer |
| API exposure | Do not expose a remote PIN generation endpoint |

## 3. Overall design

### 3.1 State model
Add two runtime state fields (primarily in memory, with persistence as a secondary copy):
- `pairingPIN` (string): the currently valid PIN, or an empty string.
- `pinCreatedAt` (time.Time): the generation time of the current PIN (used to determine whether it is the first generation).
- `pinExpiresAt` (*time.Time): the expiration time of the current PIN (`nil` means unlimited, allowed only for the first generation).

Semantics:
- If `pairingPIN == ""`: pairing is currently unavailable.
- If `pinExpiresAt != nil && now.After(pinExpiresAt)`: treat as expired, equivalent to unavailable.
- If `pinExpiresAt == nil`: allowed only in the "first generation" scenario.

### 3.2 First generation vs later generation
Define the "first generation" rule (choose one; A is recommended):
- **A (recommended)**: if `config.json` does not currently exist and this run automatically generates the initial configuration, mark it as the first time.
- **B (alternative)**: add a configuration field `pinGenerationEpoch` (counter), with `0` treated as the first time.

Option A is recommended because it matches the existing first-initialization logic of `setupEnvironment()` and has the smallest change.

## 4. Interface and interaction design

### 4.1 `/api/pair` behavior changes
Request:
```json
POST /api/pair
{
  "pin": "1234"
}
```
Execution order:
1. Validate the input.
2. Check whether a usable PIN currently exists:
   - `pairingPIN == ""` or expired -> return 409/403 (409 recommended, meaning "there is currently no valid pairing code").
3. Compare `payload.pin == config.PairingPIN`.
4. Once matched successfully:
   - Return `apiKey`.
   - **Immediately clear** `pairingPIN`, `pinExpiresAt`, `pinCreatedAt`.
   - Persist to `config.json` (clearing `pairingPIN`).
   - The TUI immediately refreshes the status hint.

### 4.2 TUI interaction
New operation (local only):
- Hotkey `G`: request generation of a new Pairing PIN.
- Generation logic:
  1. Call `app.generatePairingPIN()`.
  2. If this is the first generation: set `expiresAt = nil`.
  3. Otherwise set `expiresAt = now + 10m`.
  4. Persist `pairingPIN`; persisting `expiresAt` is recommended so the 10-minute limit is still honored after a restart (preventing extension of validity by restarting).
  5. The TUI outputs the new PIN and a hint about the remaining validity time.

TUI display logic:
- No usable PIN: `Pairing PIN: [not generated/expired]`
- Valid and unlimited: `Pairing PIN: 1234 (unlimited)`
- Valid and time-limited: `Pairing PIN: 1234 (9m42s remaining)`

### 4.3 Whether `/api/config` returns PIN duration information (optional)
It is not recommended to return the specific PIN from the external `/api/config`. But a boolean status field may be returned (only for UI status display, with no security impact):
```json
GET /api/config
{
  "port": 18083,
  "name": "Tinyvisor Single Binary",
  "hasPairingPIN": false,
  "pinIsTimeLimited": false
}
```
Note: this field only indicates "whether a valid PIN currently exists", avoiding leaking the PIN itself.

## 5. Storage and persistence design

### 5.1 `config.json` field adjustments
Keep `pairingPIN` as an empty string to indicate it is currently invalid.
New fields:
- `pinCreatedAt` (string, RFC3339, may be empty)
- `pinExpiresAt` (string, RFC3339, may be empty)

Example:
```json
{
  "port": 18083,
  "name": "Tinyvisor Single Binary",
  "apiKey": "...",
  "pairingPIN": "",
  "pinCreatedAt": "",
  "pinExpiresAt": ""
}
```

### 5.2 Expiration check and cleanup
- `/api/pair` performs a "lazy expiration check" first on each request.
- The TUI refresh loop updates the status display every 1 second.
- No separate background timer cleanup is needed; only the judgment logic must be correct.

## 6. Security design points

1. Prevent empty-to-empty matches:
   - When `pairingPIN == ""`, reject pairing directly, avoiding a false match on an empty input string.
2. Prevent bypassing the time limit via restart:
   - `pinExpiresAt` must be persisted so the remaining time is still honored after a restart.
3. Restrict the generation entry point:
   - Do not expose `/api/generate-pin`; all generation goes through the local TUI.
4. Brute-force protection (optional enhancement):
   - Temporarily rate-limit after N failures from the same IP in a short period (not done in the current design, to avoid added complexity).

## 7. Key module change points (no code, locating only)

- [backend/main.go](file:///home/lnb/Minivisor/backend/main.go)
  - The existing `/api/pair`, `setupEnvironment()`, startup print logic and `Config` struct.
- [backend/tui.go](file:///home/lnb/Minivisor/backend/tui.go)
  - Add the `G` hotkey, status display and generation action call.
- [config.json](file:///home/lnb/Minivisor/config.json)
  - Add `pinCreatedAt`, `pinExpiresAt` field examples.
- [frontend/src/App.tsx](file:///home/lnb/Minivisor/frontend/src/App.tsx)
  - Only handle the new 409/403 error message copy (if the backend returns new error codes); do not change the pairing protocol.

## 8. Frontend impact assessment
- The main pairing protocol is unchanged: still `POST /api/pair { pin } -> { apiKey }`.
- A clear message is needed for the "currently no valid PIN" error, for example:
  - "The current pairing code has not been generated or has expired; press G locally on the server to generate a new pairing code."

## 9. Acceptance criteria
1. The PIN generated on first deployment has no time limit, becomes invalid immediately after successful use, and the same PIN cannot be used again.
2. A PIN generated later via TUI `G` is valid for 10 minutes and cannot be used after it expires.
3. When no usable PIN exists, the TUI clearly shows "not generated/expired", and frontend requests return the corresponding error.
4. A service restart does not extend the lifetime of later-generated PINs.
5. No remote generation endpoint is exposed.

## 10. Suggested implementation order (code changes later)
1. Extend the Config fields and persistence logic.
2. Change `/api/pair` to use-and-burn + expiration check.
3. Add `App.generatePairingPIN()` (including first/non-first strategy).
4. Add the hotkey and status display to the TUI.
5. Adapt frontend error messages.
6. End-to-end manual verification and regression tests.
