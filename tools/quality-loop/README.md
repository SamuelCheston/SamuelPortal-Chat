# Quality loop

- `gate.mjs`：一条命令跑完 26 题（重建请求 → 独立作答 → 独立评分 → 汇总）。用法与耗时见 [docs/quality-gate.md](../../docs/quality-gate.md)。
- `run.mjs`：只重建某一轮的 26 个请求，不答题、不评分。
- `build.mjs`：两者共用的请求重建逻辑。

## Fixed evaluation protocol

1. Build a round: `node tools/quality-loop/run.mjs <round> on`
   (remote retrieval needs `GITHUB_TOKEN`; use `off` only for local-only debugging).
2. Answer **each question in its own independent sub-session**. A sub-session
   must read exactly one `requests/Qxx.txt` and must not read other requests.
   Never batch multiple questions in one answering session: it lets evidence
   from one question leak into another and has produced fabricated dates and
   cross-question contamination in earlier rounds.
3. Score with a **fresh** sub-session that reads `questions.json`, the round's
   `meta.json`, the request evidence and the answers. The scorer must not be
   the answering session and must not reuse earlier scores.
4. Record the round number, remote mode, and the fact that answering was
   isolated per question alongside the scores.

The production route serves one request at a time; only the per-question
protocol above mirrors that isolation. `gate.mjs` automates the same isolation
with scripted model calls for repeatable regression runs; its scores are not
directly comparable to manual sub-session rounds.
