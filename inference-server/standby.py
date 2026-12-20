"""Opt-in local PolyStrata control for the serialized speech worker."""
import json
import os
import time
from check_polystrata import Busy, CheckError, PolyStrata


class Standby:
    def __init__(self, config, port, model):
        self.file = config / "restore-polystrata.json"
        self.client = PolyStrata(port, model)
        self.last_check = 0
        self.state = "Recovery needed" if self.file.exists() else "Ready"

    def clear(self):
        self.file.unlink(missing_ok=True)
        self.state = "Ready"

    def recover(self):
        if not self.file.exists():
            return
        self.state = "Recovery needed"
        saved = json.loads(self.file.read_text())
        c = self.client
        if saved.get("model") != c.model or saved.get("port") != c.port:
            raise CheckError("Check saved profile before recovery")
        c.identity = None
        loaded, _ = c.status()
        if not loaded and list(c.identity) != saved.get("identity"):
            raise CheckError("Different server in standby")
        if not loaded:
            c.restore()
        self.clear()

    def reserve(self):
        self.recover()
        c = self.client
        c.identity = None
        loaded, count = c.status()
        if loaded:
            tmp = self.file.with_suffix(".tmp")
            with tmp.open("w") as f:
                json.dump(dict(model=c.model, port=c.port, identity=c.identity), f)
                f.flush()
                os.fsync(f.fileno())
            tmp.replace(self.file)
            try:
                reply = c.request("unload?wait=0", {})
            except Busy:
                self.clear()
                raise
            if reply.get("status") == "not loaded":
                self.clear()
                raise Busy("Independent standby")
            if reply.get("status") != "unloaded":
                raise CheckError("Unexpected standby response")
        if c.status() != (False, count):
            raise Busy("Concurrent generation")
        self.count = count
        self.last_check = time.monotonic()
        self.state = "Standby during speech recognition"

    def check(self, force=False):
        if force or time.monotonic() - self.last_check >= 10:
            if self.client.status() != (False, self.count):
                raise Busy("PolyStrata woke during transcription")
            self.last_check = time.monotonic()

    def release(self):
        self.recover()
        self.state = "Ready"
