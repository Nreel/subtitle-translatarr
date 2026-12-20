"""HTTP contract tests. No model downloads, third-party packages or GPU needed."""
import http.client
import json
import threading
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock
from engine import Engine

from server import Server
from tasks import TTL, MAX_RESULTS, InvalidAudio

AUTH = {"Authorization": "Bearer service-test"}
TASK = {**AUTH, "X-Task-Id": "demo", "X-Episode": "S01E02"}


class Fake:
    device = "cpu"
    version = "test"
    error = None

    def __init__(self):
        self.start = threading.Event()
        self.resume = threading.Event()
        self.count = 0

    model = True
    voice_peak = 0

    def load(self):
        self.model = True

    def unload(self):
        self.model = None

    def begin_stage(self, speech):
        pass

    def memory(self, fresh=False):
        return None

    def decode(self, data):
        if data == b"invalid":
            raise InvalidAudio()
        return data

    def run(self, data, hook):
        self.count += 1
        for i in range(4):
            hook("embeddings", completed=i, total=4)
        self.start.set()
        if data == b"slow":
            self.resume.wait(3)
        if data == b"secret":
            raise ValueError("service-test private-audio")
        if data == b"oom":
            raise MemoryError()
        hook("embeddings", completed=4, total=4)
        return [dict(speaker="SPEAKER_00", start=0, end=1)]

    def release(self):
        pass


class Contract(unittest.TestCase):
    def setUp(self):
        self.engine = Fake()
        self.server = Server(("127.0.0.1", 0), self.engine, "service-test", "admin-test")
        self.origin = {"Origin": "http://127.0.0.1:" + str(self.server.server_port),
                       "X-Inference-UI": "1"}
        threading.Thread(target=self.server.serve_forever, args=(.01,), daemon=True).start()

    def tearDown(self):
        self.engine.resume.set()
        self.server.shutdown()
        self.server.server_close()

    def call(self, path, method="GET", body=None, headers=AUTH, status=200):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=4)
        try:
            conn.request(method, path, body, headers)
            response = conn.getresponse()
            payload = response.read()
            self.assertIn(response.status, status if isinstance(status, tuple) else (status,), payload[:200])
            self.assertNotIn(b"service-test", payload)
            self.assertNotIn(b"admin-test", payload)
            self.assertNotIn(b"private-audio", payload)
            self.cookie = response.getheader("Set-Cookie")
            return json.loads(payload) if response.getheader("Content-Type") == "application/json" else payload
        finally:
            conn.close()

    def wait(self, key="demo"):
        for _ in range(100):
            result = self.call("/v1/tasks/" + key)
            if result["state"] not in ("running", "cancelling"):
                return result
            time.sleep(.01)
        self.fail("Task did not finish")

    def test_public_tab_icon(self):
        self.assertIn(b'rel="icon" href="/favicon.svg"', self.call("/", headers={}))
        self.assertIn(b"<svg", self.call("/favicon.svg", headers={}))

    def test_legacy(self):
        self.assertEqual(self.call("/health", headers={**AUTH, "X-Audio-Probe":"1"}), b"ready")
        self.call("/health", headers={}, status=401)
        self.call("/diarize", "POST", b"input", {}, 401)
        self.call("/diarize", "POST", b"invalid", status=422)
        result = self.call("/diarize", "POST", b"valid")
        self.assertEqual(result["turns"][0]["speaker"], "SPEAKER_00")
        self.assertEqual(self.server.jobs.records, {})

    def test_reconnect_and_serialization(self):
        self.call("/v1/tasks", "POST", b"slow", TASK, 202)
        self.assertTrue(self.engine.start.wait(1))
        result = self.call("/v1/tasks/demo")
        self.assertEqual(result["percent"], 75)
        self.assertEqual(result["label"], "S01E02")
        self.call("/v1/tasks/demo", headers={"Authorization":"Bearer other"}, status=401)
        self.call("/v1/tasks", "POST", b"slow", TASK, 202)
        self.call("/v1/tasks", "POST", b"different", TASK, 409)
        self.call("/v1/tasks", "POST", b"slow", {**TASK, "X-Task-Id":"other"}, 409)
        self.call("/diarize", "POST", b"valid", status=503)
        self.engine.resume.set()
        self.assertEqual(self.wait()["turns"][0]["end"], 1)
        self.call("/v1/tasks", "POST", b"slow", TASK)
        self.assertEqual(self.engine.count, 1)
        stages = [r["stage"] for r in self.server.jobs.history]
        self.assertEqual(stages.count("Comparing voices"), 1)
        self.server.jobs.records["demo"].finished -= TTL
        self.call("/v1/tasks/demo", status=404)

    def test_cancel(self):
        self.call("/v1/tasks", "POST", b"slow", TASK, 202)
        self.assertTrue(self.engine.start.wait(1))
        self.assertEqual(self.call("/v1/tasks/demo", "DELETE")["state"], "cancelling")
        self.call("/diarize", "POST", b"valid", status=503)
        self.engine.resume.set()
        self.assertEqual(self.wait()["state"], "cancelled")
        self.assertNotIn("turns", self.call("/v1/tasks/demo"))
        self.call("/diarize", "POST", b"valid")

    def test_error_codes_and_bounds(self):
        self.call("/v1/tasks", "POST", b"x", {**TASK, "Content-Length":"500000000"}, 413)
        self.call("/v1/tasks", "POST", b"x", {**TASK, "X-Operation":"speech"}, 422)
        self.call("/v1/tasks", "POST", b"x", AUTH, 400)
        self.engine.error = "missing_model"
        self.call("/health", status=503)
        self.assertFalse(self.call("/v1/capabilities")["loaded"])
        self.call("/v1/tasks", "POST", b"x", TASK, 503)
        self.engine.error = None
        with self.assertLogs("voices", level="INFO") as logs:
            for i in range(MAX_RESULTS + 1):
                key = str(i)
                audio = b"secret" if i % 2 else b"oom"
                self.call("/v1/tasks", "POST", audio, {**TASK, "X-Task-Id":key}, (200,202))
                self.assertEqual(self.wait(key)["error"], "analysis_failed" if i % 2 else "insufficient_memory")
        self.assertNotIn("private-audio", str(logs.output))
        self.call("/v1/tasks/0", status=404)

    def test_mode_auth_persistence_and_lazy_health(self):
        jobs = self.server.jobs
        self.call("/admin/login", "POST", "admin-test", self.origin)
        headers = {**self.origin, "Cookie": self.cookie.split(";")[0]}
        self.call("/admin/memory", "POST", "saving", headers, 403)
        headers["X-CSRF"] = self.call("/admin/status", headers=headers)["csrf"]
        self.call("/admin/memory", "POST", "saving", headers, 409)
        with TemporaryDirectory() as directory:
            jobs.mode_file = Path(directory) / "memory-mode.txt"
            self.call("/admin/memory", "POST", "other", headers, 400)
            self.call("/admin/memory", "POST", "saving", headers)
            self.assertEqual(jobs.mode_file.read_text(), "saving")
            self.assertEqual(self.call("/health"), b"ready")
            status = self.call("/v1/capabilities")
            self.assertFalse(status["loaded"] or status["audioGroups"])
            self.assertEqual(status["memoryMode"], "saving")
            self.call("/v1/tasks", "POST", b"slow", TASK, 202)
            self.call("/admin/memory", "POST", "automatic", headers, 409)
            self.engine.resume.set()
            self.assertEqual(self.wait()["state"], "finished")
            self.assertIsNone(self.engine.model)
            self.assertEqual(jobs.mode_file.read_text(), "saving")

    def test_shared_voices_then_asr_and_single_release(self):
        jobs = self.server.jobs
        calls = []
        jobs.standby = Mock(state="Ready")
        jobs.standby.reserve.side_effect = lambda: calls.append("standby")
        jobs.standby.release.side_effect = lambda: calls.append("restore")
        jobs.configure("saving")
        self.assertTrue(self.call("/v1/capabilities")["audioGroups"])
        self.engine.model = None
        def load():
            calls.append("voices")
            self.engine.model = True

        def unload():
            if self.engine.model:
                calls.append("free voices")
            self.engine.model = None

        self.engine.load, self.engine.unload = load, unload
        headers = {**TASK, "X-Speech-Group":"batch"}
        for key in ("one", "two"):
            self.call("/v1/tasks", "POST", b"audio", {**headers, "X-Task-Id":key}, (200, 202))
            self.assertEqual(self.wait(key)["state"], "finished")
        self.call("/v1/groups/other", "DELETE", status=409)
        jobs.speech = Mock(error=None, model=None, revision="test")
        jobs.speech.name = "Qwen3-ASR-1.7B"
        jobs.speech.run.side_effect = lambda *args: calls.append("speech") or []
        jobs.speech.unload.side_effect = lambda: calls.append("free speech")
        raw = json.dumps(dict(language="ja", windows=[[0, 900]], vocabulary=[])).encode()
        self.call("/v1/tasks", "POST", raw+b"audio", {**headers, "X-Operation":"transcribe",
                  "X-Options-Bytes":str(len(raw)), "X-ASR-Revision":"test"}, (200, 202))
        self.assertEqual(self.wait()["state"], "finished")
        self.call("/v1/groups/batch", "DELETE")
        self.call("/v1/groups/batch", "DELETE")
        self.assertEqual(calls, ["standby", "voices", "free voices", "speech", "free speech", "restore"])

    def test_managed_voice_only_failed_load_cancel_and_restore_failure(self):
        jobs = self.server.jobs
        jobs.configure("saving")
        jobs.standby = Mock(state="Ready")
        self.engine.model = None
        load = self.engine.load
        self.engine.load = Mock(side_effect=MemoryError)
        self.call("/v1/tasks", "POST", b"x", TASK, (200, 202))
        self.assertEqual(self.wait()["error"], "insufficient_memory")
        self.engine.load = load
        self.call("/v1/tasks", "POST", b"slow", {**TASK, "X-Task-Id":"cancel", "X-Speech-Group":"g"}, 202)
        self.assertTrue(self.engine.start.wait(2))
        self.call("/v1/tasks/cancel", "DELETE")
        self.engine.resume.set()
        self.assertEqual(self.wait("cancel")["state"], "cancelled")
        self.assertFalse(jobs.group)
        self.assertIsNone(self.engine.model)
        jobs.standby.release.side_effect = RuntimeError()
        with self.assertLogs("voices", level="ERROR"):
            self.call("/v1/tasks", "POST", b"x", {**TASK, "X-Task-Id":"failure"}, (200,202))
            self.assertEqual(self.wait("failure")["state"], "failed")
        self.assertTrue(self.call("/v1/capabilities")["recoveryPending"])
        self.call("/v1/groups/g", "DELETE", status=503)
        self.assertEqual(jobs.standby.reserve.call_count, 3)

    def test_automatic_measured_headroom_and_external(self):
        jobs = self.server.jobs
        jobs.standby = Mock(state="Ready")
        jobs.configure("automatic")
        self.engine.memory = Mock(return_value={"free": 4 * 1024**3})
        self.assertTrue(jobs.choose(False))
        self.engine.voice_peak = 2 * 1024**3
        self.assertFalse(jobs.choose(False))
        self.assertTrue(jobs.choose(True))
        self.engine.memory.return_value = {"free": 2 * 1024**3}
        self.assertTrue(jobs.choose(False))
        jobs.configure("external")
        self.call("/diarize", "POST", b"audio")
        jobs.standby.reserve.assert_not_called()
        jobs.standby.release.assert_not_called()
        self.assertIsNone(self.engine.model)
        self.assertFalse(self.call("/v1/capabilities")["speechGroups"])

    def test_low_memory_guards_before_load(self):
        e = Engine.__new__(Engine)
        e.device, e.model, e.torch = "cuda", None, Mock()
        e.memory = Mock(return_value={"free": 1024**3})
        with self.assertRaises(MemoryError):
            e.begin_stage(None)
        with self.assertRaises(MemoryError):
            e.begin_stage(Mock(whisper=False, model=None))
        e.begin_stage(Mock(whisper=True, model=None))
        e.torch.cuda.reset_peak_memory_stats.assert_called_once()

    def test_dashboard(self):
        self.call("/admin/status", status=401)
        self.call("/admin/login", "POST", "admin-test", {}, 403)
        self.call("/admin/login", "POST", "service-test", self.origin, 401)
        self.call("/admin/login", "POST", "admin-test", self.origin)
        self.assertIn("HttpOnly", self.cookie)
        session = {**self.origin, "Cookie": self.cookie.split(";")[0]}
        self.call("/v1/capabilities", headers=session, status=401)
        self.call("/v1/tasks", "POST", b"slow", TASK, 202)
        status = self.call("/admin/status", headers=session)
        self.assertEqual(status["active"]["id"], "demo")
        self.call("/admin/tasks/demo", "DELETE", headers=session, status=403)
        session["X-CSRF"] = status["csrf"]
        self.call("/admin/tasks/demo", "DELETE", headers={**session,"Origin":"http://example.org"}, status=403)
        self.call("/admin/tasks/demo", "DELETE", headers=session)
        self.engine.resume.set()
        self.assertEqual(self.wait()["state"], "cancelled")
        self.call("/admin/logout", "POST", headers=session)
        self.call("/admin/status", headers=session, status=401)

    def test_multilingual_speech_clips_eof_and_preserves_windows(self):
        from speech import Speech, parse_options, LANGUAGES
        from unittest.mock import Mock, MagicMock
        self.assertEqual(len(LANGUAGES), 30)
        windows = [[0, 500], [600, 1032], [1010, 1100]]
        options = parse_options(json.dumps(dict(language="en", windows=windows, vocabulary=[])).encode())
        samples = MagicMock(shape=(1, 16000))
        samples[0].numpy.return_value = range(16000)
        engine = Speech.__new__(Speech)
        engine.model = Mock()
        engine.model.transcribe.return_value = [Mock(text=" hello ")]
        result = engine.run(samples, options, Mock())
        self.assertEqual([[r["start"], r["end"]] for r in result], windows)
        self.assertEqual([r["text"] for r in result], ["hello", "hello", ""])
        self.assertEqual(engine.model.transcribe.call_count, 2)
        last = engine.model.transcribe.call_args.kwargs
        self.assertEqual(last["language"], "English")
        self.assertEqual(last["audio"][0].stop, 16000)

    def test_speech(self):
        from types import SimpleNamespace
        options = dict(language="ja", windows=[[100, 900]], vocabulary=["名前"])
        raw = json.dumps(options).encode()
        headers = {**TASK, "X-Operation":"transcribe", "X-Options-Bytes":str(len(raw)),
                   "X-ASR-Revision":"example"}
        self.call("/v1/tasks", "POST", raw+b"audio", headers, 422)
        def run(data, opts, hook):
            self.assertEqual(data, b"audio")
            self.assertEqual(opts, options)
            hook("transcribing", completed=1, total=1)
            return [dict(start=100, end=900, text="日本語")]
        self.server.jobs.speech = SimpleNamespace(model=None, error=None, revision="example", run=run)
        self.assertIn("en", self.call("/v1/capabilities")["speech"]["languages"])
        self.assertIn("transcribe", self.call("/v1/capabilities")["operations"])
        self.call("/diarize", "POST", raw+b"audio", headers, 422)
        self.call("/v1/tasks", "POST", raw+b"audio", {**headers, "X-ASR-Revision":"old"}, 409)
        self.call("/v1/tasks", "POST", raw.replace(b"ja", b"xx")+b"audio", headers, 400)
        self.call("/v1/tasks", "POST", raw+b"audio", headers, (200,202))
        result = self.wait()
        self.assertEqual(result["segments"][0]["text"], "日本語")
        self.assertNotIn("turns", result)
        self.call("/v1/tasks", "POST", raw+b"audio", headers)
        self.call("/v1/tasks", "POST", raw+b"audio", TASK, 409)
        self.call("/v1/tasks", "POST", raw.replace(b"900", b"901")+b"audio", headers, 409)

    def test_managed_speech_group_ownership_release_and_expiry(self):
        from unittest.mock import Mock
        jobs = self.server.jobs
        jobs.standby = Mock(state="Ready")
        jobs.speech = Mock(model=None, error=None, revision="test")
        jobs.speech.name = "Qwen3-ASR-1.7B"
        jobs.speech.run.return_value = [dict(start=0, end=900, text="日本語")]
        raw = json.dumps(dict(language="ja", windows=[[0, 900]], vocabulary=[])).encode()
        headers = {**TASK, "X-Operation":"transcribe", "X-Options-Bytes":str(len(raw)),
                   "X-ASR-Revision":"test", "X-Speech-Group":"batch"}
        for key in ("a", "b"):
            self.call("/v1/tasks", "POST", raw+b"audio", {**headers, "X-Task-Id":key}, (200, 202))
            self.assertEqual(self.wait(key)["state"], "finished")
            self.call("/v1/groups/other", "DELETE", status=409)
            self.call("/diarize", "POST", b"input", status=503)
        jobs.standby.reserve.assert_called_once()
        jobs.standby.release.assert_not_called()
        self.call("/v1/groups/batch", "DELETE")
        jobs.standby.release.assert_called_once()
        self.call("/v1/groups/batch", "DELETE")
        jobs.standby.release.assert_called_once()
        with jobs.lock:
            jobs.group = "expired"
            jobs.last_speech -= 61
            jobs.prune()
            self.assertEqual(jobs.active.state, "restoring")
        for _ in range(200):
            if not jobs.active:
                break
            time.sleep(.01)
        self.assertFalse(jobs.group)
        self.assertEqual(jobs.standby.release.call_count, 2)

    def test_restore_progress_busy_and_retry(self):
        from unittest.mock import Mock
        jobs = self.server.jobs
        jobs.group = "batch"
        jobs.last_speech = time.monotonic()
        jobs.standby = Mock(state="Ready")
        def fail():
            self.engine.start.set()
            self.engine.resume.wait(3)
            raise TimeoutError()
        jobs.standby.release.side_effect = fail
        with self.server.jobs.lock:
            self.assertIsNone(jobs.active)
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(1) as executor:
            pending = executor.submit(self.call, "/v1/groups/batch", "DELETE", status=503)
            self.assertTrue(self.engine.start.wait(1))
            try:
                self.assertEqual(jobs.active.state, "restoring")
                self.call("/v1/tasks", "POST", b"input", TASK, 409)
                self.call("/v1/groups/batch", "DELETE", status=409)
            finally:
                self.engine.resume.set()
            pending.result()
        self.assertEqual(jobs.group, "batch")
        self.assertIsNone(jobs.active)
        jobs.standby.release.side_effect = None
        self.call("/v1/groups/batch", "DELETE")
        self.assertFalse(jobs.group)

    def test_idle_speech_release(self):
        from unittest.mock import Mock
        jobs = self.server.jobs
        with jobs.lock:
            jobs.speech = Mock()
            jobs.last_speech = time.monotonic()
            jobs.prune()
            jobs.speech.unload.assert_not_called()
            jobs.last_speech -= 61
            jobs.prune()
            jobs.speech.unload.assert_called_once()
            jobs.speech = None

    def test_whisper_adapter_and_language_guard(self):
        from speech import Speech, WHISPER, WHISPER_REVISION
        from unittest.mock import Mock, MagicMock, patch
        from tempfile import TemporaryDirectory
        from pathlib import Path
        with TemporaryDirectory() as directory:
            path = Path(directory)
            config = dict(model_type="whisper", d_model=384, vocab_size=51865)
            (path / "config.json").write_text(json.dumps(config))
            self.assertEqual(Speech(path, "cpu").error, "unsupported_speech_model")
            (path / "generation_config.json").write_text(json.dumps(
                dict(is_multilingual=True, lang_to_id={"<|en|>": 1, "<|ja|>": 2})))
            self.assertEqual(Speech(path, "cpu").error, "missing_model")
            (path / "model.safetensors").touch()
            with patch("speech.version", return_value="test"):
                engine = Speech(path, "cpu")
            self.assertIsNone(engine.error)
            self.server.jobs.speech = engine
            info = self.call("/v1/capabilities")["speech"]
            self.assertEqual((info["model"], info["revision"]), (WHISPER, WHISPER_REVISION))
            self.assertEqual(info["languages"], ["en", "ja"])
            self.assertFalse(info["vocabulary"])
            opts = dict(language="yue", windows=[[0, 1000]], vocabulary=[])
            raw = json.dumps(opts).encode()
            headers = {**TASK, "X-Operation": "transcribe", "X-Options-Bytes": str(len(raw)),
                       "X-ASR-Revision": WHISPER_REVISION, "X-ASR-Model": WHISPER}
            self.call("/v1/tasks", "POST", raw + b"audio", headers, 422)
            samples = MagicMock(shape=(1, 500000))
            samples[0].numpy.return_value = range(500000)
            engine.model = Mock()
            engine.model.recognize.return_value = "Hello"
            rows = engine.run(samples, dict(opts, language="en", windows=[[100, 30100]]), Mock())
            self.assertEqual(rows, [dict(start=100, end=30100, text="Hello")])
            engine.model.recognize.assert_called_once_with(range(1600, 481600), "en")
            engine.unload()
            self.assertIsNone(engine.model)

    def test_windows(self):
        from speech import parse_options
        for windows in [[], [[False, 4]], [[4, 3]], [[0, 30001]], [[1, 5],[0, 7]], [[0, 1]]*5001]:
            with self.assertRaises(ValueError):
                parse_options(json.dumps(dict(windows=windows, language="ja", vocabulary=[])).encode())

    def test_voice_only_launcher_defaults_override_and_shutdown(self):
        import subprocess
        import sys
        import os
        with TemporaryDirectory() as directory:
            root = Path(directory)
            env = {k: v for k, v in os.environ.items() if k not in
                   ("INFERENCE_MEMORY_MODE", "AUDIO_ANALYSIS_TOKEN", "INFERENCE_ADMIN_PASSWORD")}
            for override in ([], ["--memory-mode", "external"]):
                proc = subprocess.Popen([sys.executable, str(Path(__file__).with_name("server.py")),
                                         "--config", directory, "--port", "0", "--device", "cuda",
                                         "--model", directory, "--polystrata-model", "test", *override],
                                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env)
                try:
                    for _ in range(150):
                        log = root / "progress.log"
                        if log.exists() and log.read_text().count("Listening on") == (2 if override else 1):
                            break
                        time.sleep(.03)
                    (root / "stop.request").touch()
                    output = proc.communicate(timeout=5)[0]
                    self.assertEqual(proc.returncode, 0, output)
                    self.assertIn(b"Service stopped", output)
                    self.assertIn(b"(external)" if override else b"(automatic)", output)
                    self.assertEqual((root / "memory-mode.txt").read_text(), "automatic")
                finally:
                    if proc.poll() is None:
                        proc.terminate()
                        proc.wait(timeout=5)

    def test_credentials(self):
        with self.assertRaises(ValueError):
            Server(("0.0.0.0", 0), self.engine, "", "admin")
        with self.assertRaises(ValueError):
            Server(("127.0.0.1", 0), self.engine, "same", "same")


if __name__ == "__main__":
    unittest.main()
