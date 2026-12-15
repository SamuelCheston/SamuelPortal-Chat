"""Markdown 解析、文本保护、分段、还原与校验。

保护项以裸字母数字哨兵 `Kx{n}X` 占位。实测括号、尖括号、章节号等带符号的哨兵会被
OPUS-MT 改写或丢弃，裸字母数字形式在两个方向的多种句位上稳定存活。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Callable, Iterable, Sequence

from .rules import MAX_SOURCE_TOKENS

# 模型偶尔把哨兵的大小写改写（例如 KX3X），匹配时忽略大小写。
SENTINEL = re.compile(r"(?i)kx(\d+)x")


class ProtectError(Exception):
    """译文未通过校验。"""


@dataclass
class Unit:
    literal: str | None = None
    masked: str = ""
    # 本片段内出现的哨兵编号到保护项原文的对应关系。
    protected: dict[int, str] = field(default_factory=dict)

    @property
    def translatable(self) -> bool:
        return self.literal is None


@dataclass
class Plan:
    units: list[Unit]
    natural: str


_INLINE_CODE = r"``[^`]+``|`[^`\n]+`"
_MATH = r"\$\$[^$]+\$\$|\$[^$\s][^$]*\$"
_AUTOLINK = r"<(?:https?|ftp)://[^>\s]+>"
_LINK_TARGET = r"(!?\[[^\[\]]*\]\()([^)\s]+)(\))"
_URL = r"(?:https?|ftp)://[^\s<>()\[\]{}\"'`]+"
_WWW = r"www\.[^\s<>()\[\]{}\"'`]+"
_EMAIL = r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+"
_PATH_ABSOLUTE = r"(?<![\w/.])(?:~|\.{1,2})?/(?:[\w.-]+/)*[\w.-]+"
_PATH_RELATIVE = r"(?<![\w/.])[\w.-]+(?:/[\w.-]+){2,}(?![\w/])"
_FILENAME = (
    r"(?<![\w/.])[\w-]+\.(?:md|markdown|json|ya?ml|toml|txt|go|py|js|mjs|cjs|ts|tsx|jsx|sh|bash|rs|java|kt|c|h|"
    r"cpp|hpp|html?|css|scss|lock|ini|cfg|conf|env|xml|csv|sql)(?![\w])"
)
_PLACEHOLDER = (
    r"\{\{[^{}\n]{1,64}\}\}|\{[A-Za-z_][\w.]{0,63}\}|\$\{[A-Za-z_]\w{0,63}\}|"
    r"%(?:\d+\$)?[-+ #0]*(?:\d+|\*)?(?:\.(?:\d+|\*))?[sdifgpouxXceEgGaA]|@[A-Za-z_]\w{0,63}|<[A-Z][A-Z0-9_]{1,31}>"
)
_VERSION = r"(?<![\w.])v?\d+\.\d+(?:\.\d+)*(?:-[A-Za-z0-9.]+)?(?![\w.])"
_DATE = r"(?<![\w])\d{4}-\d{2}-\d{2}(?![\w])|(?<![\w])\d{1,2}/\d{1,2}/\d{2,4}(?![\w])"
_FORMULA = (
    r"\d+(?:\.\d+)?\s*[+\-*/×÷=^]\s*\d+(?:\.\d+)?(?:\s*[+\-*/×÷=^]\s*\d+(?:\.\d+)?)*"
)
# 只保护符号单位。中文量词随数字一起保护会把汉字带进英文译文，改由模型翻译。
_UNIT = (
    r"(?<![\w.])\d[\d,]*(?:\.\d+)?\s*(?:%|％|‰|ms|s|min|h|Hz|kHz|MHz|GHz|B|KB|MB|GB|TB|PB|px|em|rem|pt|°C|℃|°)"
)
_FLAG = r"(?<![\w-])--?[A-Za-z][\w-]*(?![\w-])"
_NUMBER = r"(?<![\w.])\d[\d,]*(?:\.\d+)?(?![\w.])"

# 顺序即优先级：先匹配整体性更强的结构，后匹配零散数字。
RULES: tuple[tuple[re.Pattern[str], int | None], ...] = tuple(
    (re.compile(pattern), group)
    for pattern, group in (
        (_INLINE_CODE, None),
        (_MATH, None),
        (_AUTOLINK, None),
        (_LINK_TARGET, 2),
        (_URL, None),
        (_WWW, None),
        (_EMAIL, None),
        (_PATH_ABSOLUTE, None),
        (_PATH_RELATIVE, None),
        (_FILENAME, None),
        (_PLACEHOLDER, None),
        (_VERSION, None),
        (_DATE, None),
        (_FORMULA, None),
        (_UNIT, None),
        (_FLAG, None),
        (_NUMBER, None),
    )
)

_FENCE = re.compile(r"^\s*(?:```|~~~)")
_SHELL = re.compile(r"^\s*\$\s+\S")
_HORIZONTAL = re.compile(r"^\s*(?:[-*_]\s*){3,}$")
_REFERENCE_DEFINITION = re.compile(r"^\s*\[[^\]]+\]:\s*\S+")
_TABLE_SEPARATOR = re.compile(r"^[\s:|-]+$")
_PREFIX = re.compile(r"^(\s*(?:(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+|>\s+))+)")
_SENTENCE_END = re.compile(r"[。！？；!?;…]+[\"'”’）)]*|\.(?=[\s\"'”’）)]|$)")
_SAFE_BOUNDARY = re.compile(r"[ \t，、,；;：:]")
_HARD_BOUNDARY = re.compile(r"[ \t]")


def _apply(pieces: list[tuple[str, str]], pattern: re.Pattern[str], group: int | None,
           repl: str | None = None) -> list[tuple[str, str]]:
    result: list[tuple[str, str]] = []
    for kind, value in pieces:
        if kind != "t":
            result.append((kind, value))
            continue
        position = 0
        for match in pattern.finditer(value):
            start, end = match.span(group) if group else match.span()
            if start < position or end <= start:
                continue
            if start > position:
                result.append(("t", value[position:start]))
            result.append(("p", repl if repl is not None else value[start:end]))
            position = end
        if position < len(value):
            result.append(("t", value[position:]))
    return result


def _term_patterns(terms: Iterable[str]) -> list[tuple[re.Pattern[str], str | None]]:
    """术语支持 `原文` 与 `原文=>目标表达` 两种写法；后者命中后按目标表达回填。"""
    parsed: list[tuple[str, str | None]] = []
    for term in terms:
        source, sep, target = str(term).partition("=>")
        source = source.strip()
        if not source:
            continue
        parsed.append((source, target.strip() if sep and target.strip() else None))
    parsed.sort(key=lambda item: len(item[0]), reverse=True)
    patterns: list[tuple[re.Pattern[str], str | None]] = []
    for source, target in parsed:
        if re.search(r"[A-Za-z0-9]$", source):
            patterns.append((re.compile(r"(?<![\w-])" + re.escape(source) + r"(?![\w-])", re.IGNORECASE), target))
        else:
            patterns.append((re.compile(re.escape(source), re.IGNORECASE), target))
    return patterns


def mask(text: str, terms: Sequence[str]) -> tuple[str, list[str], int]:
    """返回哨兵化文本、保护项回填文本与哨兵起始编号。"""
    pieces: list[tuple[str, str]] = [("t", text)]
    for pattern, group in RULES:
        pieces = _apply(pieces, pattern, group)
    for pattern, target in _term_patterns(terms):
        pieces = _apply(pieces, pattern, None, target)
    items = [value for kind, value in pieces if kind == "p"]
    base = 1
    while any(re.search(rf"(?i)kx{base + index}x", text) for index in range(len(items))):
        base += 1
    masked_parts: list[str] = []
    index = 0
    for kind, value in pieces:
        if kind == "t":
            masked_parts.append(value)
        else:
            masked_parts.append(f"Kx{base + index}X")
            index += 1
    return "".join(masked_parts), items, base


def plain_text(masked: str) -> str:
    return SENTINEL.sub("", masked)


def has_language(text: str) -> bool:
    return any(char.isalpha() for char in text)


def _sentences(text: str) -> list[str]:
    parts: list[str] = []
    start = 0
    for match in _SENTENCE_END.finditer(text):
        if match.end() > start:
            parts.append(text[start:match.end()])
            start = match.end()
    if start < len(text):
        parts.append(text[start:])
    return parts or [text]


def _split_long(text: str, count: Callable[[str], int]) -> list[str]:
    if count(text) <= MAX_SOURCE_TOKENS:
        return [text]
    low, high = 1, len(text)
    while low < high:
        middle = (low + high + 1) // 2
        if count(text[:middle]) <= MAX_SOURCE_TOKENS:
            low = middle
        else:
            high = middle - 1
    cut = low
    window = text[:cut]
    for pattern in (_SAFE_BOUNDARY, _HARD_BOUNDARY):
        found = [match.end() for match in pattern.finditer(window)]
        if found and found[-1] >= cut * 3 // 5:
            cut = found[-1]
            break
    if cut <= 0:
        cut = max(low, 1)
    return [text[:cut]] + _split_long(text[cut:], count)


def _unit(masked: str, items: Sequence[str], base: int) -> Unit:
    protected = {number: items[number - base] for number in (int(value) for value in SENTINEL.findall(masked))}
    return Unit(masked=masked, protected=protected)


def _original(masked: str, items: Sequence[str], base: int) -> str:
    return SENTINEL.sub(lambda match: items[int(match.group(1)) - base], masked)


def _plan_text(units: list[Unit], text: str, terms: Sequence[str], count: Callable[[str], int]) -> None:
    masked, items, base = mask(text, terms)
    if not has_language(plain_text(masked)):
        units.append(Unit(literal=text))
        return
    for part in _sentences(masked):
        leading = part[:len(part) - len(part.lstrip())]
        if leading:
            units.append(Unit(literal=leading))
            part = part[len(leading):]
        trailing = part[len(part.rstrip()):]
        if trailing:
            part = part[:len(part.rstrip())]
        if not part:
            if trailing:
                units.append(Unit(literal=trailing))
            continue
        if not has_language(plain_text(part)):
            units.append(Unit(literal=_original(part, items, base)))
            if trailing:
                units.append(Unit(literal=trailing))
            continue
        for piece in _split_long(part, count):
            units.append(_unit(piece, items, base))
        if trailing:
            units.append(Unit(literal=trailing))


def _plan_table(units: list[Unit], line: str, terms: Sequence[str], count: Callable[[str], int]) -> None:
    for index, cell in enumerate(line.split("|")):
        if index:
            units.append(Unit(literal="|"))
        if not cell.strip() or _TABLE_SEPARATOR.match(cell):
            units.append(Unit(literal=cell))
            continue
        _plan_text(units, cell, terms, count)


def plan(text: str, terms: Sequence[str], count: Callable[[str], int]) -> Plan:
    """把文本拆成原样片段与待译片段，并给出用于语言判定的自然语言文本。"""
    units: list[Unit] = []
    natural: list[str] = []
    fenced = False
    lines = text.split("\n")
    for index, line in enumerate(lines):
        literal_line = fenced or bool(_FENCE.match(line))
        if _FENCE.match(line):
            fenced = not fenced
        if literal_line or not line.strip() or _SHELL.match(line) or _HORIZONTAL.match(line) or _REFERENCE_DEFINITION.match(line):
            units.append(Unit(literal=line))
        elif _TABLE_SEPARATOR.match(line) and "|" in line:
            units.append(Unit(literal=line))
        elif line.lstrip().startswith("|") and line.rstrip().endswith("|") and line.count("|") >= 2:
            before = len(units)
            _plan_table(units, line, terms, count)
            natural.extend(plain_text(unit.masked) for unit in units[before:] if unit.translatable)
        else:
            prefix = _PREFIX.match(line)
            head = prefix.group(1) if prefix else ""
            if head:
                units.append(Unit(literal=head))
            before = len(units)
            _plan_text(units, line[len(head):], terms, count)
            natural.extend(plain_text(unit.masked) for unit in units[before:] if unit.translatable)
        if index < len(lines) - 1:
            units.append(Unit(literal="\n"))
    return Plan(units=units, natural="".join(natural))


def restore(unit: Unit, translated: str) -> str:
    """校验并还原一个片段的译文。"""
    text = translated.strip()
    if not text:
        raise ProtectError("empty-translation")
    found = sorted(int(number) for number in SENTINEL.findall(text))
    if found != sorted(unit.protected):
        raise ProtectError("protected-mismatch")
    return SENTINEL.sub(lambda match: unit.protected[int(match.group(1))], text)
