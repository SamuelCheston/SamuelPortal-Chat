"""引擎常量：规则版本、解码参数、用途表与批量上限。

这里的任何改动都会改变 `Engine.version()`，进而使 Portal 的版本化缓存失效。
"""

from __future__ import annotations

ENGINE_NAME = "portal-translator"
ENGINE_VERSION = "1.0.0"

# 保护、分段、还原与校验规则的版本。改动规则时递增。
RULES_VERSION = "2"

# 单段源文本的 SentencePiece 分词上限。模型位置编码上限为 512，留出余量。
MAX_SOURCE_TOKENS = 200
MAX_DECODING_LENGTH = 256

DECODE = {
    "beam_size": 4,
    "no_repeat_ngram_size": 3,
    "max_decoding_length": MAX_DECODING_LENGTH,
    "max_input_length": 512,
}

# 用途决定优先级（数值小者优先）与公共缓存权限，不改变翻译规则。
PURPOSES = {
    "chat_input": {"priority": 0, "cacheable": False},
    "chat_output": {"priority": 1, "cacheable": False},
    "query": {"priority": 2, "cacheable": False},
    "reference": {"priority": 3, "cacheable": True},
    "faq": {"priority": 4, "cacheable": True},
    "prewarm": {"priority": 5, "cacheable": True},
}

MAX_ITEMS_PER_REQUEST = 64
MAX_ITEM_CHARS = 20_000
MAX_BATCH_UNITS = 48
MAX_BUDGET_MS = 60_000
MAX_TERMS_PER_REQUEST = 512
MAX_TERM_CHARS = 128

DIRECTIONS = ("zh-en", "en-zh")


def decode_signature() -> str:
    return "beam{beam_size}-nr{no_repeat_ngram_size}-len{max_decoding_length}-in{max_input_length}-seg{max_source_tokens}".format(
        max_source_tokens=MAX_SOURCE_TOKENS, **DECODE
    )
