# Quality loop

`run.mjs` rebuilds the 26 evaluation requests through the production retrieval
chain. It does not answer or score them.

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
protocol above mirrors that isolation.
