"""受限 Unix 域套接字上的 JSON 行协议服务。

每行一个请求，每行一个响应。套接字文件权限为 0600，只接受本机调用。
"""

from __future__ import annotations

import json
import os
import socket
import stat
import threading

import socketserver

from .engine import Engine
from .service import Service

MAX_LINE_BYTES = 8 << 20


class _Handler(socketserver.StreamRequestHandler):
    def handle(self) -> None:
        service: Service = self.server.service  # type: ignore[attr-defined]
        while True:
            line = self.rfile.readline(MAX_LINE_BYTES + 1)
            if not line:
                return
            if len(line) > MAX_LINE_BYTES:
                self._write({"error": "request-too-large"})
                return
            line = line.strip()
            if not line:
                continue
            try:
                request = json.loads(line)
            except ValueError:
                if not self._write({"error": "invalid-json"}):
                    return
                continue
            if not isinstance(request, dict):
                if not self._write({"error": "invalid-request"}):
                    return
                continue
            if not self._write(self._dispatch(service, request)):
                return

    @staticmethod
    def _dispatch(service: Service, request: dict) -> dict:
        op = request.get("op")
        if op == "translate":
            items = request.get("items")
            terms = request.get("terms")
            return service.translate(
                str(request.get("request", "")),
                items if isinstance(items, list) else [],
                terms if isinstance(terms, list) else [],
            )
        if op == "cancel":
            return service.cancel(str(request.get("request", "")))
        if op == "health":
            return service.health()
        return {"error": "unknown-op"}

    def _write(self, payload: dict) -> bool:
        try:
            self.wfile.write(json.dumps(payload, ensure_ascii=False).encode("utf-8") + b"\n")
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            return False
        return True


class _Server(socketserver.ThreadingUnixStreamServer):
    daemon_threads = True
    request_queue_size = 64
    service: Service


def serve(socket_path: str, engine: Engine, ready: threading.Event | None = None) -> None:
    directory = os.path.dirname(os.path.abspath(socket_path))
    os.makedirs(directory, exist_ok=True)
    if os.path.exists(socket_path):
        if not stat.S_ISSOCK(os.stat(socket_path).st_mode):
            raise SystemExit(f"{socket_path} exists and is not a socket")
        os.unlink(socket_path)
    service = Service(engine)
    previous = os.umask(0o177)
    try:
        server = _Server(socket_path, _Handler)
    finally:
        os.umask(previous)
    os.chmod(socket_path, 0o600)
    server.service = service
    if ready is not None:
        ready.set()
    try:
        server.serve_forever(poll_interval=0.2)
    finally:
        server.shutdown()
        server.server_close()
        service.close()
        if os.path.exists(socket_path):
            os.unlink(socket_path)


def request(socket_path: str, payload: dict, timeout: float = 60.0) -> dict:
    """向运行中的服务发送一次请求并读取响应，供健康检查与自检使用。"""
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        client.settimeout(timeout)
        client.connect(socket_path)
        client.sendall(json.dumps(payload, ensure_ascii=False).encode("utf-8") + b"\n")
        buffer = b""
        while not buffer.endswith(b"\n"):
            block = client.recv(65536)
            if not block:
                break
            buffer += block
    return json.loads(buffer.decode("utf-8"))
