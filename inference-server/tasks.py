"""One reservation shared by legacy requests and reconnectable v1 tasks."""
import hashlib
import json
import logging
import threading
import time
from collections import deque
from dataclasses import dataclass, field

from engine import InvalidAudio
from check_polystrata import Busy, CheckError

MAX_UPLOAD = 384 * 1024**2
TTL = 3600
MAX_RESULTS = 12
log = logging.getLogger("voices")


class Problem(Exception):
    def __init__(self, status, code):
        self.status, self.code = status, code


class Cancelled(Exception):
    pass


@dataclass
class Task:
    id: str
    label: str
    legacy: bool
    digest: bytes = b""
    operation: str = "diarize"
    started: float = field(default_factory=time.monotonic)
    finished: float = 0
    state: str = "running"
    stage: str = ""
    percent: float | None = None
    error: str | None = None
    result: bytes | None = None
    last_log: float = 0
    group: str = ""
    heartbeat: float = field(default_factory=time.monotonic)

    def view(self):
        return dict(operation=self.operation, id=self.id, label=self.label, state=self.state, stage=self.stage,
                    percent=self.percent, elapsed=int((self.finished or time.monotonic()) - self.started),
                    error=self.error)


class Tasks:
    stages = {"loading_asr": "Loading Japanese speech model", "transcribing": "Transcribing Japanese",
              "segmentation": "Detecting speech", "speaker_counting": "Counting speakers",
              "embeddings": "Comparing voices", "discrete_diarization": "Finalizing timeline"}

    def __init__(self, engine):
        self.engine = engine
        self.speech = None
        self.standby = None
        self.group = ""
        self.release_retry = 0
        self.last_speech = 0
        self.lock = threading.RLock()
        self.active = None
        self.records = {}
        self.history = deque(maxlen=60)
        self.upload = threading.Lock()

    def release_group(self, owner):
        with self.lock:
            if self.active:
                raise Problem(409, "busy")
            if not self.group:
                return
            if self.group != owner:
                raise Problem(409, "another_group")
            try:
                self.speech.unload()
                self.engine.release()
                self.standby.release()
                self.group = ""
                log.info("Released speech group")
            except Exception:
                self.standby.state = "Recovery needed"
                self.release_retry = time.monotonic() + 30
                raise Problem(503, "restore_pending") from None

    def prune(self):
        if (self.standby and not self.active and not self.group and self.standby.state == "Recovery needed"
                and time.monotonic() >= self.release_retry):
            self.release_retry = time.monotonic() + 60
            try:
                self.standby.release()
                log.info("Recovered PolyStrata after interrupted speech task")
            except Exception:
                log.error("PolyStrata recovery still pending")
        if self.group and not self.active and time.monotonic() >= max(self.last_speech + 60, self.release_retry):
            try:
                self.release_group(self.group)
            except Problem:
                log.error("Speech group recovery pending")
        if (not self.group and not self.active and self.speech and self.speech.model is not None
                and time.monotonic() - self.last_speech >= 60):
            self.speech.unload()
            self.engine.release()
            log.info("Released idle Japanese speech model")
        for key, task in list(self.records.items()):
            if task.finished and time.monotonic() - task.finished >= TTL:
                del self.records[key]

    def lookup(self, key):
        with self.lock:
            self.prune()
            if key not in self.records:
                raise Problem(404, "unknown_task")
            return self.records[key]

    def cancel(self, key):
        with self.lock:
            task = self.lookup(key)
            if not task.finished:
                task.state = "cancelling"
                self.update(task, "Waiting for model to stop")
            return task.view()

    def update(self, task, stage, percent=None):
        with self.lock:
            changed = task.stage != stage
            if changed:
                self.history.append(dict(at=int(time.time()), label=task.label, stage=stage,
                                         state=task.state, error=task.error))
            if changed or time.monotonic() - task.last_log >= 10 or (percent == 100 and task.percent != 100):
                log.info("[%ds elapsed] %s%s", task.view()["elapsed"], stage,
                         f" {percent}%" if percent is not None else "")
                task.last_log = time.monotonic()
            task.stage, task.percent = stage, percent

    def submit(self, key, label, data, legacy, options=None, offset=0, group=""):
        operation = "transcribe" if options else "diarize"
        fingerprint = hashlib.sha256(f"{operation}:{offset}:{group}:".encode())
        fingerprint.update(data)
        digest = fingerprint.digest()
        with self.lock:
            self.prune()
            existing = self.records.get(key)
            if existing:
                if legacy or existing.digest != digest or existing.legacy:
                    raise Problem(409, "input_conflict")
                return existing
            if self.active or (self.group and self.group != group):
                raise Problem(503 if legacy else 409, "busy")
            if self.engine.error:
                raise Problem(503, self.engine.error)
            task = Task(key, label, legacy, digest, operation, group=group)
            self.records[key] = self.active = task
            self.update(task, "Reading audio")
        if not legacy:
            try:
                threading.Thread(target=self.execute, args=(task, data, None, options, offset), daemon=False).start()
            except RuntimeError:
                self.finish(task, "failed", "worker_unavailable")
        return task

    def finish(self, task, state, error=None, result=None):
        with self.lock:
            if task.state == "cancelling":
                state, error, result = "cancelled", None, None
            task.state, task.error, task.result = state, error, result
            task.finished = time.monotonic()
            if task.operation == "transcribe":
                self.last_speech = task.finished if state == "finished" else 0
            self.update(task, error or state.capitalize())
            self.active = None
            if task.legacy:
                del self.records[task.id]
            while len(self.records) > MAX_RESULTS:
                del self.records[next(iter(self.records))]

    def execute(self, task, data, heartbeat=None, options=None, offset=0):
        def hook(step_name, *args, completed=None, total=None, **kwargs):
            if managed:
                if task.group and time.monotonic() - task.heartbeat > 90:
                    raise Cancelled()
                self.standby.check()
            with self.lock:
                if task.state == "cancelling":
                    raise Cancelled()
                stage = self.stages.get(step_name, "Grouping voices")
                percent = round(100 * completed / total, 1) if total and completed is not None else None
                self.update(task, stage, percent)
            if heartbeat:
                heartbeat()

        state, error, result = "failed", None, None
        managed = False
        try:
            if not options and self.speech and self.speech.model is not None:
                self.speech.unload()
                self.engine.release()
            samples = self.engine.decode(data[offset:])
            del data
            if options:
                if self.standby:
                    managed = True
                    if self.group:
                        self.standby.check(force=True)
                    else:
                        self.update(task, "Checking PolyStrata and freeing GPU memory")
                        self.standby.reserve()
                    if task.state == "cancelling":
                        raise Cancelled()
                turns = self.speech.run(samples, options, hook)
            else:
                hook("segmentation")
                turns = self.engine.run(samples, hook)
            result = json.dumps(turns, allow_nan=False).encode()
            if len(turns) > 50000 or len(result) > 4_990_000:
                result, error = None, "result_too_large"
            else:
                state = "finished"
        except Busy:
            error = "polystrata_busy"
        except CheckError:
            error = "polystrata_unavailable"
        except InvalidAudio:
            error = "invalid_audio"
        except (Cancelled, ConnectionError, TimeoutError):
            state = "cancelled"
        except Exception as exc:
            error = ("insufficient_memory" if isinstance(exc, MemoryError)
                     or type(exc).__name__ == "OutOfMemoryError" else "analysis_failed")
        finally:
            try:
                if managed and task.group and state == "finished" and task.state != "cancelling":
                    self.group = task.group
                    managed = False
                if managed:
                    self.update(task, "Releasing speech model and restoring PolyStrata")
                    self.speech.unload()
                self.engine.release()
                if managed:
                    self.standby.release()
                    self.group = ""
            except Exception:
                if managed:
                    self.standby.state = "Recovery needed"
                    log.error("PolyStrata recovery pending. Check the profile and retry.")
                    error = "restore_pending"
                else:
                    state, error, result = "failed", "analysis_failed", None
            finally:
                self.finish(task, state, error, result)
