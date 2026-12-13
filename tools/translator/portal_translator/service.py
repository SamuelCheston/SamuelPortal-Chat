"""排队、优先级、合并、取消与批量推理。

前台输入与正文优先于后台预热。相同内容与方向的并发项合并为一次推理；取消只撤销
本次等待，仍有其他等待者的任务继续执行。统计与日志只记录阶段、方向、版本、耗时和
失败原因，不含任何文本。
"""

from __future__ import annotations

import heapq
import threading
import time
from collections import deque
from typing import Sequence

from .detect import EN, UNDETERMINED, UNSUPPORTED, ZH, detect
from .engine import Engine
from .protect import ProtectError, Unit, plan, restore
from .rules import (
    MAX_BATCH_UNITS,
    MAX_BUDGET_MS,
    MAX_ITEM_CHARS,
    MAX_ITEMS_PER_REQUEST,
    MAX_TERM_CHARS,
    MAX_TERMS_PER_REQUEST,
    PURPOSES,
)

OK = "ok"
PASSTHROUGH = "passthrough"
FAILED = "failed"
UNSUPPORTED_STATUS = "unsupported"
CANCELED = "canceled"

_LATENCY_WINDOW = 256


class Waiter:
    __slots__ = ("index", "item_id", "task", "deadline", "started", "done", "result")

    def __init__(self, index: int, item_id: str, task: "Task", deadline: float) -> None:
        self.index = index
        self.item_id = item_id
        self.task = task
        self.deadline = deadline
        self.started = time.monotonic()
        self.done = False
        self.result: dict | None = None


class Task:
    __slots__ = (
        "key", "priority", "seq", "cacheable", "source", "target", "text", "terms",
        "waiters", "state", "outcome", "dropped", "unit_outcomes",
    )

    def __init__(self, key: tuple, priority: int, seq: int, cacheable: bool, source: str, target: str, text: str, terms: tuple) -> None:
        self.key = key
        self.priority = priority
        self.seq = seq
        self.cacheable = cacheable
        self.source = source
        self.target = target
        self.text = text
        self.terms = terms
        self.waiters: list[Waiter] = []
        self.state = "pending"
        self.outcome: tuple[str, str, str, str] | None = None
        self.dropped = False
        self.unit_outcomes: dict[int, object] = {}


class Service:
    def __init__(self, engine: Engine, max_batch_units: int = MAX_BATCH_UNITS) -> None:
        self._engine = engine
        self._version = engine.version()
        self._max_batch_units = max_batch_units
        # 受理、取消、完成与统计都可能在持锁路径上重入。
        self._cond = threading.Condition(threading.RLock())
        self._pending: list[tuple[int, int, Task]] = []
        self._tasks: dict[tuple, Task] = {}
        self._requests: dict[str, list[Waiter]] = {}
        self._seq = 0
        self._stopped = False
        self._latencies: deque[int] = deque(maxlen=_LATENCY_WINDOW)
        self._stats = {
            "requests": 0, "items": 0, "ok": 0, "passthrough": 0, "failed": 0,
            "unsupported": 0, "canceled": 0, "timeout": 0, "merged": 0,
            "inferenceBatches": 0, "units": 0,
        }
        self._worker = threading.Thread(target=self._run, name="translator-worker", daemon=True)
        self._worker.start()

    # ---- 对外接口 ----

    def translate(self, request_id: str, items: Sequence[dict], terms: Sequence[str]) -> dict:
        cleaned_terms = self._clean_terms(terms)
        results: list[dict | None] = [None] * len(items)
        waiters: list[Waiter] = []
        too_many = len(items) > MAX_ITEMS_PER_REQUEST
        with self._cond:
            self._stats["requests"] += 1
            self._stats["items"] += len(items)
            for index, item in enumerate(items):
                waiter = None if too_many else self._admit(item, cleaned_terms, index, time.monotonic())
                if waiter is None:
                    results[index] = self._rejected(item, "too-many-items" if too_many else "invalid-item")
                else:
                    waiters.append(waiter)
            if waiters:
                self._requests[request_id] = waiters
                self._cond.notify_all()
        if waiters:
            with self._cond:
                self._await(waiters)
                self._requests.pop(request_id, None)
            for waiter in waiters:
                results[waiter.index] = waiter.result
        return self._response(request_id, [result for result in results if result is not None])

    def cancel(self, request_id: str) -> dict:
        canceled = 0
        with self._cond:
            for waiter in self._requests.pop(request_id, []):
                if self._release(waiter, CANCELED, "canceled"):
                    canceled += 1
            self._cond.notify_all()
        return {"request": request_id, "canceled": canceled}

    def health(self) -> dict:
        with self._cond:
            stats = dict(self._stats)
            queue = len(self._pending)
            latencies = sorted(self._latencies)
        stats["queueDepth"] = queue
        stats["latencyMs"] = self._latency_summary(latencies)
        status = self._engine.health()
        status["stats"] = stats
        return status

    def close(self) -> None:
        with self._cond:
            self._stopped = True
            self._cond.notify_all()
        self._worker.join(timeout=5)

    # ---- 受理与等待 ----

    def _clean_terms(self, terms: Sequence[str]) -> tuple:
        cleaned: list[str] = []
        for term in terms[:MAX_TERMS_PER_REQUEST]:
            value = str(term).strip()
            if value and len(value) <= MAX_TERM_CHARS:
                cleaned.append(value)
        return tuple(cleaned)

    def _admit(self, item: dict, terms: tuple, index: int, now: float) -> Waiter | None:
        item_id = str(item.get("id", ""))
        purpose = str(item.get("purpose", ""))
        target = str(item.get("target", ""))
        source = str(item.get("source", "auto"))
        text = item.get("text")
        budget = item.get("budgetMs", MAX_BUDGET_MS)
        if not item_id or purpose not in PURPOSES or target not in (EN, ZH) or source not in ("auto", EN, ZH):
            return None
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_ITEM_CHARS:
            return None
        if not isinstance(budget, (int, float)) or isinstance(budget, bool) or budget <= 0:
            return None
        settings = PURPOSES[purpose]
        cacheable = bool(settings["cacheable"])
        key = (cacheable, source, target, text, terms)
        task = self._tasks.get(key)
        if task is None or task.state == "done":
            self._seq += 1
            task = Task(key, int(settings["priority"]), self._seq, cacheable, source, target, text, terms)
            self._tasks[key] = task
            heapq.heappush(self._pending, (task.priority, task.seq, task))
        else:
            self._stats["merged"] += 1
        waiter = Waiter(index, item_id, task, now + min(float(budget), MAX_BUDGET_MS) / 1000)
        task.waiters.append(waiter)
        return waiter

    def _await(self, waiters: list[Waiter]) -> None:
        while not self._stopped:
            outstanding = [waiter for waiter in waiters if not waiter.done]
            if not outstanding:
                return
            remaining = min(waiter.deadline for waiter in outstanding) - time.monotonic()
            if remaining <= 0:
                for waiter in outstanding:
                    self._release(waiter, FAILED, "timeout")
                    self._stats["timeout"] += 1
                self._cond.notify_all()
                return
            self._cond.wait(remaining)

    def _release(self, waiter: Waiter, status: str, failure: str) -> bool:
        with self._cond:
            if waiter.done:
                return False
            waiter.done = True
            waiter.result = self._result(waiter, status, "", "", failure)
            task = waiter.task
            if waiter in task.waiters:
                task.waiters.remove(waiter)
            if not task.waiters and task.state == "pending":
                task.dropped = True
                self._tasks.pop(task.key, None)
            self._stats[status if status in self._stats else "failed"] += 1
            self._cond.notify_all()
            return True

    def _finish(self, task: Task, status: str, text: str, source: str, failure: str) -> None:
        with self._cond:
            task.state = "done"
            task.outcome = (status, text, source, failure)
            self._tasks.pop(task.key, None)
            for waiter in list(task.waiters):
                if waiter.done:
                    continue
                waiter.done = True
                waiter.result = self._result(waiter, status, text, source, failure)
                self._stats[status if status in self._stats else "failed"] += 1
            task.waiters.clear()
            self._cond.notify_all()

    def _result(self, waiter: Waiter, status: str, text: str, source: str, failure: str) -> dict:
        elapsed = int((time.monotonic() - waiter.started) * 1000)
        self._latencies.append(elapsed)
        return {
            "id": waiter.item_id,
            "status": status,
            "text": text,
            "source": source,
            "target": waiter.task.target,
            "version": self._version,
            "failure": failure,
            "elapsedMs": elapsed,
            "cacheable": waiter.task.cacheable,
        }

    def _rejected(self, item: dict, failure: str) -> dict:
        self._stats["failed"] += 1
        return {
            "id": str(item.get("id", "")), "status": FAILED, "text": "", "source": "",
            "target": str(item.get("target", "")), "version": self._version, "failure": failure,
            "elapsedMs": 0, "cacheable": False,
        }

    def _response(self, request_id: str, results: list[dict]) -> dict:
        return {"request": request_id, "version": self._version, "results": results}

    @staticmethod
    def _latency_summary(latencies: list[int]) -> dict:
        if not latencies:
            return {"count": 0, "p50": 0, "p95": 0, "max": 0}
        def at(fraction: float) -> int:
            return latencies[min(len(latencies) - 1, int(len(latencies) * fraction))]
        return {"count": len(latencies), "p50": at(0.5), "p95": at(0.95), "max": latencies[-1]}

    # ---- 推理 ----

    def _run(self) -> None:
        while True:
            with self._cond:
                while not self._stopped and not self._pending:
                    self._cond.wait()
                if self._stopped:
                    return
                batch: list[Task] = []
                while self._pending and len(batch) < self._max_batch_units:
                    _, _, task = heapq.heappop(self._pending)
                    if task.dropped or task.state != "pending":
                        self._tasks.pop(task.key, None)
                        continue
                    if not task.waiters:
                        self._tasks.pop(task.key, None)
                        continue
                    task.state = "running"
                    batch.append(task)
            if batch:
                self._process(batch)

    def _prepare(self, task: Task) -> tuple[str, str, str, list[Unit]]:
        if task.source in (EN, ZH):
            source = task.source
        else:
            source = detect(plan(task.text, task.terms, len).natural)
        if source == UNSUPPORTED:
            return UNSUPPORTED_STATUS, source, "unsupported-language", []
        if source == UNDETERMINED or source == task.target:
            return PASSTHROUGH, source, "", []
        direction = self._engine.direction(f"{source}-{task.target}")
        if not direction.available:
            return FAILED, source, "direction-unavailable", []
        units = plan(task.text, task.terms, direction.count).units
        if not any(unit.translatable for unit in units):
            return PASSTHROUGH, source, "", []
        return OK, source, "", units

    def _process(self, batch: list[Task]) -> None:
        work: list[tuple[Task, str, list[Unit]]] = []
        pending: dict[str, list[tuple[Task, int, list[str]]]] = {}
        for task in batch:
            status, source, failure, units = self._prepare(task)
            if status != OK:
                self._finish(task, status, "", source, failure)
                continue
            direction = f"{source}-{task.target}"
            work.append((task, source, units))
            entries = pending.setdefault(direction, [])
            for index, unit in enumerate(units):
                if unit.translatable:
                    entries.append((task, index, self._engine.direction(direction).encode(unit.masked)))
        failed_directions: set[str] = set()
        for direction, entries in pending.items():
            if not entries:
                continue
            self._stats["inferenceBatches"] += 1
            self._stats["units"] += len(entries)
            try:
                outcomes = self._engine.direction(direction).translate([tokens for _, _, tokens in entries])
            except Exception:
                failed_directions.add(direction)
                continue
            for (task, index, _), outcome in zip(entries, outcomes):
                task.unit_outcomes[index] = outcome
        for task, source, units in work:
            if f"{source}-{task.target}" in failed_directions:
                self._finish(task, FAILED, "", source, "inference-error")
                continue
            parts: list[str] = []
            failure = ""
            for index, unit in enumerate(units):
                if not unit.translatable:
                    parts.append(unit.literal or "")
                    continue
                outcome = task.unit_outcomes.get(index)
                if outcome is None or not outcome.complete:
                    failure = "incomplete-decode"
                    break
                try:
                    parts.append(restore(unit, outcome.text))
                except ProtectError as error:
                    failure = str(error)
                    break
            if failure:
                self._finish(task, FAILED, "", source, failure)
            else:
                self._finish(task, OK, "".join(parts), source, "")
