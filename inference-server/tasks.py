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

MODES = ("automatic", "performance", "saving", "external")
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
    stages = {"loading_asr": "Loading speech model", "transcribing": "Transcribing speech",
              "segmentation": "Detecting speech", "speaker_counting": "Counting speakers",
              "embeddings": "Comparing voices", "discrete_diarization": "Finalizing timeline"}

    def __init__(self, engine):
        self.mode = "performance"
        self.effective = "performance"
        self.reason = "Keep the voice model loaded."
        self.mode_file = None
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

    @property
    def managed(self):
        return self.standby is not None and self.mode != "external"

    @property
    def audio_groups(self):
        return self.managed and self.mode != "performance"

    def configure(self, mode, save=False):
        with self.lock:
            if mode not in MODES:
                raise Problem(400, "invalid_mode")
            if self.active or self.group or self.upload.locked() or (
                    self.standby and self.standby.state == "Recovery needed"):
                raise Problem(409, "busy")
            if save:
                if not self.mode_file:
                    raise Problem(409, "fixed_mode")
                temp = self.mode_file.with_suffix(".tmp")
                temp.write_text(mode, encoding="ascii")
                temp.replace(self.mode_file)
                self.free_audio(force=True)
                # A failed eager CUDA load can be retried after reserving memory.
                if self.engine.error == "insufficient_memory" and hasattr(self.engine, "pipeline"):
                    self.engine.error = None
            self.mode = self.effective = mode
            self.reason = {
                "automatic": "Measure voice memory before sharing the GPU.",
                "performance": "Keep voices loaded after first use.",
                "saving": "Release audio after each stage or group.",
                "external": "Release audio without controlling the translator."
            }[mode]

    def choose(self, speech):
        if self.mode == "automatic":
            memory = self.engine.memory(fresh=True)
            peak = self.engine.voice_peak
            share = (not speech and not self.group and peak and memory
                     and memory["free"] >= max(2 * 1024**3, peak) + 1024**3)
            self.effective = "performance" if share else "saving"
            self.reason = ("Voice peak plus safety margin fits." if share else
                           "Separate models for speech recognition." if speech else
                           "Using one model while space is uncertain or reserved.")
        return self.managed and (speech or self.effective == "saving" or bool(self.group))

    def free_audio(self, force=False):
        if self.speech:
            self.speech.unload()
        if force or self.mode != "performance":
            self.engine.unload()
        else:
            self.engine.release()

    def release_group(self, owner):
        with self.lock:
            if self.active or self.upload.locked():
                raise Problem(409, "busy")
            if not self.group:
                if self.standby and self.standby.state == "Recovery needed":
                    raise Problem(503, "restore_pending")
                return
            if self.group != owner:
                raise Problem(409, "another_group")
            task = self.begin_restore()
        self.restore(task)

    def begin_restore(self):
        # Reserve the slot while still under lock, then release it for HTTP polling.
        task = Task("", "GPU recovery", True, operation="restore", state="restoring")
        self.active = task
        self.update(task, "Releasing audio and restoring PolyStrata")
        return task

    def restore(self, task):
        failed = False
        try:
            self.free_audio()
            self.standby.release()
        except Exception:
            failed = True
        with self.lock:
            self.active = None
            if failed:
                self.standby.state = "Recovery needed"
                self.release_retry = time.monotonic() + 30
                task.state, task.error = "failed", "restore_pending"
                self.update(task, "PolyStrata recovery pending")
                raise Problem(503, "restore_pending")
            self.group = ""
            self.release_retry = 0
            task.state = "finished"
            self.update(task, "Audio released")

    def restore_idle(self, task):
        try:
            self.restore(task)
        except Problem:
            log.error("PolyStrata recovery pending")

    def prune(self):
        now = time.monotonic()
        if (self.standby and not self.active and now >= self.release_retry
                and (now >= self.last_speech + 60 if self.group else self.standby.state == "Recovery needed")):
            task = self.begin_restore()
            try:
                threading.Thread(target=self.restore_idle, args=(task,)).start()
            except RuntimeError:
                self.active = None
                self.release_retry = now + 30
                log.error("Could not start recovery worker")
        if (not self.group and not self.active and self.speech and self.speech.model is not None
                and time.monotonic() - self.last_speech >= 60):
            self.speech.unload()
            self.engine.release()
            log.info("Released idle speech model")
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
            if self.standby and self.standby.state == "Recovery needed":
                raise Problem(503, "restore_pending")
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
            if task.operation == "transcribe" or self.group:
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
        managed = bool(self.group)
        try:
            if not options and self.speech and self.speech.model is not None:
                self.speech.unload()
                self.engine.release()
            samples = self.engine.decode(data[offset:])
            del data
            if task.state == "cancelling":
                raise Cancelled()
            managed = self.choose(bool(options))
            if options and self.mode != "performance" and self.engine.model is not None:
                self.update(task, "Releasing voice model")
                self.engine.unload()
            if managed:
                if self.group:
                    self.standby.check(force=True)
                else:
                    self.update(task, "Checking PolyStrata and freeing GPU memory")
                    self.standby.reserve()
                if task.state == "cancelling":
                    raise Cancelled()
            self.engine.begin_stage(self.speech if options else None)
            if task.state == "cancelling":
                raise Cancelled()
            if options:
                turns = self.speech.run(samples, options, hook)
            else:
                if self.engine.model is None:
                    self.update(task, "Loading voice model")
                    self.engine.load()
                hook("segmentation")
                turns = self.engine.run(samples, hook)
            if managed:
                self.standby.check(force=True)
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
            if self.mode == "automatic" and not options:
                self.engine.voice_peak = 0
            error = ("insufficient_memory" if isinstance(exc, MemoryError)
                     or type(exc).__name__ == "OutOfMemoryError" else "analysis_failed")
        finally:
            try:
                hold = managed and task.group and state == "finished" and task.state != "cancelling"
                if hold:
                    self.group = task.group
                    self.engine.release()
                elif managed:
                    self.update(task, "Releasing audio and restoring PolyStrata")
                    self.free_audio()
                    self.standby.release()
                    self.group = ""
                elif self.mode in ("saving", "external") or error == "insufficient_memory" or (
                        self.mode == "automatic" and (options or self.effective == "saving")):
                    self.free_audio(force=True)
                else:
                    self.engine.release()
            except Exception:
                if managed:
                    self.standby.state = "Recovery needed"
                    log.error("PolyStrata recovery pending. Check the profile and retry.")
                    state, error, result = "failed", "restore_pending", None
                else:
                    state, error, result = "failed", "analysis_failed", None
            finally:
                self.finish(task, state, error, result)
