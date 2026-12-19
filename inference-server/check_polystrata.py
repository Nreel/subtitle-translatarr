"""Local, opt-in integration check. Never imported by the running companion."""
import argparse
import json
import os
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection, HTTPException
from pathlib import Path


class CheckError(Exception):
    pass


class Busy(CheckError):
    pass


class PolyStrata:
    def __init__(self, port, model):
        self.port = port
        self.model = model
        self.identity = None

    def request(self, path, body=None):
        headers = {"Content-Type": "application/json"}
        if key := os.getenv("POLYSTRATA_API_KEY"):
            headers["Authorization"] = "Bearer " + key
        conn = HTTPConnection("127.0.0.1", self.port, timeout=120 if body is not None else 5)
        try:
            conn.request("GET" if body is None else "POST", "/v1/" + path,
                         None if body is None else json.dumps(body), headers)
            response = conn.getresponse()
            if response.status == 409:
                raise Busy("PolyStrata is busy")
            if response.status != 200:
                raise CheckError(f"{path} returned HTTP {response.status}")
            result = json.loads(response.read(1024 * 1024))
            if not isinstance(result, dict):
                raise CheckError("Unexpected response")
            return result
        except (HTTPException, OSError, ValueError):
            raise CheckError(f"{path} unavailable or invalid response") from None
        finally:
            conn.close()

    def status(self):
        data = self.request("status")
        activity = data.get("activity")
        context = data.get("context")
        if (data.get("service") != "strata" or data.get("model") != self.model
                or type(data.get("loaded")) is not bool or data.get("auto_load") is not True
                or type(data.get("started")) is not int or not isinstance(context, dict)
                or type(context.get("native")) is not int or not isinstance(activity, dict)
                or any(type(activity.get(k)) is not int or activity[k] < 0
                       for k in ("in_flight", "queued_requests", "requests"))):
            raise CheckError("Unexpected profile or incompatible status API")
        identity = data["started"], context["native"]
        if self.identity is not None and self.identity != identity:
            raise CheckError("Server restarted or context changed")
        self.identity = identity
        if activity["in_flight"] or activity["queued_requests"]:
            raise Busy("Running or queued requests")
        return data["loaded"], activity["requests"]

    def check_busy(self):
        # A raced load on an already loaded profile leaves it running.
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(self.request, "chat/completions", {
                "model": self.model, "max_tokens": 96,
                "messages": [{"role": "user", "content": "Count from 1 to 100 in words."}]})
            deadline = time.monotonic() + 10
            while not future.done() and time.monotonic() < deadline:
                try:
                    self.status()
                except Busy:
                    try:
                        self.request("load", {})
                    except Busy:
                        future.result()
                        print("Busy control request rejected with HTTP 409")
                        return
                    break
                time.sleep(.05)
            future.result()
            raise CheckError("Could not verify busy rejection")

    def restore(self):
        # No model parameter. Never select a different installed profile.
        if not self.status()[0]:
            start = time.monotonic()
            self.request("load", {})
            if not self.status()[0]:
                raise CheckError("Model did not return to ready")
            print(f"Restored in {time.monotonic() - start:.2f}s")

    def exercise(self, probe, memory):
        if not self.status()[0]:
            raise CheckError("Already in standby. Leaving model unloaded")
        self.check_busy()
        before = memory()
        loaded, requests = self.status()
        if not loaded:
            raise CheckError("Profile went to standby independently")
        restore_needed = True
        start = time.monotonic()
        try:
            try:
                result = self.request("unload?wait=0", {})
            except Busy:
                # Rejection is definitive. Leave the active request alone.
                restore_needed = False
                raise
            if result.get("status") == "not loaded":
                restore_needed = False
                raise CheckError("Profile went to standby independently")
            if result.get("status") != "unloaded" or self.status() != (False, requests):
                raise CheckError("Unexpected standby state")
            print(f"Standby in {time.monotonic() - start:.2f}s")
            for _ in range(3):
                probe(self.port)
                if self.status() != (False, requests):
                    raise CheckError("Model woke or request count changed")
                time.sleep(.4)
            free = memory()
            print(f"GPU free MiB {before} -> {free} (released {free - before})")
            if free <= before:
                raise CheckError("No measurable memory release")
            # Exercise the same cleanup path as a failed audio worker.
            raise SimulatedFailure()
        finally:
            if restore_needed:
                self.restore()


class SimulatedFailure(Exception):
    pass


def probe(port):
    subprocess.run(["node", "-e", """
        const {probeBackend} = require('./src/core/backends');
        probeBackend({baseUrl: 'http://127.0.0.1:' + process.argv[1] + '/v1',
                      apiKey: process.env.POLYSTRATA_API_KEY})
          .then(result => { if (!result.ok) process.exitCode = 1 });
    """, str(port)], cwd=Path(__file__).resolve().parents[1], check=True, timeout=15)


def free_mib():
    return int(subprocess.check_output(["nvidia-smi", "-i", "0", "--query-gpu=memory.free",
                                        "--format=csv,noheader,nounits"], timeout=5))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--exercise", action="store_true", help="Generate, unload and restore on an idle GPU")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Invalid port")
    client = PolyStrata(args.port, args.model)
    loaded, count = client.status()
    print("Ready" if loaded else "Standby", "requests", count)
    if args.exercise:
        try:
            client.exercise(probe, free_mib)
        except SimulatedFailure:
            print("Recovered after simulated worker failure. GPU free MiB", free_mib())


if __name__ == "__main__":
    try:
        main()
    except (CheckError, subprocess.SubprocessError, OSError, ValueError) as exc:
        raise SystemExit(f"Check stopped ({exc}). Verify the original profile in PolyStrata.")
