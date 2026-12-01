# 质量门禁（Quality Gate）

一条命令从干净检出跑完 26 道评测题，输出总分与逐题结果。用于判断一次改动有没有把回答质量拉低，不替代人工评审，也不调用生产服务。

## 快速开始

```bash
npm ci
cp .env.example .env.local   # 填 OPENAI_API_KEY，建议同时填 GITHUB_TOKEN
npm run quality:gate
```

连跑三轮看区间（推荐用于判断稳定性）：

```bash
npm run quality:gate -- --rounds 3
```

## 需要哪些环境变量

脚本会先加载 `.env.local` / `.env`，已经存在的环境变量优先。

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `OPENAI_API_KEY` | 是 | 答题与评分都走服务端模型。 |
| `OPENAI_BASE_URL` | 否 | OpenAI 兼容接口地址，默认 `https://api.openai.com/v1`。 |
| `OPENAI_MODEL` | 否 | 默认 `gpt-4o-mini`。想让分数与 `docs/research` 里的复评对齐，用 `deepseek-v4.1-flash`。 |
| `GITHUB_TOKEN` | 远端题必填 | 主动检索会多次调用 GitHub API；匿名配额只有 60 次/小时，基本不够一轮。可用 `gh auth token` 生成。 |
| `MOCK_MODEL` | 必须不是 `true` | 为 `true` 时生产只会返回示例回答，脚本会直接报错退出。 |

`CHUNK_TRANSLATION`、`QUERY_MODEL_TRANSLATION` 保持默认即可；它们会改变请求形态，分数不可与默认配置直接比较。

## 它做什么

1. 用生产检索链重建 26 道题的请求（`lib/retrieval.ts`、`lib/proactive-retrieval.ts`、`lib/context-budget.ts`、`lib/prompt.ts`）。
2. 每题一次独立的模型调用作答，不共享上下文，避免证据串题。
3. 每题一次全新的模型调用评分，输入是判据、`must` / `mustNot`、作答侧看到的 `reference_set` 和答案。
4. 输出逐题 `pass/fail`、总分、基础 20 题与检索 6 题分组、编造数、失败原因。

## 命令参数

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--rounds N` | `1` | 连跑 N 轮，输出均值与区间。稳定性判断用 3。 |
| `--remote on\|off` | `on` | 关闭远端只测本地资料题；检索 6 题会因此稳定失分。 |
| `--concurrency N` | `4` | 并发模型调用数，1–10。 |
| `--min SCORE` | 无 | 均值低于该分数时退出码为 1，供 CI 使用。 |
| `--label NAME` | 时间戳 | 输出目录名后缀，便于区分多次运行。 |

## 耗时

在开发机（Node 24、模型 `deepseek-v4.1-flash`、4 并发）实测：

- 单轮 26 题：干净检出首次约 **1–2 分钟**；缓存热后约 **30–60 秒**。
- `--rounds 3`：约 **2–4 分钟**。
- 旧版脚本在模型开启隐藏推理时会慢一倍以上；当前脚本会先发 `enable_thinking: false` 关闭推理，若接口不认这个字段则自动退回普通请求。

模型端延迟、GitHub 限流和是否命中缓存都会影响耗时。

## 输出在哪里

```
.quality-loop/gate-<label>/
  round-1/
    requests/Qxx.txt     本次作答侧看到的完整请求
    answers/Qxx.txt      模型答案
    scores.json          逐题评分
    judge-raw/           评分调用失败时的原始输出（正常时不存在）
  summary.json           每轮总分、均值、区间、耗时
  summary.md             同上，Markdown 版
```

`.quality-loop/` 已在 `.gitignore` 中，不会污染工作区。请求与答案按轮保留，便于复查失败题。

## 分数怎么读

- 总分 26 分；基础题 Q01–Q20、检索题 Q21–Q26 分开统计。
- 同一版本**连跑三轮看区间**，不要用单轮定生死。`deepseek-v4.1-flash`、远端开启时的实测区间是 **23–25**，三轮均值约 **24.3**。
- 校验阈值建议：均值低于 22，或任意一轮编造数大于 0，才停下来查。单轮少 1–2 分通常只是采样波动。
- 分数与模型强相关。换 `OPENAI_MODEL` 后必须重新建立基线，不能拿旧基线比较。
- 评分是模型判断，且比手工子会话更严（`mustNot` 里的“客服话术”“无依据断言”容易因措辞被判失败），所以不要拿这里的分与 `docs/research` 里 25.7 的复评分直接对齐。
- 质量门禁只回答“有没有明显退化”。回答是否真的像主人介绍作品，仍以人工评审为准。

### 干净检出实测（2026-12-01）

`feat/quality-gate` 在全新 worktree（无 `.quality-loop`、无 `.cache`）上，`npm ci` 后连跑三轮：

| 轮次 | 总分 | 基础 20 | 检索 6 | 编造 | 耗时 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 25 | 20 | 5 | 0 | 57s |
| 2 | 25 | 19 | 6 | 1 | 28s |
| 3 | 23 | 18 | 5 | 1 | 31s |

均值 24.3，区间 23–25；三轮合计约 2 分钟。失败集中在 Q18（英文总览缺系列起点）与 Q26（未覆盖工具 schema/辅助提示词），与手工复评的波动题一致，说明没有依赖未提交缓存或本地状态。

## 干净检出

门禁不依赖 `.quality-loop`、`.cache` 或任何未提交文件；干净检出只需要：

```bash
git clone <repo> && cd SamuelPortal-Chat
npm ci
export OPENAI_API_KEY=...
export GITHUB_TOKEN=$(gh auth token)
export OPENAI_MODEL=deepseek-v4.1-flash
npm run quality:gate -- --rounds 1
```

`.env.local` 不提交；CI 里用环境变量注入即可。

## 与手工子会话协议的关系

`tools/quality-loop/README.md` 里的“每题一个独立子会话、评分会话全新”仍是参考协议，用于研究性复评。`gate.mjs` 把同样的隔离用脚本化的模型调用实现，便于重复执行；两者不是同一套采样，分数不能逐题对齐。

手工重建请求仍可用：

```bash
node tools/quality-loop/run.mjs 21 on
```
