"""Opt-in Japanese ASR over bounded, caller-supplied millisecond windows."""
import gc
import json
import os
from importlib.metadata import version

MODEL = "Qwen3-ASR-1.7B"
REVISION = "7278e1e70fe206f11671096ffdd38061171dd6e5"
SMALL = "Qwen3-ASR-0.6B"
SMALL_REVISION = "5eb144179a02acc5e5ba31e748d22b0cf3e303b0"


def parse_options(raw):
    options = json.loads(raw.decode("utf8"))
    if not isinstance(options, dict) or options.keys() != {"language", "windows", "vocabulary"}:
        raise ValueError()
    windows, terms = options["windows"], options["vocabulary"]
    if (options["language"] != "ja" or not isinstance(windows, list)
            or not 1 <= len(windows) <= 5000 or not isinstance(terms, list)
            or len(terms) > 64 or any(not isinstance(t, str) or not 1 <= len(t) <= 64
                                     or not t.isprintable() for t in terms)
            or len("、".join(terms).encode()) > 2048):
        raise ValueError()
    previous = total = 0
    for pair in windows:
        if not isinstance(pair, list) or len(pair) != 2 or any(type(t) is not int for t in pair):
            raise ValueError()
        start, end = pair
        if not previous <= start < end <= 14400000 or end - start > 30000:
            raise ValueError()
        total += end - start
        previous = start
    if total > 14400000:
        raise ValueError()
    return options


class Speech:
    def __init__(self, path, device, revision=None):
        self.path, self.device = path, device
        self.name, self.revision = MODEL, revision or REVISION
        self.model = None
        self.error = "missing_model"
        if not (path / "config.json").is_file():
            return
        config = json.loads((path / "config.json").read_text(encoding="utf-8"))
        width = config.get("thinker_config", {}).get("text_config", {}).get("hidden_size")
        if config.get("model_type") != "qwen3_asr" or width not in (1024, 2048):
            self.error = "unsupported_speech_model"
            return
        if width == 1024:
            self.name, self.revision = SMALL, revision or SMALL_REVISION
        self.error = "missing_runtime"
        try:
            self.runtime = version("qwen-asr")
        except ImportError:
            return
        self.error = None

    def load(self):
        os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
        import torch
        from qwen_asr import Qwen3ASRModel
        gpu = self.device == "cuda"
        if gpu and torch.cuda.mem_get_info()[0] < 6 * 1024**3:
            raise MemoryError()
        self.model = Qwen3ASRModel.from_pretrained(
            str(self.path.resolve()), device_map=self.device,
            dtype=torch.bfloat16 if gpu and torch.cuda.is_bf16_supported()
            else torch.float16 if gpu else torch.float32,
            max_inference_batch_size=1, max_new_tokens=512)

    def unload(self):
        self.model = None
        gc.collect()

    def run(self, samples, options, hook):
        windows = options["windows"]
        if max(end for _, end in windows) * 16 > samples.shape[-1]:
            from engine import InvalidAudio
            raise InvalidAudio()
        if self.model is None:
            hook("loading_asr")
            self.load()
        audio = samples[0].numpy()
        context = "、".join(options["vocabulary"])
        rows = []
        for i, (start, end) in enumerate(windows):
            hook("transcribing", completed=i, total=len(windows))
            clip = audio[max(0, start-120)*16:(end+120)*16]
            result, = self.model.transcribe(audio=(clip, 16000), language="Japanese", context=context)
            rows.append(dict(start=start, end=end, text=result.text.strip()))
        hook("transcribing", completed=len(rows), total=len(windows))
        return rows
