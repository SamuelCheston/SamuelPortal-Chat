---
title: BS2HA documentation
url: https://github.com/CoreMatch/BS2HA/blob/main/docs/design.md
publishedAt: 2026-11-28
summary: Migration tool that converts a Blessing-Skin-Server database and textures into HRPAuth format, with guided TUI setup and signing-key generation.
tags: blessing-skin, cli, database-migration, go, ha-ecosystem, hrpauth, migration, minecraft, skin, tui
lang: en
status: canonical
source: github
topic: docs
repo: CoreMatch/BS2HA
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# BS2HA documentation

> Source: https://github.com/CoreMatch/BS2HA/blob/main/docs/design.md
> Repository: CoreMatch/BS2HA
> Branch: main
> Description: Migration tool that converts a Blessing-Skin-Server database and textures into HRPAuth format, with guided TUI setup and signing-key generation.
> Topics: blessing-skin, cli, database-migration, go, ha-ecosystem, hrpauth, migration, minecraft, skin, tui
> Last updated: 2026-11-28
> Fetched at: 2026-11-30T09:56:02.204Z
## docs/design.md

Source: https://github.com/CoreMatch/BS2HA/blob/main/docs/design.md

# Armorial BS2HA Migration design notes

## Goal

Build an offline migration tool:

- Input a BlessingSkin database SQL dump
- Input the BlessingSkin `textures/` directory
- Output an SQL file importable into Armorial
- Output a migration report

The goal is for the migrated Armorial to run independently, without depending on the old BS staying online.

## Phase-one scope

Phase one handles only the following target tables:

- `users`
- `profiles`
- `profile_properties`

Runtime data is not migrated:

- `sessions`
- `tokens`
- `oauth2_*`

## Inputs

Phase one supports the following parameter inputs:

1. `--bs-sql <path>`: BlessingSkin SQL dump (default: `./bs.sql`)
2. `--bs-textures <path>`: BlessingSkin texture directory (default: `./storage/textures`; texture migration is skipped if it does not exist)
3. `--ha-callback-url <url>`: Armorial callback base address, used to generate `textures.url`
4. `--ha-private-key <path>`: path to the Armorial private key file
5. `--ha-private-key-content <content>`: Armorial private key PEM content (paste directly supported)
6. `--ha-baseline-sql <path>`: Armorial Core database template file (default: `./ha-baseline.sql`, embedded and released automatically)
7. `--ygg-baseline-sql <path>`: Armorial Yggdrasil database template file (default: `./ygg-baseline.sql`, embedded and released automatically)
8. `--ha-out-sql <path>`: output Core SQL file path
9. `--ygg-out-sql <path>`: output Ygg SQL file path
10. `--out-report <path>`: output report file path

## Interaction design (TUI)

When required parameters are missing, the tool automatically starts an interactive interface (TUI):

- **High-contrast display**: compatible with various terminal color schemes.
- **Automatic path detection**: automatically scans the current directory for `bs.sql`, the texture directory and key files, and prompts the user to confirm first.
- **Automatic key generation**: if the user provides no key, the tool by default recommends and generates a new RSA 4096-bit private key and saves it.
- **Embedded resource release**: the program embeds standard Armorial database templates and automatically releases them to the current directory at runtime, achieving "zero-config" startup.

## Outputs

### 1. Armorial Core import SQL

Output the data required by the Core database:

1. `users`

### 2. Ygg import SQL

Output the data required by the Yggdrasil database:

1. `accounts`
2. `profiles`
3. `profile_properties`

### 3. Migration report

At minimum includes:

- number of imported users
- number of imported characters
- number of auto-filled characters
- number of discarded BS players
- number of imported texture properties
- whether any unsigned texture properties exist
- number of users with bcrypt passed through directly
- number of users forced into the password-reset flow
- conflicts / skipped items

## Core mapping rules

## 1. User mapping

The BS `users.uid` is retained directly as Armorial's `users.uid`.

Armorial newly generates:

- `users.uuid`

Migrate directly or reuse where possible:

- `email`
- `password`
- `permission`
- `ip`
- `last_sign_at`
- `register_at`
- `verified`
- `remember_token`

Default-value strategy:

- `cbh = 1`
- `mbe = 0`
- `regip = ip`
- `mojang_uuid = NULL`
- `totp = NULL`
- `2FA = 0`

## 2. "BS username" landing rules

`users.username` directly inherits the BS username.

For the currently supported BlessingSkin SQL dump structure, this value comes from `users.nickname`.

This no longer does:

- `nickname` derivation
- `email` local-part derivation
- `uid`-based username fabrication

Implementation requirements:

1. The migrator must read the user's canonical username from the BS input; for the current dump structure it reads `users.nickname` by default
2. That value is written directly into Armorial's `users.username`
3. If the user lacks a recoverable BS username, that user row should be recorded in the report and treated as a failure, rather than automatically inventing a name

## 3. Player-to-character mapping

Executed according to the intent you confirmed:

1. If a BS user has only 1 player, keep that player directly
2. If a BS user has multiple players, keep only the player whose "name equals the BS username"
3. If no same-named player exists among multiple players, treat it as "no usable player"
4. If there is ultimately no usable player, automatically create a filler character whose name is the BS username

Notes:

- The filler character is a migration-layer behavior and is not written back to BS
- Discarded players must enter the report, never silently ignored

## 4. Texture mapping

BS's `textures.hash` naturally corresponds to the texture file name; phase one reuses that hash directly.

After migration:

- texture files are copied to Armorial's texture directory
- `profile_properties.name = 'textures'`
- `profile_properties.value` receives the base64 Yggdrasil textures payload
- URLs inside the payload must point to Armorial's `/textures/{hash}`

`profiles.model` rules:

- BS `steve` -> `default`
- BS `alex` -> `slim`
- no skin -> `default`

## 5. Password strategy

You have already changed this to a simpler strategy:

1. The migrator determines the BS current password method from the SQL
2. If BS is `BCRYPT`, `users.password` is passed through directly
3. If BS is not `BCRYPT`, no compatibility-verification migration is done; the user uniformly enters the password-reset flow

Database write rules:

- `BCRYPT` -> keep the original hash
- non-`BCRYPT` -> write the fixed invalid marker `BS2HA$RESET_REQUIRED`

This means:

- Phase one does not require Armorial to support multi-crypt
- Non-bcrypt legacy users cannot keep using their old password directly after migration
- `security.password_cost` only constrains bcrypt passwords newly generated or reset by Armorial

## 6. Signing requirements

So that migrated Yggdrasil profiles are immediately usable, the migration tool should sign the `textures` property with the Armorial private key.

When no private key is provided, an explicit "unsigned mode" may be kept for integration testing, but it should not be the production default.

## Recommended implementation shape

Recommended as a standalone CLI:

```text
bs2ha convert \
  --bs-sql ./bs.sql \
  --bs-textures ./textures \
  --ha-callback-url https://auth.example.com \
  --ha-private-key ./private_key.pem \
  --ha-out-sql ./ha-import.sql \
  --ygg-out-sql ./ygg-import.sql \
  --out-report ./ha-import-report.json
```

## Suggested implementation layers

1. `parser`: parse the target tables' `INSERT` statements in the BS dump
2. `staging`: build an internal intermediate structure
3. `mapper`: apply the user, character, texture and password mapping rules
4. `signer`: sign the textures property
5. `emitter`: output Armorial / Ygg SQL
6. `reporter`: output JSON / Markdown reports

## Current boundaries

Phase one explicitly does not do:

- runtime token migration
- OAuth2 client migration
- directly rewriting the old BS database
- depending on the old BS online API to supplement data
