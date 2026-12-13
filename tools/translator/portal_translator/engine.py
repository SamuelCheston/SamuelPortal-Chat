"""模型加载、双向可用性探测与批量推理。

运行期只从本机目录加载权重，不联网。两个方向各自探测，一个不可用时另一个仍可工作。
"""

from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass

import ctranslate2
import sentencepiece as spm

from .rules import DECODE, DIRECTIONS, ENGINE_NAME, ENGINE_VERSION, MAX_DECODING_LENGTH, RULES_VERSION, decode_signature

_MAX_INFERENCE_BATCH = 64


@dataclass
class Outcome:
    text: str
    complete: bool


def _digest(paths: list[str]) -> str:
    hasher = hashlib.sha256()
    for path in paths:
        with open(path, "rb") as handle:
            for block in iter(lambda: handle.read(1 << 20), b""):
                hasher.update(block)
    return hasher.hexdigest()[:12]


class Direction:
    def __init__(self, name: str, root: str, threads: int, manifest: dict) -> None:
        self.name = name
        self.available = False
        self.reason = "weights-missing"
        self.compute_type = ""
        self.fingerprint = ""
        self.model = ""
        self.revision = ""
        base = os.path.join(root, name)
        converted = os.path.join(base, "ct2")
        source = os.path.join(base, "source.spm")
        target = os.path.join(base, "target.spm")
        entry = (manifest.get("models") or {}).get(name, {})
        self.model = str(entry.get("repo", ""))
        self.revision = str(entry.get("revision", ""))
        if not (os.path.isdir(converted) and os.path.isfile(source) and os.path.isfile(target)):
            return
        try:
            self._translator = ctranslate2.Translator(
                converted, device="cpu", compute_type="int8", inter_threads=1, intra_threads=max(threads, 1)
            )
            self._source = spm.SentencePieceProcessor(source)
            self._target = spm.SentencePieceProcessor(target)
        except Exception:
            self.reason = "load-failed"
            return
        self.compute_type = str(getattr(self._translator, "compute_type", "") or "int8")
        self.fingerprint = str(entry.get("fingerprint") or "") or _digest(
            [os.path.join(converted, "model.bin"), source, target]
        )
        self.available = True
        self.reason = ""

    def encode(self, text: str) -> list[str]:
        return self._source.encode(text, out_type=str) + ["</s>"]

    def count(self, text: str) -> int:
        return len(self.encode(text))

    def translate(self, batches: list[list[str]]) -> list[Outcome]:
        results = self._translator.translate_batch(batches, max_batch_size=_MAX_INFERENCE_BATCH, **DECODE)
        outcomes: list[Outcome] = []
        for result in results:
            tokens = result.hypotheses[0]
            outcomes.append(Outcome(self._target.decode(tokens), len(tokens) < MAX_DECODING_LENGTH))
        return outcomes

    def describe(self) -> dict:
        return {
            "available": self.available,
            "computeType": self.compute_type,
            "model": self.model,
            "revision": self.revision,
            "reason": self.reason,
        }


class Engine:
    def __init__(self, models_root: str, threads: int = 4) -> None:
        self.models_root = models_root
        manifest: dict = {}
        manifest_path = os.path.join(models_root, "manifest.json")
        if os.path.isfile(manifest_path):
            try:
                with open(manifest_path, "r", encoding="utf-8") as handle:
                    manifest = json.load(handle)
            except (OSError, ValueError):
                manifest = {}
        self._directions = {name: Direction(name, models_root, threads, manifest) for name in DIRECTIONS}

    def direction(self, name: str) -> Direction:
        return self._directions[name]

    def version(self) -> str:
        parts = [ENGINE_NAME, ENGINE_VERSION, "rules" + RULES_VERSION, decode_signature()]
        parts.extend(f"{name}={self._directions[name].fingerprint or 'unavailable'}" for name in DIRECTIONS)
        return "+".join(parts)

    def health(self) -> dict:
        return {"name": ENGINE_NAME, "version": self.version(), "directions": {name: self._directions[name].describe() for name in DIRECTIONS}}
