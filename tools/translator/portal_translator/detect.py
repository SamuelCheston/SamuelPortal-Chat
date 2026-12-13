"""语言判定。只在自然语言片段上判断，代码与保护项已先行剔除。"""

from __future__ import annotations

import unicodedata

ZH = "zh"
EN = "en"
UNDETERMINED = "undetermined"
UNSUPPORTED = "unsupported"


def _is_han(char: str) -> bool:
    return "一" <= char <= "鿿" or "㐀" <= char <= "䶿" or "豈" <= char <= "﫿"


def _is_latin(char: str) -> bool:
    return char.isascii() and char.isalpha()


def _is_other_script(char: str) -> bool:
    if char.isascii() or _is_han(char) or char.isdigit():
        return False
    return unicodedata.category(char).startswith("L")


def _is_kana(char: str) -> bool:
    return "぀" <= char <= "ヿ"


def _is_hangul(char: str) -> bool:
    return "가" <= char <= "힯" or "ᄀ" <= char <= "ᇿ"


def detect(text: str) -> str:
    """返回 zh、en、undetermined 或 unsupported。

    中英混写按提问主体判断：先剔除代码、引文与项目名，剩下的自然语言里只要汉字
    数量相对拉丁字母不过分稀少，就按中文处理。假名与谚文一律视为不支持的方向。
    """
    han = latin = other = kana = hangul = 0
    for char in text:
        if _is_han(char):
            han += 1
        elif _is_latin(char):
            latin += 1
        elif _is_kana(char):
            kana += 1
        elif _is_hangul(char):
            hangul += 1
        elif _is_other_script(char):
            other += 1
    if kana or hangul:
        return UNSUPPORTED
    if han == 0 and latin == 0:
        return UNSUPPORTED if other > 0 else UNDETERMINED
    if han > 0 and han * 2 >= latin:
        return ZH
    if other > han + latin:
        return UNSUPPORTED
    return EN
