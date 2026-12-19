"""Offline Community-1 adapter. Import ML packages only when a model is present."""
import io
import os
import warnings
from importlib.metadata import version


class InvalidAudio(Exception):
    pass


class Engine:
    def __init__(self, path, device):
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
            model = Pipeline.from_pretrained(str(path.resolve()))
            model.to(torch.device(device))
            self.model = model
            self.error = None
        except MemoryError:
            self.error = "insufficient_memory"
        except Exception as exc:
            if type(exc).__name__ == "OutOfMemoryError":
                self.error = "insufficient_memory"

    def memory(self):
        if self.device == "cuda" and self.model is not None:
            try:
                free, total = self.torch.cuda.mem_get_info()
                return {"free": free, "total": total}
            except RuntimeError:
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
        return [{"speaker": name, "start": t.start, "end": t.end}
                for t, name in result.speaker_diarization]

    def release(self):
        if self.torch.cuda.is_initialized():
            self.torch.cuda.empty_cache()
