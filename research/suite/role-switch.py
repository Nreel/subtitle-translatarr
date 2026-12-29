"""Run one Gemma block on Windows, then return the user's Qwen profile to service."""
import argparse
import json
from pathlib import Path
import socket
import shutil
import subprocess
import sys
import time

repo = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(repo / "inference-server"))
from standby import Standby
from check_polystrata import PolyStrata, CheckError

work = repo / "data/research-v1/roles-switch"
qwen = "qwen4-35b-a3b-ud-q4_k_xl"
gemma = "gemma-4-26b-a4b-qat-ud-q4_k_xl"


def gpu_sample(stage):
    if not shutil.which("nvidia-smi"):
        return
    try:
        query = ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"]
        used = subprocess.check_output(query, timeout=5, text=True, creationflags=subprocess.CREATE_NO_WINDOW)
        sample = {"time": time.time(), "stage": stage, "used_mib": [int(n) for n in used.splitlines()]}
        with (work / "gpu.jsonl").open("a") as f:
            print(json.dumps(sample), file=f)
        print(stage, sample["used_mib"], "MiB", flush=True)
    except (OSError, ValueError, subprocess.SubprocessError):
        print("Could not read GPU memory", flush=True)


def run(profile, stages, standalone=False):
    home = profile.parent
    python = home / ".venv/Scripts/python.exe"
    server = home / "serve/server.py"
    if not (python.is_file() and server.is_file() and json.loads(profile.read_text())["model_name"] == gemma):
        raise ValueError("Expected the installed Gemma profile in the PolyStrata terminal directory")
    work.mkdir(parents=True, exist_ok=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 18783))
    standby = None if standalone else Standby(work, 8080, qwen)
    if standalone:
        if (work / "restore-polystrata.json").exists():
            raise CheckError("Check pending standby recovery")
        for port in (8080, 8780):
            with socket.socket() as sock:
                if sock.connect_ex(("127.0.0.1", port)) == 0:
                    raise CheckError("Another local server is active")
        gpu_sample("Before temporary session")
    else:
        standby.recover()
        if not standby.client.status()[0]:
            raise CheckError("Qwen must start loaded")
    temp = PolyStrata(18783, gemma)
    try:
        if standby:
            gpu_sample("Qwen before standby")
            standby.reserve()
            standby.check(force=True)
            gpu_sample("Qwen in standby")
        cmd = [str(python), str(server), "--engine", "strata", "--config", str(profile),
               "--host", "127.0.0.1", "--port", "18783"]
        with (work / "local.log").open("a") as log:
            proc = subprocess.Popen(cmd, cwd=home, stdout=log, stderr=log, creationflags=subprocess.CREATE_NO_WINDOW)
            try:
                for _ in range(120):
                    if proc.poll() is not None:
                        raise RuntimeError("Temporary server exited")
                    if standby:
                        standby.check()
                    try:
                        if temp.status()[0]:
                            break
                    except CheckError:
                        pass
                    time.sleep(1)
                else:
                    raise RuntimeError("Temporary server unavailable")
                print("Gemma ready", flush=True)
                gpu_sample("Gemma ready")
                for stage in stages:
                    if standby:
                        standby.check(force=True)
                    command = (["node", "research/suite/holdout.cjs", "run"] if stage == "holdout" else
                               ["node", "research/suite/judge.cjs", "run"] if stage == "prompt" else
                               ["node", "research/suite/reverse.cjs", "run"] if stage == "reverse" else
                               ["node", "research/suite/roles.cjs", stage, "G"])
                    with subprocess.Popen(command, cwd=repo) as child:
                        try:
                            while child.poll() is None:
                                if standby:
                                    standby.check()
                                time.sleep(1)
                        finally:
                            if child.poll() is None:
                                child.terminate()
                        if child.wait():
                            raise RuntimeError("Stage failed: " + stage)
                    gpu_sample("Gemma after " + stage)
            finally:
                if proc.poll() is None:
                    try:
                        if temp.status()[0]:
                            temp.request("unload?wait=0", {})
                    finally:
                        proc.terminate()
                        proc.wait(timeout=30)
                        gpu_sample("Gemma unloaded")
    finally:
        if standby:
            standby.release()
            print("Qwen restored", standby.client.status()[0], flush=True)
            gpu_sample("Qwen restored")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("profile", type=Path)
    parser.add_argument("stages", nargs="+", choices=["draft", "judge", "fix", "edit", "thinking", "holdout", "prompt", "reverse"])
    parser.add_argument("--standalone", action="store_true", help="Require both usual servers to be offline")
    args = parser.parse_args()
    run(args.profile.resolve(), args.stages, args.standalone)
