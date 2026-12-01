"""Background Scheduled Tasks runner for Klod."""
from __future__ import annotations

from datetime import datetime, timedelta
import threading
import time
from typing import Callable


def compute_next_run(task: dict, from_ts: float | None = None) -> float | None:
    if not task.get("enabled", True):
        return None
    now_dt = datetime.fromtimestamp(from_ts or time.time())
    kind = task.get("scheduleKind", "daily")
    if kind == "interval":
        mins = max(1, int(task.get("intervalMinutes") or 60))
        return (now_dt + timedelta(minutes=mins)).timestamp()
    if kind == "once":
        return None if task.get("lastRunAt") else (now_dt + timedelta(minutes=1)).timestamp()
    hh, mm = 9, 0
    try:
        parts = str(task.get("runTime") or "09:00").split(":")
        hh, mm = max(0, min(23, int(parts[0]))), max(0, min(59, int(parts[1])))
    except Exception:
        pass
    target = now_dt.replace(hour=hh, minute=mm, second=0, microsecond=0)
    if target <= now_dt:
        target += timedelta(days=7 if kind == "weekly" else 1)
    return target.timestamp()


class TaskScheduler:
    """Polls scheduled tasks every 15s and executes due tasks via the provided runner callback."""

    def __init__(self, store, runner_cb: Callable[[dict], dict]) -> None:
        self.store = store
        self.runner_cb = runner_cb
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._running_ids: set[str] = set()
        self._lock = threading.Lock()

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def run_now(self, task_id: str) -> dict:
        tasks = self.store.list_scheduled_tasks()
        task = next((t for t in tasks if t["id"] == task_id), None)
        if not task:
            raise ValueError(f"Scheduled task not found: {task_id}")
        return self._execute(task)

    def _execute(self, task: dict) -> dict:
        tid = task["id"]
        with self._lock:
            if tid in self._running_ids:
                return {"status": "already_running"}
            self._running_ids.add(tid)
        started = time.time()
        try:
            res = self.runner_cb(task)
            status = "completed"
            output = res.get("output", "")
            conv_id = res.get("conversationId", "")
        except Exception as exc:
            status = "error"
            output = f"Error: {exc}"
            conv_id = ""
        finally:
            with self._lock:
                self._running_ids.discard(tid)

        history = list(task.get("runHistory") or [])
        history.append({
            "at": started,
            "status": status,
            "preview": output[:400],
            "conversationId": conv_id,
        })
        next_at = compute_next_run({**task, "lastRunAt": started}, from_ts=started)
        updated = self.store.save_scheduled_task({
            **task,
            "lastRunAt": started,
            "nextRunAt": next_at,
            "lastStatus": status,
            "lastOutput": output,
            "lastConversationId": conv_id,
            "runHistory": history[-25:],
            "enabled": False if task.get("scheduleKind") == "once" else task.get("enabled", True),
        })
        return updated

    def _loop(self) -> None:
        while not self._stop.wait(15.0):
            now = time.time()
            try:
                for task in self.store.list_scheduled_tasks():
                    if not task.get("enabled"):
                        continue
                    nxt = task.get("nextRunAt")
                    if nxt is None:
                        nxt = compute_next_run(task, from_ts=now)
                        if nxt is not None:
                            self.store.save_scheduled_task({**task, "nextRunAt": nxt})
                        continue
                    if now >= float(nxt):
                        threading.Thread(target=self._execute, args=(task,), daemon=True).start()
            except Exception:
                pass
