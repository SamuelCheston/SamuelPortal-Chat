"""固定双语样本自检。覆盖保护项、结构保留、否定与年份、直通与不支持方向。

自检通过 `Service` 走完整排队、保护、分段、推理、还原与校验路径，用于安装后的
断网回放。
"""

from __future__ import annotations

from .engine import Engine
from .service import Service

SAMPLES: tuple[dict, ...] = (
    {
        "name": "zh-en-project-name",
        "target": "en",
        "text": "请告诉我 Vicar 的官网地址。",
        "terms": ["Vicar"],
        "status": "ok",
        "contains": ["Vicar"],
    },
    {
        "name": "zh-en-glossary-mapping",
        "target": "en",
        "text": "门户主页（可直接提问）：https://samuelcheston.com",
        "terms": ["门户主页=>Portal home page"],
        "status": "ok",
        "contains": ["home page", "https://samuelcheston.com"],
    },
    {
        "name": "zh-en-code-link-version",
        "target": "en",
        "text": "升级到 v2.1 之后，运行 `npm install`，详见 [文档](https://example.com/docs)。",
        "terms": [],
        "status": "ok",
        "contains": ["v2.1", "`npm install`", "https://example.com/docs"],
    },
    {
        "name": "zh-en-negation-year",
        "target": "en",
        "text": "HRPAuth v2.1 在 2027 年不支持哪些平台？",
        "terms": ["HRPAuth"],
        "status": "ok",
        "contains": ["HRPAuth", "v2.1", "2027"],
    },
    {
        "name": "zh-en-table-links",
        "target": "en",
        "text": "| 项目 | 链接 |\n| --- | --- |\n| Vicar | https://example.com/vicar |",
        "terms": ["Vicar"],
        "status": "ok",
        "contains": ["Vicar", "https://example.com/vicar", "|"],
    },
    {
        "name": "zh-en-code-block",
        "target": "en",
        "text": "先运行下面的命令：\n\n```sh\nnpm run build\n```\n\n然后重启服务。",
        "terms": [],
        "status": "ok",
        "contains": ["```sh", "npm run build", "```"],
    },
    {
        "name": "en-zh-project-name",
        "target": "zh",
        "text": "Vicar does not support WeChat.",
        "terms": ["Vicar"],
        "status": "ok",
        "contains": ["Vicar"],
    },
    {
        "name": "en-zh-formula",
        "target": "zh",
        "text": "Is 2 + 3 = 5 correct?",
        "terms": [],
        "status": "ok",
        "contains": ["2 + 3 = 5"],
    },
    {
        "name": "passthrough-english",
        "target": "en",
        "text": "Tell me a joke.",
        "terms": [],
        "status": "passthrough",
        "contains": [],
    },
    {
        "name": "undetermined-formula",
        "target": "en",
        "text": "2 + 3 = 5",
        "terms": [],
        "status": "passthrough",
        "contains": [],
    },
    {
        "name": "unsupported-japanese",
        "target": "en",
        "text": "こんにちは、元気ですか。",
        "terms": [],
        "status": "unsupported",
        "contains": [],
    },
)


def run(engine: Engine) -> dict:
    service = Service(engine)
    results: list[dict] = []
    try:
        for index, sample in enumerate(SAMPLES):
            response = service.translate(
                f"selftest-{index}",
                [{
                    "id": sample["name"],
                    "purpose": "faq",
                    "source": "auto",
                    "target": sample["target"],
                    "text": sample["text"],
                    "budgetMs": 20000,
                }],
                sample["terms"],
            )
            item = response["results"][0]
            problems: list[str] = []
            if item["status"] != sample["status"]:
                problems.append(f"status {item['status']} != {sample['status']}")
            for needle in sample["contains"]:
                if needle not in item["text"]:
                    problems.append(f"missing {needle}")
            results.append({
                "name": sample["name"],
                "ok": not problems,
                "status": item["status"],
                "failure": item["failure"],
                "elapsedMs": item["elapsedMs"],
                "problems": problems,
            })
    finally:
        service.close()
    return {
        "version": engine.version(),
        "directions": engine.health()["directions"],
        "ok": all(result["ok"] for result in results),
        "results": results,
    }
