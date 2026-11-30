---
title: Scribe documentation
url: https://github.com/CoreMatch/Scribe/blob/main/docs/roadmap.md
publishedAt: 2026-11-27
summary: No repository description.
tags: Scribe
lang: en
status: canonical
source: github
topic: docs
repo: CoreMatch/Scribe
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# Scribe documentation

> Source: https://github.com/CoreMatch/Scribe/blob/main/docs/roadmap.md
> Repository: CoreMatch/Scribe
> Branch: main
> Description: No repository description.
> Topics: n/a
> Last updated: 2026-11-27
> Fetched at: 2026-11-30T09:56:02.204Z
## docs/roadmap.md

Source: https://github.com/CoreMatch/Scribe/blob/main/docs/roadmap.md

# Scribe Roadmap

Status: the M1–M6 core flows on the Scribe side are implemented; M0 contract freezing is complete, and M7 canary rollout and external-environment acceptance are still in progress. This document defines the implementation order and acceptance criteria.

## Current implementation decisions

- The first version is a single-instance temporary deployment, without horizontal scaling.
- Scribe's "compatibility" only means transparent proxying of the in-scope Yggdrasil HTTP endpoints; it does not implement authentication, profiles, textures or Minecraft server-side business.
- The first public scope keeps the root endpoint and authserver; session-server does not enter the first version.
- When the user has not expressed an objection, the combination of "valid Armorial credentials but no profile, plus a migratable profile on the old upstream" is migrated by default.
- Within the migration commit, Armorial reuses the normal texture pipeline and is responsible for signing and public texture URLs; Scribe does not proxy textures or hold signing private keys.
- The first version only restores migrations at startup; token-digest bindings are cleaned up according to a configurable retention period.
- `/metrics` exposes low-cardinality authentication, migration and recovery metrics; values outside the label allowlist are uniformly grouped as `unknown`.
- While the migration result is not definitive, signout stays blocked, and is serialized with the migration snapshot, commit and routing window of the same normalized identifier.
- authenticate and signout use independent per-source-IP rate-limit buckets; signout over-limit returns the standard `429 TooManyRequestsException`.

## M0: contract freezing and design review

Deliverables:

- Freeze the race rules, migration scope, state machine and error codes.
- Register the migration commit/reconcile/rollback endpoints in HA-Contract.
- Specify the placeholder email, Core username, fixed profile UUID and `skin_sync=false`.
- Add temporary drift exemptions for planned endpoints, and remove them in the same batch when the corresponding implementation lands.

Acceptance:

- OpenAPI validity passes.
- business API drift passes.
- All error codes are registered before use.
- ADRs, the knowledge base and contracts have no conflicts.

Completion record (2026-11-26): HA-Contract `66b165a` registered the migration endpoints, error codes and the authoritative `user` contract; OpenAPI validity, business API drift/self-test, field drift and consumer URL checks all passed. After Armorial `e706012` and HRPAuth-Yggdrasil-API `31c7a66` landed, the drift exemptions of the planned routes were removed in the same batch.

## M1: Scribe base gateway and permanent binding

Deliverables:

- Proxy root metadata, authenticate, refresh, validate, invalidate, signout.
- Forced re-authentication policy.
- Binding storage with atomic CAS updates.
- Timeouts, rate limiting, circuit breaking, unified error mapping.

Acceptance:

- Bound users only access the winning upstream.
- Unknown state does not bind.
- Failed requests do not switch existing bindings.
- Standard 403/204/401 semantics remain unchanged.

## M2: authentication race and migration gate

Deliverables:

- Run old and new authenticate in parallel.
- Determine the winner by `selectedProfile`.
- The `NEW_WINS`, `MIGRATE_REUSE_CORE`, `MIGRATE_CREATE_CORE`, `BLOCK_RETRY`, `NO_BINDING` state machine.
- Block the user's other requests while migration is incomplete.

Acceptance:

- Cover all branches of the ADR race table.
- New-upstream timeouts, 5xx and malformed responses all fail closed.
- Users with a completed Armorial profile are not migrated.
- Repeated authentication by the same user does not migrate repeatedly.

## M3: snapshot, normalization and asset migration

Deliverables:

- Fetch the signed profile and textures property.
- SSRF-safe texture download.
- PNG validation, metadata stripping, RGBA normalization and pixel digest.
- Asset conflict matrix.
- Armorial reuses the normal texture-upload pipeline inside the migration commit.
- Verify the signature and assets of the migrated profile.

Acceptance:

- Identical pixels with different encodings are not misjudged as conflicts.
- Asset conflicts write nothing to the database and stay blocked.
- Migrated profiles pass unsigned=false signature verification.
- Texture URLs provided by Armorial remain accessible after the old upstream internalizes them.

## M4: Redis staging and Armorial atomic commit

Deliverables:

- Redis snapshots, assets, commit digests and migration logs.
- Armorial `POST /internal/migrations/commit`.
- Core user creation/reuse and placeholder email semantics.
- Fixed-UUID profile creation.
- Return the new Armorial authenticate session and authoritative user information.

Acceptance:

- No half-finished data in the database before commit.
- Plaintext passwords never enter Redis or logs; Core stores only normal credential hashes.
- The same migration_id with the same digest is idempotent; different digests conflict.
- A successful migration with the same UUID, username and assets can be verified repeatedly.
- `skin_sync=false` is not overwritten by registration logic.

## M5: Reconcile, rollback and recovery

Deliverables:

- Armorial reconcile/rollback endpoints.
  - Implemented strict service scope, actual resource verification, ownership validation and idempotent rollback; committed migrations are always refused rollback.
- Core compensation endpoint by migration_id.
  - Confirmed that the Yggdrasil coordinator exclusively decides commit; Core adds no independent committed marker and only compensates the users newly created in this run according to exact migration ownership.
- Scribe startup scan and recovery; the first version does not run a periodic recovery worker.
  - Implemented pre-listen recovery, rebinding after verifying the complete committed resource list, cleanup of rolled_back after authoritative reconciliation on each startup, and idempotency tests for repeated startups against real Redis/SQLite.
  - committed must match Core ownership and ID, account, fixed profile and staged asset digest item by item; on unknown results, missing authoritative results or resource drift it stays blocked and creates no permanent binding.
  - `ROLLING_BACK` and `ROLLED_BACK` recheck the rollback list on every restart; before calling rollback it persists the authoritative Core/account identity, allows absence when Core/account has not been allocated, and when identity changes, unexpected resources appear or old records lack identity it retains the staging and fails closed.
- Resource ownership verification and alerts.
  - Before automatic rollback it verifies Core ownership, fixed profile and staged asset identity; after an authoritative rolled_back, Core users newly created by the migration must not exist and pre-existing Core users must still exist, otherwise it fails closed.

Acceptance:

- Faults injected at every apply stage are recoverable.
- Uncommitted migrations ultimately leave no residual resources.
- Existing Core accounts are not deleted.
- Committed migrations refuse rollback.
- Repeated reconcile/rollback is safely idempotent.
- Repeated startups do not migrate repeatedly; HTTP is not listened on before recovery completes.
- Committed records lacking authoritative results or with drift do not establish bindings, stay blocked and alert.

## M6: security hardening and operationalization

Deliverables:

- TLS, certificate verification, rate limiting and resource budgets.
  - authenticate and signout each use an independent rate-limit bucket, and keys are taken only from the directly connected source IP, without trusting proxy addresses in request headers.
- Redis ACL/TLS/TTL.
- Token-digest binding retention period and startup cleanup.
- Metrics, log redaction and alerting.
  - `/metrics` provides authentication race, blocking, migration phase/duration and startup recovery metrics; `deploy/alerts.yml` provides alert rules.
- Operations runbook and fault drills.
  - `docs/runbook.md` provides go-live checks, incident handling, startup recovery and a drill list; `make verify-container` provides credential-free Compose/image/pure-proxy smoke checks; drills in the pre-release environment still need to be executed.

Acceptance:

- Security review finds no high-severity issues.
- Fault injection proves fail closed.
- Log scans show no plaintext passwords, tokens or private keys.
- Metric labels contain only allowlisted enumerations, with no migration_id, usernames, UUIDs, passwords, tokens or texture URLs.
- Expired token bindings no longer participate in routing, and startup cleanup can run repeatedly.

## M7: canary rollout and migration observability

Deliverables:

- Enable for a small traffic share.
- Build dashboards by migration result, conflict, failure phase and recovery duration.
  - `deploy/grafana/dashboards/scribe.json` provides an importable dashboard covering authentication decisions, migration phases/durations, allowlist conflict reasons and startup recovery.
- An emergency switch back to pure-proxy mode; the emergency switch does not delete committed migrations.
  - `SCRIBE_PURE_PROXY=true` is implemented: all public endpoints proxy directly to the old upstream, without connecting migration dependencies, running recovery or binding routing; this mode does not guarantee seamless access for migrated users and is only an emergency degradation measure.
- Collect standard-protocol compatibility feedback.

Acceptance:

- Launchers need no configuration changes.
- All subsequent requests from successfully migrated users route to Armorial.
- Users with failed migrations remain blocked or are handled by an explicit policy, without silent data divergence.
- Contract tests and drift checks continue to pass.

## Explicitly deferred

- Public session-server endpoints.
- Placeholder email claiming and password recovery.
- Multi-profile migration.
- Non-Yggdrasil data migration.
- Absorbing WinnerProxy premium identities.
- Account-deletion recovery.
- UUID regeneration.
- Reworking the Core `users.email` / `users.username` database unique indexes and soft-delete uniqueness; this round keeps the existing semantics.

## docs/runbook.md

Source: https://github.com/CoreMatch/Scribe/blob/main/docs/runbook.md

# Scribe operations Runbook

## Scope

The first version of Scribe is a single-instance, temporarily deployed lazy-migration facility. It only transparently proxies the root endpoint and authserver endpoints, does not implement authentication, profiles, textures or Minecraft server-side business, and does not run a periodic recovery worker.

This Runbook covers go-live checks, day-to-day observability, startup recovery, incident handling and drills. Armorial's internal migration contract remains the authoritative source for commit, reconcile and rollback behavior.

## Invariants that must not be broken

- No permanent binding is created before migration succeeds, and no half-finished data is written to SQLite.
- Plaintext passwords exist only in the current request's memory and never enter Redis, SQLite, logs, traces, metric labels or error reports.
- Redis is the migration staging area, not the source of truth for accounts; unknown states must not be "fixed" by deleting staged data.
- Existing Core accounts must not be deleted or overwritten; rollback may only delete resources explicitly created by this `migration_id`.
- `COMMITTED` may not be rolled back; when the result is unknown, stay blocked, especially for signout.
- signout shares the in-process serial lock with migration of the same normalized identifier; the lock covers snapshot capture through migration completion and binding routing, and also signout's pending check through the end of the upstream call.
- authenticate and signout use independent rate-limit buckets counted by the directly connected source IP; signout over-limit returns `429 TooManyRequestsException` with `Retry-After: 1`.
- When a committed migration lacks authoritative results, has resource drift or unclear ownership, no permanent binding is established and no automatic rollback is performed.
- Permanent bindings do not expire with token digests; the token retention period must cover the upstream token's maximum validity.
- The first version must not start a second Scribe instance sharing the same SQLite file or Redis migration namespace.

## Pre-launch checks

1. Confirm the old upstream has moved to an internal address and Scribe takes over the original public Root; launchers need no configuration changes.
2. Confirm `SCRIBE_PUBLIC_BASE_URL`, `SCRIBE_LEGACY_BASE_URL` and `SCRIBE_ARMIORIAL_BASE_URL` are all HTTPS and contain no path, query or fragment.
3. Confirm Redis uses `rediss://`, certificate and hostname verification pass, and the ACL allows only the key space Scribe needs; `skip_verify` must not be enabled.
4. Confirm `SCRIBE_MIGRATION_SERVICE_TOKEN` is injected only into the Scribe process and trusted operations hosts, not written into images, Git or shared logs.
5. Confirm the SQLite path is on a persistent volume and writable by the non-root container user; back up the existing database before upgrading.
6. Confirm `SCRIBE_TOKEN_BINDING_TTL` covers the upstream access token's maximum validity.
7. Confirm `SCRIBE_WRITE_TIMEOUT` is not less than `SCRIBE_MIGRATION_TIMEOUT`.
8. Confirm Armorial reuses the normal texture pipeline inside commit and returns the migrated authoritative session and user information.
9. Confirm Prometheus can scrape `/metrics` from a trusted network, and change the `job="scribe"` label in `deploy/alerts.yml` according to the actual environment.
10. Run `make verify`; on the release machine also run `make verify-container` to verify the Compose structure, image build, read-only non-root run, pure-proxy forwarding and log redaction, and complete the fault drills at the end of this document in the pre-release environment. This check requires Docker Compose, OpenSSL, Python 3 and curl, and uses no real credentials.

## Startup and health checks

Container deployment:

```bash
docker compose -f deploy/compose.yaml up --build -d
docker compose -f deploy/compose.yaml logs --since=10m scribe
```

For bare-binary deployment, start `scribe` with the deployment environment's process manager, ensuring the working directory and the parent directory of `SCRIBE_SQLITE_PATH` are writable.

Health checks:

```bash
curl -fsS "$SCRIBE_PUBLIC_BASE_URL/healthz"
curl -fsS "$SCRIBE_PUBLIC_BASE_URL/readyz"
curl -fsS "$SCRIBE_PUBLIC_BASE_URL/metrics"
```

- `/healthz` only indicates the process can respond.
- `/readyz` also checks Redis and SQLite; when it returns `503`, do not accept new migrations.
- `/metrics` contains only low-cardinality aggregates; production should still restrict scrape sources at the network layer.

With `SCRIBE_PURE_PROXY=true`, the root endpoint and all authserver endpoints forward directly to the old upstream, without JSON parsing, racing, migration or binding routing. This mode does not connect to Redis, SQLite or Armorial, and does not perform startup recovery; `/readyz` only indicates the process can respond.

In normal migration mode, startup first performs a Redis staging scan and recovery, then starts listening on HTTP. If the scan fails, the process exits; if recovering a single record fails, it logs `migration recovery blocked`, counts `result="blocked"` and continues with other records. committed is rebound only when Core ownership and ID, account, fixed profile and staged asset digest all match completely with no drift; before automatic rollback the authoritative Core UUID/ownership and account ID from reconciliation are written to Redis, and `ROLLING_BACK`/`ROLLED_BACK` re-reconcile and compare this rollback identity item by item on every startup. On unknown states, missing pre-existing Core users, a migration-created Core user still existing after rollback, identity or asset mismatches, old records missing rollback identity, or committed records lacking authoritative results, it does not automatically roll back, delete staging or establish bindings.

## Normal migration observability

A migration should produce the following stable fields or metrics:

- Authentication decision: `scribe_authentication_decisions_total{outcome="MIGRATE_REUSE_CORE"}` or `MIGRATE_CREATE_CORE`.
- Migration success: `scribe_migration_operations_total{result="success",phase="bookkeeping"}`.
- Migration duration: `scribe_migration_duration_seconds_*`.
- Log: `migration applying`, followed by establishing the Armorial permanent binding and token-digest binding.

`migration_id` may appear in logs for correlation with Armorial, but must not be a metrics label. Request bodies, passwords, tokens, user properties or texture URLs must not be attached to logs.

## Alerts

`deploy/alerts.yml` provides the following Prometheus rules:

- Scribe instance unreachable.
- Migration failures, asset conflicts, high p95 latency.
- Startup recovery blocked, `UNKNOWN` state present.
- Continuous blocking due to unknown Armorial target state.
- Unknown migration index state.
- SQLite binding or token binding failures.

A Redis scan failure at startup makes the process exit before exposing `/metrics`, so detect it via `ScribeDown` and process/container exit logs; do not rely on `scribe_recovery_scans_total{result="failed"}`, which is not exposed during that startup.

Asset conflicts can be observed separately via `scribe_migration_failures_total{reason="asset_conflict"}`; Armorial texture endpoint 5xx and signature-verification failures still need alerts combined with Armorial-side metrics.

## Migration dashboard

`deploy/grafana/dashboards/scribe.json` is an importable Grafana dashboard covering authentication decisions, migration results and phases, allowlist failure reasons (including asset conflicts), migration p95 duration, blocking reasons, startup recovery status and recovery p95 duration. When importing, select the Prometheus data source and set the `Prometheus job` variable to the actual `scribe` scrape job.

The dashboard uses only low-cardinality operational labels and contains no usernames, emails, UUIDs, passwords, tokens or `migration_id`. Startup scan failures occur before `/metrics` is exposed, so still rely on `ScribeDown` and process exit logs.

## Incident handling

### Redis unavailable

Symptom: `/readyz` returns `503`, and authentication shows `migration_state_unknown` or `target_state_unknown`; if it happens during the startup scan, the process exits.

Handling:

1. Keep users blocked and create no new bindings.
2. Check Redis TLS, certificates, ACL, network and capacity.
3. After Redis recovers, restart the single Scribe instance so startup recovery rescans.
4. Do not delete `scribe:migration:*` keys or identifier indexes to bypass unknown states.

### SQLite unavailable or volume corrupted

Symptom: `/readyz` returns `503`, and `binding_lookup_failed`, `permanent_binding_failed` or token binding failures appear.

Handling:

1. Stop accepting new authentications; check the process user, directory permissions, disk space and file locks.
2. Restore from the most recent safe backup; preserve the current database file for forensics before restoring.
3. If Armorial has committed but SQLite binding failed, do not hand-write a guessed binding; startup recovery rebinds using the identifier hash and authoritative commit result.
4. Do not delete the database to force a re-race.

### Armorial timeout, 5xx or malformed response

Symptom: `BLOCK_RETRY` and `target_state_unknown` increase.

Handling:

1. Confirm no new permanent bindings or migration commits.
2. Check Armorial health, TLS, circuit breaking and response contract.
3. After recovery, let users re-authenticate; do not automatically re-decide in favor of the old upstream.
4. If the request has entered commit, handle it as a migration failure or startup recovery; do not conclude it was uncommitted merely because the client timed out.

### Old upstream unavailable

Symptom: when Armorial credentials are valid but there is no profile, a `legacy_unavailable` block appears.

Handling:

1. Restore the old upstream's protocol endpoints and TLS.
2. Do not import incomplete snapshots or establish permanent bindings.
3. For users who already have permanent bindings, Scribe still only accesses their winning upstream and does not re-race.

### Commit failure or lost response

Symptom: `scribe_migration_operations_total{result="failed",phase="commit"}`, and the staging state enters `RECONCILING`.

Handling:

1. Keep users blocked; signout does not lift the block.
2. Record the `migration_id` from the logs and obtain the authoritative state through Armorial reconcile.
3. If committed, wait for startup recovery to complete the Armorial binding and enter `LOCKED`.
4. If not committed and resource ownership is clear, let Armorial rollback clean up local resources created in this run; migration-created Core users are deleted through Core compensation, while pre-existing Core accounts are always retained.
5. If Core compensation fails or returns an ownership mismatch, stay blocked and alert; do not manually delete Core users.
6. If ownership is unclear or the state is unknown, stop automatic rollback and alert.

### Asset conflict

Symptom: Armorial returns `migration_asset_conflict`, and Scribe records a commit-phase failure.

Handling:

1. Do not overwrite the target skin or cape.
2. Compare the normalized RGBA pixel digests of both sides, not the PNG compressed bytes.
3. Have operations and the account owner confirm the target assets; the first version provides no automatic overwrite switch.
4. Uncommitted resources are rolled back per the migration contract, and pre-existing Core accounts are retained.

### Token digest expired

Symptom: the old token returns `403` on refresh/validate and idempotent `204` on invalidate; the permanent binding still exists.

Handling:

1. Confirm `SCRIBE_TOKEN_BINDING_TTL` covers the upstream token's maximum validity.
2. Have the user re-authenticate; bound users are still routed to their original winning upstream.
3. Expired mappings are cleaned up on the next startup; do not delete the permanent binding.

## Startup recovery flow

1. Confirm there is only one Scribe instance.
2. Check Redis, SQLite, Armorial and migration service credentials.
3. Start Scribe and observe `scribe_recovery_scans_total`, `scribe_recovery_operations_total` and recovery logs.
4. For blocked records, use the `migration_id` in the logs to query Armorial's authoritative state.
5. Committed records enter `LOCKED` after binding completes; uncommitted records have staging deleted after rollback; unknown records stay blocked.
6. When a committed record's reconcile returns no authoritative result, or returns resource drift, keep `COMMITTED` and keep users blocked; do not guess sessions, hand-write bindings or call rollback.
7. Before rebinding committed records, verify Core ownership and ID, account, fixed profile and staged asset digest item by item; any missing, extra, duplicate or identity-mismatched resource blocks it.
8. Before automatic rollback, verify that Core user ownership and ID, fixed profile and staged asset identity match, and atomically persist the authoritative Core UUID/ownership and account ID; `ROLLING_BACK` and `ROLLED_BACK` perform authoritative reconciliation again on restart, and staging must not be deleted if Core/account identity, absence semantics or the asset list do not match. After rollback, pre-existing Core users must still exist and migration-created Core users must not exist.
9. Repeated startups should be idempotent: `LOCKED` is not migrated again, verified rollback staging is deleted and no longer processed, and committed records with missing results or list drift stay blocked every time.

When a manual reconcile is needed on a trusted operations host, disable shell tracing and inject the service credential via environment variables:

```bash
set +x
curl -fsS -X POST \
  "$SCRIBE_ARMIORIAL_BASE_URL/internal/migrations/$MIGRATION_ID/reconcile" \
  -H "Authorization: Bearer $SCRIBE_MIGRATION_SERVICE_TOKEN"
```

Only when Armorial explicitly proves the migration was not committed and resource ownership is clear may you call `rollback` under the same contract. Do not call rollback on `COMMITTED`, and do not judge the state solely from Redis or client timeouts.

## Emergency stop and switch-back

When an emergency switch-back is needed, inject `SCRIBE_PURE_PROXY=true` into the single-instance deployment and restart Scribe. This mode transparently forwards the root endpoint and all authserver endpoints to `SCRIBE_LEGACY_BASE_URL`, does not connect to Redis, SQLite or Armorial, does not perform startup recovery, and does not read or write permanent bindings and token bindings. `/readyz` only checks process responsiveness and no longer indicates migration-dependency health.

Pure-proxy mode stops all migrations. Users already migrated to Armorial may have no corresponding old-upstream account or token, so it can only be used as an emergency degradation measure, not as a lossless rollback. To restore, set `SCRIBE_PURE_PROXY=false` and restart; normal mode performs startup recovery first, then listens on HTTP, and existing permanent bindings are not re-raced.

Before and after switching, do not delete SQLite, flush Redis or modify bindings. Committed migrations and permanent bindings must be retained; when necessary, first save logs, database and Redis state for reconciliation.

## Fault drills

All drills are performed only in the pre-release environment, using dedicated accounts and recoverable resources.

| Drill | Injection method | Expected result |
|---|---|---|
| Redis interruption | Briefly block the Redis port in the pre-release environment | `/readyz=503`, no new bindings; after recovery and restart, rescan |
| Armorial 5xx/timeout | Make a fault proxy in front of Armorial return 5xx or delay | `target_state_unknown`, users blocked, no migration writes |
| Commit response lost | Cut the connection after Armorial commits but before Scribe receives the response | Staging enters `RECONCILING`; after restart, reconcile, and committed records are only re-locked |
| Partial rollback | rollback returns migration resources that still exist | Staging is not deleted, completion is not claimed, and the recovery blocking metric triggers an alert |
| Repeated startup | Restart twice in a row for committed, rolled_back and missing-result records | No duplicate migration; rolled-back staging disappears; missing-result records stay blocked with no binding |
| Recovery list drift | reconcile returns a wrong account/profile/asset digest, or the rolled_back list still has remnants | No binding is established, staging is not deleted, and recovery operations count as blocked |
| signout vs migration race | Block migration snapshot/commit and the signout upstream call respectively | Subsequent operations on the same identifier wait for the former to complete and do not cross the pending gate |
| signout rate limiting | Call signout on the same source IP more than `SCRIBE_AUTH_BURST` times in a row | Returns `429 TooManyRequestsException`; authenticate quota is unaffected |
| Recovery blocks listening | Observe the listening port before startup recovery completes | The port is not connectable; listening starts only after the recovery scan completes, and the process exits if the scan fails |
| SQLite binding failure | Make SQLite writes fail after commit succeeds | Authentication returns `503`, no manual binding writes; after recovery, startup rebinds |
| Token expiration | Use a short TTL and wait for the mapping to expire | The old token cannot be routed, the permanent binding is retained, and routing after re-authentication is unchanged |
| Emergency pure proxy | Set `SCRIBE_PURE_PROXY=true` and restart | All public requests go only to the old upstream; startup still works when Redis/SQLite are unavailable; switching does not delete bindings or staging |
| Sensitive-information scan | Add canary strings to logs and metrics | Logs show no plaintext credentials; non-allowlisted metric labels are grouped as `unknown` |

After the drills, confirm: no new dirty bindings, no duplicate Core/profile, no leftover unknown staging, alerts can fire, and they can be traced back to `migration_id` from run records.
