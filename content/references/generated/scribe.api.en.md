---
title: Scribe API and contract documentation
url: https://github.com/CoreMatch/Scribe/blob/main/docs/adr/ADR-0001-lazy-migration.md
publishedAt: 2026-11-27
summary: No repository description.
tags: Scribe
lang: en
status: canonical
source: github
topic: api
repo: CoreMatch/Scribe
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# Scribe API and contract documentation

> Source: https://github.com/CoreMatch/Scribe/blob/main/docs/adr/ADR-0001-lazy-migration.md
> Repository: CoreMatch/Scribe
> Branch: main
> Description: No repository description.
> Topics: n/a
> Last updated: 2026-11-27
> Fetched at: 2026-11-30T09:56:02.204Z
## docs/adr/ADR-0001-lazy-migration.md

Source: https://github.com/CoreMatch/Scribe/blob/main/docs/adr/ADR-0001-lazy-migration.md

# ADR-0001: Lazy migration based on the standard Yggdrasil protocol

- Status: Accepted
- Date: 2026-11-26
- Scope: Scribe's authentication race, migration commit, asset migration, compensation and routing lock

## Context

Scribe is deployed at the address of the old public Yggdrasil API Root, so launchers can migrate from the black-box old upstream to Armorial without configuration changes. The deployer controls both the old and new upstreams and moves the old upstream to an internal address.

The old upstream's internal implementation is a complete black box. Scribe may judge behavior only from the external protocol shape of authlib-injector / Yggdrasil and the Armorial contract; it must not infer old-service behavior by reading the implementations of Armorial, HRPAuth-Yggdrasil-API, WinnerProxy or the old upstream.

The standard Yggdrasil protocol does not provide the ability to "export all account data". The migratable scope is limited to: user ID, optional user properties, the profile selected in this authentication, that profile's current skin and cape, and the credentials and identifiers needed to complete the migration.

## Decision

### 1. First-authentication race

After the launcher is guided to re-enter the password, Scribe uses these credentials to concurrently request `POST /authserver/authenticate` from the old and new upstreams. The race is not a simple comparison of HTTP status codes, but a comparison of whether the new upstream already has a playable `selectedProfile`.

| Armorial result | Old upstream result | Decision |
|---|---|---|
| `200` with `selectedProfile` | any | Armorial wins; no import, no overwrite, establish a permanent binding directly |
| `200` without `selectedProfile` | `200` with `selectedProfile` | Reuse the possibly existing Core account, create a profile with the old UUID and migrate assets |
| `403` | `200` | Create a Core account, then migrate the old profile and assets |
| timeout, `5xx` or malformed response | `200` | Target state unknown; block and retry, no writes |
| `403` | failure | No binding, no migration |

The race happens only on first authentication. On success a permanent binding is established; on failure or unknown state no binding is established and the winner is not re-decided automatically.

When the user has expressed no migration objection, the combination of "valid Armorial credentials but no `selectedProfile`, and a migratable profile on the old upstream" is handled as an import by default. The first version does not require the launcher to pass `migration_intent`; only an explicit opt-out blocks migration.

A new-upstream `403` only means this Yggdrasil authenticate failed and does not prove the Core account does not exist. Migration commit must create or reuse the Core account non-destructively; if an existing account's credentials, username or email mapping conflict, return `migration_credential_conflict` or `migration_profile_conflict`, and never overwrite existing credentials.

### 2. Migration scope and identity mapping

- Migrate only this authentication result's `selectedProfile`; do not enumerate or migrate all `availableProfiles`.
- The normal path requires the same credentials and the same `selectedProfile.id`; the UUID is not regenerated.
- The login identifier may be an email or a profile name; Core username must not be inferred from it.
- Core username uses the old `selectedProfile.name`; if it conflicts with an existing Core account, migration fails and stays blocked.
- When the login identifier is an email, use it directly; when it is a username, generate a unique `migration-{migration_id}@placeholder.invalid` placeholder email.
- The placeholder email sends no mail, does not participate in password recovery, and is not a confirmed contact method.
- When migration succeeds and the client requests `requestUser:true`, return the authoritative `user.id/properties` provided by Armorial commit; never return the old user ID or infer the mapping yourself.

### 3. No dirty database rows before commit

Before migration completes, snapshots, normalized assets, hashes and migration IDs may only be kept in process memory or Redis. Creating Core users, Yggdrasil profiles, texture records or any other persistent half-finished data in advance is forbidden.

Resources may exist briefly during the commit phase, but must be recorded in the migration log; on failure, reconcile and rollback clean up resources created by this migration. Existing Core accounts must be retained.

### 4. Atomic semantics and compensation

Armorial adds migration commit, query/reconcile and rollback contracts:

- `POST /internal/migrations/commit`
- `POST /internal/migrations/{migration_id}/reconcile`
- `POST /internal/migrations/{migration_id}/rollback`

State machine:

```text
RECEIVED
  -> STAGED_IN_REDIS
  -> APPLYING
  -> COMMITTED
  -> LOCKED
```

Exception paths:

```text
STAGED / APPLYING / UNKNOWN
  -> RECONCILE
  -> COMMITTED_WITH_AUTHORITATIVE_RESULT -> REBIND -> LOCKED
  -> ROLLED_BACK -> DISCARD_STAGING
  -> NOT_COMMITTED_AND_OWNERSHIP_CLEAR -> ROLLBACK -> DISCARD_STAGING
  -> UNKNOWN_OR_AMBIGUOUS -> BLOCK
```

`COMMITTED` is terminal and may not be rolled back. A committed migration lacking authoritative results or with resource drift stays blocked and establishes no permanent binding. Rollback may only delete resources explicitly created by this `migration_id`; it fails closed on unclear ownership, resources modified afterwards, or a Core user that no longer exists.

### 5. Permission boundaries

Scribe calls only the Yggdrasil service's external standard endpoints and migration internal endpoints, and never accesses Armorial Core directly. Account creation and compensation requiring Core cooperation are completed inside the Yggdrasil service using a separate, least-privilege service identity.

Scribe does not call `/admin/force-bind`, does not absorb WinnerProxy premium identities, does not restore deleted accounts, does not handle UUID regeneration, and does not maintain incremental dirty database state.

### 6. Assets and signing

- Asset conflict matrix:
  - old has, target does not: upload;
  - both normalized pixels identical: skip;
  - both differ: migration fails;
  - old does not, target has: migration fails.
- Compare normalized RGBA pixels, not PNG compressed bytes.
- Scribe submits normalized PNGs to the Armorial migration endpoint; Armorial reuses the normal texture storage and upload pipeline inside the migration transaction and compensation log.
- The migrated textures property is rewritten and signed by Armorial, and texture URLs are provided by Armorial public endpoints. Scribe does not proxy textures or maintain signing private keys.
- Skin sync must be disabled; official skin sync must not be triggered during registration or migration commit to overwrite imported assets.

### 7. Credentials and sensitive data

Plaintext passwords exist only in the memory of the current authentication/migration request and are not written to Redis, databases, logs, traces or error reports. The target Core stores only its normal credential hash. Redis stores only non-credential snapshots, normalized assets, hashes and migration logs. Tokens preferably are not written to disk; when they must be stored, only an irreversible digest is stored.

All upstream communication uses TLS. Rate limiting happens before authentication; texture downloads enforce SSRF protection, PNG decompression-bomb protection, dimension validation and metadata stripping.

## Rejected alternatives

1. **Reading reference implementations to infer old behavior**: violates the black-box constraint, and the old upstream is not guaranteed to match Armorial.
2. **Abandoning the race and always authenticating the old endpoint first before atomic import**: harms users who already have a playable profile on Armorial.
3. **Migrating all profiles**: exceeds the minimal migration purpose and amplifies conflicts and failure scope.
4. **Writing to the database early and fixing later**: produces dirty data and violates the invariant against pre-commit persistence.
5. **Using force-bind or WinnerProxy proxy registration to force-bind UUIDs**: exceeds the permission boundary and design scope.
6. **Persisting plaintext passwords for retries**: unacceptable credential risk.
7. **Judging asset conflicts by compressed PNG bytes**: encoding differences create false conflicts.
8. **Automatically re-racing or switching the winner after failure**: breaks the determinism and permanent-binding semantics after first authentication.

## Consequences

### Advantages

- Launcher configuration is unchanged and users notice nothing.
- Users who already have an Armorial profile are not migrated incorrectly.
- Changes to the old upstream's internal implementation do not affect Scribe's protocol judgments.
- Failed migrations leave no persistent half-finished data.
- Migration responsibility and Core permissions are clearly separated.

### Costs

- Scribe must maintain Redis staging and a migration recovery mechanism.
- Armorial must add a cross-service compensation contract; the existing texture/profile APIs alone cannot guarantee all-or-nothing.
- Placeholder-email accounts need an explicit later claim/recovery flow; that flow is outside the first-version migration scope.
- The standard protocol can only export limited account assets and cannot promise to migrate email, security settings, permissions or other non-Yggdrasil data.

## Implementation decisions (2026-11-26)

- Import by default when the user has not expressed migration intent: when Armorial credentials are valid but there is no profile, and the old upstream has a migratable profile, perform the migration; the first version does not require the launcher to pass intent.
- Scribe's "compatibility" only means transparent proxying of the in-scope Yggdrasil HTTP endpoints; it does not implement authentication, profiles, textures or Minecraft server-side business. The first-version scope keeps the root endpoint and authserver, and does not expand merely because the standard lists session-server.
- The first version is limited to single-instance deployment. This middleware is temporary deployment infrastructure and does not provide horizontal scaling; cross-instance migration serialization is outside the first-version scope.
- When migration succeeds and the client requests `requestUser:true`, the authoritative user information after Armorial commit must be returned. The Armorial commit contract must provide this information; Scribe must not return the old user ID or infer the mapping itself.
- The first version performs migration recovery only at process startup and does not run a periodic recovery worker.
- Token bindings store only irreversible digests, with a configurable retention and cleanup policy based on the upstream token's maximum validity.
- While the migration result is not definitive, signout stays blocked and does not attempt to cancel the migration or modify the old upstream's credential state.
- The first version provides metrics for migration results, recovery duration and failure alerts, and keeps an operations switch for emergency rollback to pure-proxy mode; metric labels must not contain usernames, emails, UUIDs, passwords or tokens.
- With `SCRIBE_PURE_PROXY=true`, the root endpoint and all authserver endpoints proxy directly to the old upstream; it does not connect migration dependencies, perform recovery, or read/write bindings. This switch is only for emergency degradation; it does not delete committed migrations or existing bindings, and is not a lossless rollback.

## Related documents

- Project knowledge base: `docs/knowledge/README.md`
- Operations Runbook: `docs/runbook.md`
- Prometheus alert rules: `deploy/alerts.yml`
- Roadmap: `docs/roadmap.md`
- Authoritative contract: `/home/lnb/Desktop/HA/HA-Contract/docs/api/openapi/hrpauth-yggdrasil-business.yaml`
- External protocol standards: `/home/lnb/Desktop/HA/HA-Contract/docs/references/`

## docs/knowledge/001-system-boundary.md

Source: https://github.com/CoreMatch/Scribe/blob/main/docs/knowledge/001-system-boundary.md

# System boundaries and invariants

## Deployment topology

```text
Launcher
   |
   v
Scribe (old public API Root)
   |-- internal TLS --> Legacy Yggdrasil (black box)
   `-- TLS -----------> Armorial Yggdrasil / migration API
                              |
                              `-- internal service auth --> Armorial Core
```

The deployer controls Scribe and both upstreams, and is responsible for moving the old upstream to an internal address. Scribe is not responsible for modifying launcher configuration or inferring the old upstream's internal structure.

Scribe's "compatibility" only means transparent proxying of the in-scope Yggdrasil HTTP endpoints; it does not implement authentication, profiles, textures or Minecraft server-side business. The first-version public scope keeps `GET /` and authserver endpoints; session-server listed in the standard does not enter the first version because of that.

## Invariants that must be maintained

1. Old upstream behavior may only be judged from external standards and observable responses.
2. The new upstream can only be Armorial.
3. After first authentication completes, successful users are permanently bound to the single winner.
4. On unknown state, do not bind, do not write to the database, do not switch the winner.
5. Migrate only this `selectedProfile`.
6. Normal migration keeps the same UUID and credentials, without regenerating the UUID.
7. Plaintext passwords exist only in request memory and never enter Redis, databases, logs or traces; the target Core stores only the normal credential hash.
8. No persistent half-finished data may be produced before migration commit.
9. Failed migrations may only roll back resources explicitly created by this `migration_id`.
10. Existing Core accounts must not be deleted because of migration rollback.
11. Scribe does not access Armorial Core directly.
12. Credential conflicts, username conflicts, profile conflicts or asset conflicts must fail closed.
13. Rollback is forbidden after `COMMITTED`; routing is locked to Armorial.
14. Do not migrate data not exposed by the protocol, and do not promise to migrate email, security settings, permissions or all profiles.

## Out of scope

- Absorbing WinnerProxy premium identities.
- Account-deletion recovery.
- UUID regeneration.
- Pre-registration or early persistence.
- Incremental dirty database state.
- Probing old upstream private endpoints.
- Calling Minecraft server join/hasJoined for migration.
- Post-migration placeholder-email claiming, password recovery or account-security completion flows.

## docs/knowledge/002-protocol-inventory.md

Source: https://github.com/CoreMatch/Scribe/blob/main/docs/knowledge/002-protocol-inventory.md

# Protocol endpoints and data mapping

## Authentication and onboarding

| Purpose | Standard endpoint | Description |
|---|---|---|
| Force re-entry of the password | `POST /authserver/validate` or `POST /authserver/refresh` returns an invalid token | The launcher then calls authenticate |
| Old/new race and migration credentials | `POST /authserver/authenticate` | The request includes username/password/clientToken and may require `requestUser=true` |
| Bound user refresh | `POST /authserver/refresh` | Accepts only accessToken/clientToken, not a password |
| Bound user validation | `POST /authserver/validate` | Routed by binding |
| Logout | `POST /authserver/invalidate` | Routed by binding, does not trigger migration |
| Signed logout | `POST /authserver/signout` | Does not trigger migration |

Standard points:

- Invalid password: HTTP `403`, `ForbiddenOperationException`, message `Invalid credentials. Invalid username or password.`.
- Invalid token: HTTP `403`.
- A temporarily invalid token may still allow refresh; Scribe must make both validate/refresh fail in order to force authenticate.
- `accessToken` and `clientToken` are arbitrary strings; Core credentials cannot be inferred from old tokens.
- `requestUser=true` only guarantees the user ID and optional properties, not the email or Core username.

## Minimal migration endpoint set

1. `POST /authserver/authenticate`
2. `GET /sessionserver/session/minecraft/profile/{uuid}?unsigned=false`
3. `GET /` or a signing public key fixed at deployment; `X-Authlib-Injector-API-Location` must point to Scribe's public API Root
4. Download the skin/cape from the textures URL in the profile property

Use the Armorial migration internal endpoint when implementing asset writes:

- `POST /internal/migrations/commit`

Scribe does not call public texture-write endpoints directly. Armorial reuses the normal texture storage and upload pipeline inside migration commit, generates the textures property, signs it with the Armorial signing key, and provides public texture URLs. Scribe does not proxy textures or maintain signing private keys.

`GET /sessionserver/session/minecraft/profile/{uuid}?unsigned=false` is only used to fetch this migration snapshot from the old upstream and is not part of Scribe's first-version public routing. `POST /sessionserver/session/minecraft/join`, `GET .../hasJoined` and `POST /api/profiles/minecraft` are not required to complete the minimal migration and do not enter the first-version migration snapshot flow.

## Data mapping

| Standard data | Purpose | Restriction |
|---|---|---|
| `user.id` | identity correlation and auditing | not equal to Core UID, and not necessarily equal to the profile UUID |
| `user.properties` | optional retained properties | only keys explicitly allowed by the protocol |
| `selectedProfile.id` | target Yggdrasil profile UUID | normal path keeps the original value |
| `selectedProfile.name` | Core username and profile name | fail closed on conflict |
| login identifier | email or Core username candidate | username cannot be inferred from email |
| textures SKIN/CAPE | current skin and cape | only the currently bound assets, no historical versions |
| `model` | `default` or `slim` | must be normalized together with the pixel assets |

## Asset encoding

The textures property is Base64 JSON containing at least:

- `timestamp`
- `profileId`
- `profileName`
- `textures.SKIN.url`
- `textures.SKIN.metadata.model` (optional)
- `textures.CAPE.url` (optional)

The property signature is Base64-encoded SHA1withRSA. Scribe verifies the old profile's signature and identity; the migrated textures property is rewritten and signed by Armorial. The texture URL file name is treated by clients as the texture hash, and normalization should produce a stable file name.

## Standard status codes

- Authentication failure: `403`
- Profile does not exist: `204`
- Texture upload without valid authorization: `401`
- Client forced re-authentication relies on "invalid token", not a new extension of standard error codes

## docs/knowledge/003-migration-protocol.md

Source: https://github.com/CoreMatch/Scribe/blob/main/docs/knowledge/003-migration-protocol.md

# Race and migration protocol

## Authentication race

The race request uses the password entered in this launcher run, and the old and new upstreams execute authenticate in parallel.

| Armorial | Legacy | Result |
|---|---|---|
| `200` + `selectedProfile` | any | `NEW_WINS`, permanently bound to Armorial |
| `200` without `selectedProfile` + old `200` + `selectedProfile` | migratable | `MIGRATE_REUSE_CORE` |
| `403` + old `200` | migratable | `MIGRATE_CREATE_CORE` |
| timeout / `5xx` / malformed + old `200` | state unknown | `BLOCK_RETRY` |
| `403` + old failure | no valid account | `NO_BINDING` |

A new-upstream `200` without a profile means the credentials are valid and the account has no game profile yet. When the user has already provided login credentials to Scribe and the old upstream has a migratable profile, the default is to import; only an explicit opt-out blocks migration. The first version does not require the launcher to pass migration_intent.

A new-upstream `403` does not mean the Core account does not exist. The commit phase must check for existing Core accounts; when credentials or mapping are inconsistent, fail closed and never overwrite an existing password, username or email.

When migration succeeds and the original request had `requestUser:true`, the response must include the authoritative `user.id/properties` returned by Armorial commit. Scribe must not return the old `user.id`, nor infer user identity from `CoreUID`.

## Migration commit package

Logical structure:

```json
{
  "migration_id": "random UUID",
  "identifier": "email-or-login-name",
  "password": "request-memory-only",
  "username": "LegacyPlayer",
  "profile_uuid": "legacy selectedProfile.id",
  "profile_name": "LegacyPlayer",
  "profile_model": "slim",
  "user_properties": {},
  "skin": "optional multipart PNG",
  "cape": "optional multipart PNG",
  "skin_sync": false
}
```

Constraints:

- If the identifier is an email, `email` uses that email.
- If the identifier is a username, omit `email`, and Armorial generates a unique `.invalid` placeholder email.
- `password` appears only in the memory of the current commit request; persisting plaintext or writing it to logs is forbidden; the target Core stores only the normal credential hash.
- `skin_sync` must be `false`.
- Assets are submitted as normalized PNGs with a pixel digest.
- Do not submit old accessToken/clientToken.

## State machine

```text
RECEIVED
  -> STAGED_IN_REDIS
  -> APPLYING
  -> COMMITTED
  -> LOCKED
```

Exceptions:

```text
STAGED / APPLYING / UNKNOWN
  -> RECONCILE
  -> COMMITTED_WITH_AUTHORITATIVE_RESULT -> REBIND -> LOCKED
  -> ROLLED_BACK -> DISCARD_STAGING
  -> NOT_COMMITTED_AND_OWNERSHIP_CLEAR -> RECORD_ROLLBACK_IDENTITY -> ROLLBACK -> DISCARD_STAGING
  -> UNKNOWN_OR_AMBIGUOUS -> BLOCK
```

`reconcile` reads actual resources and the migration log without producing new business writes. `rollback` only handles uncommitted migrations with clear ownership; committed migrations return a conflict error. A committed migration lacking authoritative results or with resource drift stays blocked and establishes no permanent binding.

The coordinator is the sole authority on migration commit state: Core does not store an independent committed marker, and Core compensation is called only after the coordinator's authoritative reconciliation confirms it was not committed. Core deletes only users newly created by this migration, matched precisely by `created_by_migration_id`; existing users are always retained. Scribe persists the Core/account identity before rollback; after rollback completes, migration-created Core users must not exist and existing Core users must still exist.

## Asset conflict matrix

| Legacy | Armorial | Decision |
|---|---|---|
| has | does not have | upload |
| has | has and RGBA pixels identical | skip |
| has | has and different | `migration_asset_conflict` |
| does not have | has | `migration_asset_conflict` |
| does not have | does not have | keep no assets |

The comparison target is normalized RGBA pixels, not PNG file bytes. Normalization includes orientation, color mode, color profile, unnecessary metadata and deterministic encoding.

## Commit order

1. Validate the service identity, migration ID, request size, PNG, model, username and email/placeholder-email policy.
2. Write the complete commit package to Redis with state `STAGED_IN_REDIS`.
3. Create the migration log and enter `APPLYING`.
4. Resolve or create the Core user, recording whether it was created by this migration.
5. Create the Yggdrasil profile with the fixed UUID and record the resource ID.
6. Write assets according to the conflict matrix; Armorial's normal texture pipeline generates the textures property and signature and provides public texture URLs.
7. Validate that the target authenticate can obtain the same selectedProfile and assets.
8. Write `COMMITTED` and return the new target token and authoritative user information.
9. After Scribe verifies success, establish the permanent binding and enter `LOCKED`.

Failure at any step enters reconcile/rollback; success must not be returned to the launcher before commit is confirmed.

## Idempotency

- `commit` is idempotent by `migration_id`.
- Same ID and same normalized commit digest: return the existing result.
- Same ID and different digest: `migration_conflict`.
- `reconcile` and `rollback` can be retried safely.
- `rollback` already completed: return the existing `rolled_back` state.
- `rollback` already committed: refuse, delete no data.

## docs/knowledge/004-security-and-operations.md

Source: https://github.com/CoreMatch/Scribe/blob/main/docs/knowledge/004-security-and-operations.md

# Security and operational constraints

## Credentials

- Plaintext passwords exist only in the memory of the current authenticate/signout/commit request; the target Core stores only the normal credential hash.
- signout shares the in-process serial lock with migration of the same normalized identifier, covering snapshot capture through migration completion and binding routing, and the pending check through the end of the signout upstream call.
- Writing to Redis, databases, access logs, audit logs, error contexts, traces, metrics labels and crash dumps is forbidden.
- Writing raw multipart request bodies or complete authentication requests to debug logs is forbidden.
- Error reports record only the migration ID, phase and stable error code.
- Old accessToken/clientToken are not stored; if they must be stored for diagnostics, store only an irreversible digest with a short TTL.

## Network and resources

- All Scribe-to-upstream traffic uses TLS with hostname and certificate verification.
- authenticate and signout are rate-limited before expensive work, using independent token buckets and the directly connected source IP; request headers such as `X-Forwarded-For` are not trusted.
- signout over-limit returns the standard `429 TooManyRequestsException` without accessing pending state or the upstream; `Retry-After` is rounded up to the second based on the time needed to replenish one token, to avoid premature retries under low-rate configurations.
- Uploads set total request size, per-file size, decompressed pixel count and concurrency limits.
- Texture downloads are forbidden from accessing loopback, link-local, private-network and cloud metadata addresses; each redirect is revalidated.
- DNS rebinding is prevented by pinning and validating the resolution result at connection time.
- PNG decoding limits dimensions, pixel count, memory and execution time.
- Normalized assets strip unnecessary metadata such as EXIF, iTXP and color profiles.

## Redis

Redis is the migration staging area, not the source of truth for accounts. Recommendations:

- Set a short TTL on migration packages, for example 24 hours.
- Use separate keys for assets and snapshots, and SHA-256 for commit digests.
- Use CAS/version numbers for state updates, to avoid duplicate workers applying at the same time.
- Do not store passwords, complete tokens or signing private keys.
- Enable TLS, ACL and persistence policies in production; even if Redis is lost, only reconcile may be triggered, and commit state must not be guessed.

## Signing keys

- The first version does not require Scribe to maintain signing private keys.
- Armorial reuses the normal texture pipeline inside migration commit, generates and signs the textures property, and provides public texture URLs.
- Scribe only verifies the old signed profile and transparently proxies `signaturePublickey` in the root metadata.
- Private keys must not be written to Git, images, logs or Redis.

## Recovery and reconciliation

- The first version scans migrations and restores recoverable states only at process startup, and does not run a periodic recovery worker; HTTP is not listened on before recovery completes.
- Reconciliation compares the migration log, Core user, Yggdrasil profile and asset records.
- Before rebinding committed records, Core ownership and ID, account, fixed profile, staged asset digest and resource existence must match completely; missing, extra, duplicate or identity-mismatched items all fail closed.
- `ROLLING_BACK` and `ROLLED_BACK` re-run authoritative reconciliation and validate the rollback list on every startup; staging must not be deleted based solely on Redis state.
- Before automatic rollback, atomically write the authoritative Core UUID/ownership and migration-owned account ID to Redis; after rollback and on restart, compare item by item, allowing absence when Core/account has not been allocated. Existing Core users must still exist, and migration-created Core users must have been deleted by Core compensation; missing or changed identity fails closed.
- The coordinator is the sole authority on commit state; Core stores no independent committed marker and compensates only users newly created by this migration, by exact `created_by_migration_id`.
- When resources exist but ownership is unclear, the state is unknown, or identity does not match the staging package, stop automatic rollback and alert.
- Committed migrations may only be rebound and locked using authoritative results, and may not be rolled back; missing results or drift keeps them blocked.
- Rollback must be retryable and delete only resources explicitly created by this migration.
- Existing Core accounts are permanently retained, even if their username changes later.
- While the migration result is not definitive, signout stays blocked and does not cancel the migration or modify the old upstream's credential state.

## Token binding retention

- SQLite stores only irreversible token digests.
- The retention period must cover the upstream token's maximum validity and is configurable via `SCRIBE_TOKEN_BINDING_TTL`.
- Expired mappings are treated as absent at query time and cleaned up at process startup; no periodic token-cleanup worker runs.

## Observability

Allowed to record:

- migration_id, phase, duration, result, target service, stable error code.
- Do not use usernames, emails, UUIDs, passwords, tokens or texture URLs as high-cardinality metrics labels.

## Metrics

- `GET /metrics` outputs Prometheus text format; in production, restrict scrape sources at the network layer.
- `scribe_authentication_decisions_total{outcome,reason}` records first-authentication race results.
- `scribe_authentication_blocked_total{reason}` records blocking caused by the migration gate or binding failures.
- `scribe_migration_operations_total{result,phase}` and `scribe_migration_duration_seconds{result,phase}` record migration results, failure phases and durations.
- `scribe_migration_failures_total{reason,phase}` distinguishes asset, credential and profile conflicts, as well as timeouts, upstream and validation failures, by allowlisted reasons.
- `scribe_recovery_operations_total{result,state}`, `scribe_recovery_duration_seconds{result,state}` and `scribe_recovery_scans_total{result}` record startup recovery.
- Label values use allowlists, with unknown values grouped as `unknown`; `migration_id` may only enter logs, not metric labels.
- Alert rules are in `deploy/alerts.yml`; handling procedures and the drill list are in `docs/runbook.md`.
- `SCRIBE_PURE_PROXY=true` is an old-upstream pure-proxy mode for emergency degradation only; it does not connect Redis/SQLite/Armorial, does not perform recovery or binding routing, and does not delete existing migration data.

## Alert conditions

- `UNKNOWN` state exceeds the threshold.
- reconcile/rollback fails repeatedly.
- Resources with unclear ownership.
- Abnormal asset conflict rate.
- Signature verification failures or elevated 5xx from Armorial texture endpoints.

## Go-live checks

- Both old and new upstreams are reachable, and the old upstream is reachable only internally.
- Armorial reconcile/rollback APIs are deployed; migration-created Core users are deleted by the coordinator calling Core compensation after authoritative confirmation of non-commit, and existing Core users do not participate in compensation.
- Redis and Armorial signing configurations are ready.
- The target authenticate has passed validation with the same UUID, skin, cape and signature.
- Rate limiting, timeouts, circuit breaking and fail-closed behavior have been drilled.
- Contract tests, race-state-machine tests and fault-injection tests pass.

## docs/knowledge/README.md

Source: https://github.com/CoreMatch/Scribe/blob/main/docs/knowledge/README.md

# Scribe project knowledge base

This knowledge base records Scribe's currently confirmed design facts, not unconfirmed implementation guesses. The authoritative external contract is at `/home/lnb/Desktop/HA/HA-Contract`; when local documents conflict with the contract, the contract prevails.

## Index

1. [System boundaries and invariants](001-system-boundary.md)
2. [Protocol endpoints and data mapping](002-protocol-inventory.md)
3. [Race and migration protocol](003-migration-protocol.md)
4. [Security and operational constraints](004-security-and-operations.md)

## Operations documents

- [Scribe operations Runbook](../runbook.md)
- [Prometheus alert rules](../../deploy/alerts.yml)
- [Grafana migration dashboard](../../deploy/grafana/dashboards/scribe.json)

## Core conclusions

- Scribe is a lazy-migration middleware layer that does not change the launcher API Root configuration.
- "Compatibility" only means transparent proxying of the in-scope Yggdrasil HTTP endpoints; it does not implement authentication, profiles, textures or Minecraft server-side business.
- The first-version public scope keeps the root endpoint and authserver; session-server does not enter the first version.
- The old upstream is a complete black box; only the standard Yggdrasil/authlib-injector external shape is used.
- The new upstream is fixed to Armorial.
- The first authentication is raced, and the winner receives a permanent binding.
- When the user has expressed no objection, an Armorial account with valid credentials but no profile is imported by default.
- Migrate only this `selectedProfile` and the current skin/cape.
- Passwords are not persisted; nothing may be written to the database before commit.
- Scribe accesses only the Yggdrasil service, never Core directly.
- Armorial reuses the normal texture pipeline inside migration commit, issues the textures property and provides public texture URLs; Scribe does not proxy textures or maintain signing private keys.
- Asset or credential conflicts must fail closed.
- Migration logs, reconcile and rollback ensure no residual dirty data after failure.
- The first version is single-instance and restores migrations only at startup.
