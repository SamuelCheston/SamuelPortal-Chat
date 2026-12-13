"""命令行入口：serve、health、selftest。"""

from __future__ import annotations

import argparse
import json
import os
import signal
import sys
from pathlib import Path

from . import selftest
from .engine import Engine
from .server import request, serve


def default_models() -> str:
    return os.environ.get("PORTAL_TRANSLATOR_MODELS", str(Path(__file__).resolve().parent.parent / "models"))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="portal-translator")
    commands = parser.add_subparsers(dest="command", required=True)

    serve_parser = commands.add_parser("serve", help="启动受限 Unix 域套接字服务")
    serve_parser.add_argument("--socket", required=True)
    serve_parser.add_argument("--models", default=default_models())
    serve_parser.add_argument("--threads", type=int, default=4)

    health_parser = commands.add_parser("health", help="读取运行中服务的健康信息")
    health_parser.add_argument("--socket", required=True)

    selftest_parser = commands.add_parser("selftest", help="用固定双语样本做断网回放")
    selftest_parser.add_argument("--models", default=default_models())
    selftest_parser.add_argument("--threads", type=int, default=4)

    args = parser.parse_args(argv)
    if args.command == "health":
        print(json.dumps(request(args.socket, {"op": "health"}), ensure_ascii=False))
        return 0
    if args.command == "selftest":
        report = selftest.run(Engine(args.models, args.threads))
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0 if report["ok"] else 1
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        serve(args.socket, Engine(args.models, args.threads))
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
