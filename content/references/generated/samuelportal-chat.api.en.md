---
title: SamuelPortal-Chat API and contract documentation
url: https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/docs/adr/0001-first-person-portal-without-self-proof.md
publishedAt: 2026-11-30
summary: No repository description.
tags: SamuelPortal-Chat
lang: en
status: canonical
source: github
topic: api
repo: SamuelCheston/SamuelPortal-Chat
branch: main
fetchedAt: 2026-11-30T09:56:02.204Z
---
# SamuelPortal-Chat API and contract documentation

> Source: https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/docs/adr/0001-first-person-portal-without-self-proof.md
> Repository: SamuelCheston/SamuelPortal-Chat
> Branch: main
> Description: No repository description.
> Topics: n/a
> Last updated: 2026-11-30
> Fetched at: 2026-11-30T09:56:02.204Z
## docs/adr/0001-first-person-portal-without-self-proof.md

Source: https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/docs/adr/0001-first-person-portal-without-self-proof.md

# ADR 0001: A first-person portfolio portal without visitor self-verification

- Status: Accepted
- Date: 2026-11-29

## Context

The portal presents Samuel's projects, ecosystems and games to visitors. The reference material is curated by the owner; the portal does not need to turn every answer into an evidence review, nor does it need visitors to check whether the assistant stays faithful to the material.

## Decision

- The portal presents projects in Samuel's first person, with a direct and specific tone, without customer-support phrasing.
- Project overviews are introduced by series; ecosystem questions explain composition and relationships; an explicit project name goes into single-project details.
- Answers do not output citation numbers, source lists, supporting passages, verification prompts or generic AI disclaimers.
- A gap in the material is not a reason to end the answer: first answer what the retrieved material can confirm, then specifically state which details still cannot be confirmed; do not explain the retrieval process, do not list suggestions for adding material, and do not close with a single sentence such as "there is no public complete introduction".
- Project links are only exploration entry points for visitors who ask for them; when local evidence is insufficient, the portal may fetch public material from allowlisted links as needed to support an answer.
- Internal retrieval, fact boundaries, prompt-injection protection and privacy notices are retained.

## Consequences

Answers are shorter and visitors focus on the work itself. Responsibility for material completeness lies with the portal maintainers; online supplements use only the sources listed by the maintainers, and never output a verification list to visitors or prove that the material is correct.

## Revision history

- 2026-11-30: Revised item 4 of Decision. The original text said "when material is missing, use a single objective sentence", which conflicted with item 8 of the system prompt in `lib/prompt.ts` ("a gap in the material is not a reason to end the answer... do not close with 'there is no public complete introduction'") and with the same rule in `content/skills/portal-fixed/SKILL.md`; following the current code, it was changed to first answer what can be confirmed, then specifically state which parts cannot be confirmed.
