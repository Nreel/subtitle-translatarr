"""Opt-in multilingual ASR over bounded, caller-supplied millisecond windows."""
import gc
import json
import os
from importlib.metadata import version

MODEL = "Qwen3-ASR-1.7B"
REVISION = "7278e1e70fe206f11671096ffdd38061171dd6e5"
WHISPER = "whisper-tiny"
WHISPER_REVISION = "169d4a4341b33bc18d8881c4b69c2e104e1cc0af"
SMALL = "Qwen3-ASR-0.6B"
SMALL_REVISION = "5eb144179a02acc5e5ba31e748d22b0cf3e303b0"


LANGUAGES = {
    "zh": "Chinese", "en": "English", "yue": "Cantonese", "ar": "Arabic",
    "de": "German", "fr": "French", "es": "Spanish", "pt": "Portuguese",
    "id": "Indonesian", "it": "Italian", "ko": "Korean", "ru": "Russian",
    "th": "Thai", "vi": "Vietnamese", "ja": "Japanese", "tr": "Turkish",
    "hi": "Hindi", "ms": "Malay", "nl": "Dutch", "sv": "Swedish",
    "da": "Danish", "fi": "Finnish", "pl": "Polish", "cs": "Czech",
    "tl": "Filipino", "fa": "Persian", "el": "Greek", "ro": "Romanian",
    "hu": "Hungarian", "mk": "Macedonian",
}


def parse_options(raw):
    options = json.loads(raw.decode("utf8"))
    if not isinstance(options, dict) or options.keys() != {"language", "windows", "vocabulary"}:
        raise ValueError()
    windows, terms = options["windows"], options["vocabulary"]
    if (not isinstance(options["language"], str) or options["language"] not in LANGUAGES or not isinstance(windows, list)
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


class WhisperAdapter:
    """Multilingual Transformers checkpoint. No remote code, translation or history."""
    def __init__(self, path, device):
        import torch
        from transformers import WhisperProcessor, WhisperForConditionalGeneration
        self.device = device
        self.dtype = torch.float16 if device == "cuda" else torch.float32
        self.processor = WhisperProcessor.from_pretrained(str(path), local_files_only=True)
        self.model = WhisperForConditionalGeneration.from_pretrained(
            str(path), local_files_only=True, use_safetensors=True, dtype=self.dtype).to(device).eval()

    def recognize(self, clip, language):
        import torch
        inputs = self.processor(clip, sampling_rate=16000, return_tensors="pt", return_attention_mask=True)
        with torch.inference_mode():
            tokens = self.model.generate(
                inputs.input_features.to(self.device, dtype=self.dtype),
                attention_mask=inputs.attention_mask.to(self.device),
                language=language, task="transcribe", do_sample=False,
                return_timestamps=False, max_new_tokens=256)
        return self.processor.batch_decode(tokens, skip_special_tokens=True)[0].strip()


class Speech:
    languages = tuple(LANGUAGES)
    vocabulary = True
    whisper = False

    def __init__(self, path, device, revision=None):
        self.path, self.device = path, device
        self.name, self.revision = MODEL, revision or REVISION
        self.model = None
        self.error = "missing_model"
        if not (path / "config.json").is_file():
            return
        config = json.loads((path / "config.json").read_text(encoding="utf-8"))
        width = config.get("thinker_config", {}).get("text_config", {}).get("hidden_size")
        if config.get("model_type") == "whisper":
            self.error = "unsupported_speech_model"
            generation = path / "generation_config.json"
            if (config.get("d_model") != 384 or config.get("vocab_size") != 51865
                    or not generation.is_file()):
                return
            info = json.loads(generation.read_text(encoding="utf-8"))
            if not info.get("is_multilingual"):
                return
            self.languages = tuple(code for code in LANGUAGES if f"<|{code}|>" in info.get("lang_to_id", {}))
            if not self.languages:
                return
            self.whisper, self.vocabulary = True, False
            self.name, self.revision = WHISPER, revision or WHISPER_REVISION
            if not (path / "model.safetensors").is_file():
                self.error = "missing_model"
                return
        elif config.get("model_type") != "qwen3_asr" or width not in (1024, 2048):
            self.error = "unsupported_speech_model"
            return
        elif width == 1024:
            self.name, self.revision = SMALL, revision or SMALL_REVISION
        self.error = "missing_runtime"
        try:
            self.runtime = version("transformers" if self.whisper else "qwen-asr")
        except ImportError:
            return
        self.error = None

    def load(self):
        os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
        import torch
        if self.whisper:
            self.model = WhisperAdapter(self.path.resolve(), self.device)
            return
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
        language = LANGUAGES[options["language"]]
        length = samples.shape[-1]
        if windows[0][0] * 16 >= length:
            return [dict(start=start, end=end, text="") for start, end in windows]
        if self.model is None:
            hook("loading_asr")
            self.load()
        audio = samples[0].numpy()
        context = "、".join(options["vocabulary"])
        rows = []
        for i, (start, end) in enumerate(windows):
            hook("transcribing", completed=i, total=len(windows))
            # Subtitle clocks can run past EOF. Never recognize padding alone.
            if start * 16 >= length:
                rows.append(dict(start=start, end=end, text=""))
                continue
            clip = audio[max(0, start-120)*16:min(length, (end+120)*16)]
            if self.whisper:
                # Drop edge padding before truncating a full 30-second window.
                if len(clip) > 480000:
                    clip = audio[start*16:end*16]
                text = self.model.recognize(clip, options["language"])
            else:
                result, = self.model.transcribe(audio=(clip, 16000), language=language, context=context)
                text = result.text.strip()
            rows.append(dict(start=start, end=end, text=text))
        hook("transcribing", completed=len(rows), total=len(windows))
        return rows
