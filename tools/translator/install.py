"""安装并核验共享翻译权重。

下载固定修订的 OPUS-MT 权重，转换为 CTranslate2 INT8，写出分词器与清单。运行期
只读本机目录，不联网。转换需要 `convert` 附加依赖：

    uv run --extra convert python install.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

PINNED = {
    "zh-en": {
        "repo": "Helsinki-NLP/opus-mt-zh-en",
        "revision": "cf109095479db38d6df799875e34039d4938aaa6",
        "license": "cc-by-4.0",
    },
    "en-zh": {
        "repo": "Helsinki-NLP/opus-mt-en-zh",
        "revision": "408d9bc410a388e1d9aef112a2daba955b945255",
        "license": "apache-2.0",
    },
}

SOURCE_FILES = [
    "config.json",
    "generation_config.json",
    "pytorch_model.bin",
    "source.spm",
    "target.spm",
    "vocab.json",
    "tokenizer_config.json",
    "README.md",
]

RUNTIME_FILES = ["source.spm", "target.spm"]


def sha256(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            hasher.update(block)
    return hasher.hexdigest()


def fingerprint(paths: list[Path]) -> str:
    hasher = hashlib.sha256()
    for path in paths:
        with path.open("rb") as handle:
            for block in iter(lambda: handle.read(1 << 20), b""):
                hasher.update(block)
    return hasher.hexdigest()[:12]


def install_direction(name: str, models_root: Path, keep_source: bool) -> dict:
    from ctranslate2.converters import TransformersConverter
    from huggingface_hub import snapshot_download

    pinned = PINNED[name]
    target = models_root / name
    if (target / "ct2" / "model.bin").is_file() and all((target / file).is_file() for file in RUNTIME_FILES):
        print(f"{name}: already installed", file=sys.stderr)
    else:
        workspace = Path(tempfile.mkdtemp(prefix=f"portal-translator-{name}-"))
        try:
            source = Path(
                snapshot_download(
                    pinned["repo"], revision=pinned["revision"], allow_patterns=SOURCE_FILES, local_dir=str(workspace)
                )
            )
            for file in RUNTIME_FILES:
                shutil.copy2(source / file, target / file)
            converter = TransformersConverter(str(source))
            converter.convert(str(target / "ct2"), quantization="int8", force=True)
        finally:
            if not keep_source:
                shutil.rmtree(workspace, ignore_errors=True)
    files = {f"ct2/model.bin": sha256(target / "ct2" / "model.bin")}
    for file in RUNTIME_FILES:
        files[file] = sha256(target / file)
    return {
        "repo": pinned["repo"],
        "revision": pinned["revision"],
        "license": pinned["license"],
        "quantization": "int8",
        "fingerprint": fingerprint([target / "ct2" / "model.bin", *[target / file for file in RUNTIME_FILES]]),
        "files": files,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="安装共享翻译权重")
    parser.add_argument("--models", default=str(Path(__file__).resolve().parent / "models"))
    parser.add_argument("--keep-source", action="store_true", help="保留下载的原始权重")
    args = parser.parse_args(argv)

    models_root = Path(args.models)
    models_root.mkdir(parents=True, exist_ok=True)
    from portal_translator.rules import DECODE, ENGINE_NAME, ENGINE_VERSION, RULES_VERSION

    manifest = {
        "name": ENGINE_NAME,
        "version": ENGINE_VERSION,
        "rulesVersion": RULES_VERSION,
        "quantization": "int8",
        "decode": DECODE,
        "models": {},
    }
    for name in PINNED:
        target = models_root / name
        target.mkdir(parents=True, exist_ok=True)
        manifest["models"][name] = install_direction(name, models_root, args.keep_source)
        print(f"{name}: {manifest['models'][name]['fingerprint']}", file=sys.stderr)

    temporary = models_root / f"manifest.json.{os.getpid()}"
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, models_root / "manifest.json")
    print(json.dumps({"models": {name: entry["fingerprint"] for name, entry in manifest["models"].items()}}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
