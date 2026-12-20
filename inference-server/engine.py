"""Offline Community-1 adapter. Import ML packages only when a model is present."""
import gc
import io
import os
import subprocess
import time
from pathlib import Path
import warnings
from importlib.metadata import version


class InvalidAudio(Exception):
    pass


class Engine:
    def __init__(self, path, device, *, eager=True):
        self.path = path
        self.voice_peak = 0
        self.sampled_at = 0
        self.available = None
        self.device = device
        self.error = "missing_model"
        self.version = None
        self.model = None
        if not (path / "config.yaml").is_file():
            return
        os.environ.update(PYANNOTE_METRICS_ENABLED="0", HF_HUB_DISABLE_TELEMETRY="1",
                          HF_HUB_OFFLINE="1")
        try:
            self.error = "missing_runtime"
            import soundfile
            import torch
            with warnings.catch_warnings():
                warnings.filterwarnings("ignore", message=r"\s*torchcodec is not installed correctly.*")
                from pyannote.audio import Pipeline
                from pyannote.audio.telemetry.metrics import is_metrics_enabled
            self.version = version("pyannote.audio")
            if is_metrics_enabled():
                return
            self.torch = torch
            self.sf = soundfile
            torch.set_num_threads(min(6, torch.get_num_threads()))
            self.error = "device_unavailable"
            if device == "cuda" and not torch.cuda.is_available():
                return
            self.error = "model_load_failed"
            self.pipeline = Pipeline
            if eager:
                self.load()
            self.error = None
        except MemoryError:
            self.error = "insufficient_memory"
        except Exception as exc:
            if type(exc).__name__ == "OutOfMemoryError":
                self.error = "insufficient_memory"

    def load(self):
        if self.model is None:
            try:
                model = self.pipeline.from_pretrained(str(self.path.resolve()))
                model.to(self.torch.device(self.device))
                self.model = model
            except Exception as exc:
                if not isinstance(exc, MemoryError) and type(exc).__name__ != "OutOfMemoryError":
                    self.error = "model_load_failed"
                raise

    def unload(self):
        self.model = None
        gc.collect()
        self.release()

    def begin_stage(self, speech):
        if self.device != "cuda":
            return
        memory = self.memory(fresh=True)
        # Warm stages already own their weights. Keep workspace headroom.
        cold = (speech or self).model is None
        minimum = (1 if speech.whisper else 6) if speech else 2
        if not memory or memory["free"] < (minimum if cold else .5) * 1024**3:
            raise MemoryError()
        self.torch.cuda.reset_peak_memory_stats()

    def physical_free(self):
        # WDDM can report a per-process budget even with another engine loaded.
        uuid = str(self.torch.cuda.get_device_properties(0).uuid).removeprefix("GPU-")
        smi = Path(os.environ["SystemRoot"]) / "System32" / "nvidia-smi.exe"
        output = subprocess.check_output(
            [str(smi), "-i", "GPU-" + uuid, "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
            timeout=3, creationflags=subprocess.CREATE_NO_WINDOW, stderr=subprocess.DEVNULL)
        return int(output) * 1024**2

    def memory(self, fresh=False):
        if self.device == "cuda" and self.error is None:
            try:
                free, total = self.torch.cuda.mem_get_info()
                if os.name == "nt":
                    if fresh or time.monotonic() - self.sampled_at >= 2 or not self.sampled_at:
                        self.available = self.physical_free()
                        self.sampled_at = time.monotonic()
                    free = min(free, self.available)
                return {"free": free, "total": total}
            except (RuntimeError, OSError, ValueError, AttributeError, subprocess.SubprocessError):
                pass
        return None

    def decode(self, data):
        try:
            with self.sf.SoundFile(io.BytesIO(data)) as src:
                if (src.format != "FLAC" or src.samplerate != 16000 or src.channels != 1
                        or not 0 < len(src) <= 16000 * 4 * 3600):
                    raise InvalidAudio()
                samples = src.read(dtype="float32")
                if len(samples) != len(src):
                    raise InvalidAudio()
                return self.torch.from_numpy(samples).unsqueeze(0)
        except (RuntimeError, ValueError):
            raise InvalidAudio() from None

    def run(self, samples, hook):
        result = self.model({"waveform": samples, "sample_rate": 16000}, hook=hook)
        if self.device == "cuda":
            self.voice_peak = max(self.voice_peak, self.torch.cuda.max_memory_reserved())
        return [{"speaker": name, "start": t.start, "end": t.end}
                for t, name in result.speaker_diarization]

    def release(self):
        if hasattr(self, "torch") and self.torch.cuda.is_initialized():
            self.torch.cuda.empty_cache()
