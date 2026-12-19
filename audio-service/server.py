"""Single-inference pyannote service. Run on a trusted private network."""
import argparse
import hmac
import io
import json
import logging
from logging.handlers import RotatingFileHandler
import os
import socket
import sys
import threading
import time
import warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

os.environ["PYANNOTE_METRICS_ENABLED"] = "0"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["HF_HUB_OFFLINE"] = "1"
import soundfile as sf
import torch
# SoundFile supplies decoded tensors even if the optional TorchCodec DLLs are absent.
with warnings.catch_warnings():
    warnings.filterwarnings("ignore", message=r"\s*torchcodec is not installed correctly.*")
    from pyannote.audio import Pipeline
    from pyannote.audio.telemetry.metrics import is_metrics_enabled


log = logging.getLogger("voices")


def configure_logging(path):
    log.setLevel(logging.INFO)
    for handler in (logging.StreamHandler(sys.stdout),
                    RotatingFileHandler(path, maxBytes=2_000_000, backupCount=3, encoding="utf-8")):
        handler.setFormatter(logging.Formatter("%(asctime)s  %(message)s", "%Y-%m-%d %H:%M:%S"))
        log.addHandler(handler)


def duration(seconds):
    minutes, seconds = divmod(int(seconds), 60)
    return f"{minutes:02}:{seconds:02}"


class Progress:
    stages = {"segmentation": "Detecting speech", "speaker_counting": "Counting speakers",
              "embeddings": "Comparing voices", "discrete_diarization": "Finalizing timeline"}

    def __init__(self):
        self.started = time.monotonic()
        self.last = None
        self.stage = None
        self.finished_stage = None

    def report(self, message):
        log.info("[%s elapsed] %s", duration(time.monotonic() - self.started), message)

    def __call__(self, step_name, *args, completed=None, total=None, **kwargs):
        now = time.monotonic()
        label = self.stages.get(step_name, step_name)
        if total and completed is not None:
            if self.finished_stage == step_name and completed >= total:
                return
            if self.stage == step_name and now - self.last < 10 and completed < total:
                return
            completed = min(completed, total)
            if completed == total:
                self.finished_stage = step_name
            self.report(f"{label}  {100 * completed / total:.1f}% ({completed}/{total})")
        elif step_name == "embeddings":
            self.report("Grouping voices")
        elif self.stage != step_name:
            self.report(label)
        self.last, self.stage = now, step_name


class VoiceServer(ThreadingHTTPServer):
    # server_close joins request threads so an interrupt cannot truncate a result.
    daemon_threads = False
    allow_reuse_address = False

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class Handler(BaseHTTPRequestHandler):
    timeout = 60

    def do_GET(self):
        if self.path != "/health":
            return self.send_error(404)
        if self.headers.get("X-Audio-Probe") == "1" and not self.authorized():
            return self.send_error(401)
        self.send_response(200)
        self.send_header("X-Audio-Device", args.device)
        self.end_headers()
        self.wfile.write(b"ready")

    def authorized(self):
        return not token or hmac.compare_digest(
            self.headers.get("Authorization", "").encode(), ("Bearer " + token).encode()
        )

    def do_POST(self):
        if self.path != "/diarize":
            return self.send_error(404)
        if not self.authorized():
            return self.send_error(401)
        size = self.headers.get("Content-Length", "")
        if not size.isdecimal() or len(size) > 9 or not 0 < int(size) <= 384 * 1024**2:
            return self.send_error(413)
        if not busy.acquire(blocking=False):
            return self.send_error(503)
        progress = Progress()
        try:
            progress.report(f"Receiving audio ({int(size) / 1048576:.1f} MiB)")
            with sf.SoundFile(io.BytesIO(self.rfile.read(int(size)))) as src:
                if (src.format != "FLAC" or src.samplerate != 16000 or src.channels != 1
                        or not 0 < len(src) <= 16000 * 4 * 3600):
                    progress.report("Rejected invalid or unsupported audio")
                    return self.send_error(422)
                samples = torch.from_numpy(src.read(dtype="float32")).unsqueeze(0)
            progress.report(f"Analyzing {duration(samples.shape[1] / 16000)} of audio on {args.device}")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            last = 0

            def heartbeat(*args, **kwargs):
                nonlocal last
                progress(*args, **kwargs)
                if time.monotonic() - last > 10:
                    self.wfile.write(b" ")
                    last = time.monotonic()

            result = model({"waveform": samples, "sample_rate": 16000}, hook=heartbeat)
            turns = [{"speaker": name, "start": t.start, "end": t.end}
                     for t, name in result.speaker_diarization]
            self.wfile.write(json.dumps({"turns": turns}).encode())
            progress.report(f"Finished: {len({t['speaker'] for t in turns})} voices, {len(turns)} turns")
        except (ConnectionError, TimeoutError):
            progress.report("Client disconnected or timed out")
        except Exception as exc:
            progress.report(f"Analysis failed ({type(exc).__name__})")
            raise
        finally:
            if torch.cuda.is_initialized():
                torch.cuda.empty_cache()
            busy.release()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=5761)
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cpu")
    parser.add_argument("--model", type=Path, default=Path(__file__).parent / "model")
    args = parser.parse_args()
    token = os.getenv("AUDIO_ANALYSIS_TOKEN")
    if args.host != "127.0.0.1" and not token:
        parser.error("Set AUDIO_ANALYSIS_TOKEN before listening on the network")
    if is_metrics_enabled():
        parser.error("Unexpected pyannote telemetry setting")
    try:
        server = VoiceServer((args.host, args.port), Handler)
    except OSError as exc:
        parser.error(f"Cannot listen on {args.host}:{args.port}. Check for another running instance. {exc}")
    configure_logging(Path(__file__).with_name("progress.log"))
    log.info("Loading Community-1 on %s (PID %d)", args.device, os.getpid())
    torch.set_num_threads(min(6, torch.get_num_threads()))
    busy = threading.Lock()
    model = Pipeline.from_pretrained(str(args.model.resolve()))
    model.to(torch.device(args.device))
    log.info("Listening on %s:%d (%s)", args.host, args.port, args.device)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log.info("Stopping after the active request finishes" if busy.locked() else "Stopping service")
    finally:
        server.server_close()
        log.info("Service stopped")
