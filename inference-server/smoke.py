"""Run inside the console image using stdin, with no host ports or weights."""
import json
import os
from pathlib import Path
import secrets
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request as http

token = secrets.token_hex(32)
proc = subprocess.Popen([sys.executable, "server.py", "--host", "0.0.0.0",
                         "--config", "/config", "--model", "/models"],
                        env={**os.environ, "AUDIO_ANALYSIS_TOKEN": token})
try:
    url = "http://127.0.0.1:5761"
    for _ in range(50):
        try:
            assert b"Inference Server" in http.urlopen(url, timeout=2).read()
            break
        except urllib.error.URLError:
            time.sleep(.1)
    else:
        raise RuntimeError("Startup failed")
    assert Path("/config/admin.token").stat().st_size >= 24
    try:
        http.urlopen(url + "/v1/capabilities")
    except urllib.error.HTTPError as exc:
        assert exc.code == 401
    else:
        raise AssertionError("Unauthenticated access")
    req = http.Request(url + "/v1/capabilities", headers={"Authorization": "Bearer " + token})
    assert json.load(http.urlopen(req))["error"] == "missing_model"
finally:
    proc.send_signal(signal.SIGINT)
    assert proc.wait(timeout=5) == 0
print("Linux console smoke passed")
