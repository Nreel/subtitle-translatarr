"""Offline safety checks for the opt-in local PolyStrata exercise."""
import unittest
import tempfile
from pathlib import Path
from standby import Standby
from unittest.mock import Mock, patch

from check_polystrata import Busy, CheckError, PolyStrata, SimulatedFailure


class SwitchingTest(unittest.TestCase):
    def setUp(self):
        self.client = PolyStrata(1234, "original")
        self.state = dict(service="strata", model="original", loaded=True, auto_load=True,
                          started=1, context={"native": 32768},
                          activity=dict(in_flight=0, queued_requests=0, requests=5))
        self.posts = []
        self.probe = Mock()
        self.memory = Mock(side_effect=[2000, 11000])
        self.client.request = self.request
        self.client.check_busy = Mock()

    def request(self, path, body=None):
        if path == "status":
            return self.state
        self.assertEqual(body, {})
        self.posts.append(path)
        if path == "unload?wait=0":
            self.state["loaded"] = False
            return {"status": "unloaded"}
        self.assertEqual(path, "load")
        self.state["loaded"] = True
        return {"status": "loaded"}

    @patch("check_polystrata.time.sleep")
    def test_failure_after_three_probes_restores(self, sleep):
        with self.assertRaises(SimulatedFailure):
            self.client.exercise(self.probe, self.memory)
        self.assertEqual(self.probe.call_count, 3)
        self.assertEqual(self.posts, ["unload?wait=0", "load"])
        self.assertTrue(self.state["loaded"])

    def test_no_writes_for_incompatible_busy_or_sleeping_profile(self):
        for change in ({"loaded": False}, {"model": "other"}, {"auto_load": False},
                       {"activity": {}}, {"activity": dict(self.state["activity"], queued_requests=1)},
                       {"activity": dict(self.state["activity"], in_flight=1)}):
            with self.subTest(change=change), patch.dict(self.state, change), self.assertRaises(CheckError):
                self.client.exercise(self.probe, self.memory)
        self.client.check_busy.assert_not_called()
        self.assertEqual(self.posts, [])

    def test_busy_at_unload_does_not_retry_or_load(self):
        self.client.request = Mock(side_effect=[self.state, self.state, Busy()])
        with self.assertRaises(Busy):
            self.client.exercise(self.probe, self.memory)
        self.assertEqual(self.client.request.call_count, 3)

    def test_cancel_during_probe_restores(self):
        self.probe.side_effect = KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            self.client.exercise(self.probe, self.memory)
        self.assertEqual(self.posts, ["unload?wait=0", "load"])

    def test_restart_during_standby_blocks_restore(self):
        self.probe.side_effect = lambda port: self.state.update(started=2)
        with self.assertRaisesRegex(CheckError, "restarted"):
            self.client.exercise(self.probe, self.memory)
        self.assertEqual(self.posts, ["unload?wait=0"])

    def test_external_wake_does_not_reload(self):
        self.probe.side_effect = lambda port: self.state.update(loaded=True)
        with self.assertRaisesRegex(CheckError, "woke"):
            self.client.exercise(self.probe, self.memory)
        self.assertEqual(self.posts, ["unload?wait=0"])

    def test_reservation_recovery_survives_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            def controller():
                manager = Standby(Path(directory), 1234, "original")
                manager.client.request = self.request
                return manager
            manager = controller()
            manager.reserve()
            self.assertTrue(manager.file.exists())
            manager.check(force=True)
            self.state["started"] += 1
            with self.assertRaises(CheckError):
                controller().recover()
            self.assertTrue(manager.file.exists())
            self.state["started"] -= 1
            controller().recover()
            self.assertFalse(manager.file.exists())
            self.assertEqual(self.posts, ["unload?wait=0", "load"])

    def test_worker_hard_exit_leaves_recoverable_reservation(self):
        import subprocess
        import sys
        with tempfile.TemporaryDirectory() as directory:
            # Crash a disposable process after the durable write. No live GPU needed.
            child = """
import os, sys
from pathlib import Path
from test_polystrata import SwitchingTest, Standby
case = SwitchingTest()
case.setUp()
manager = Standby(Path(sys.argv[1]), 1234, "original")
manager.client.request = case.request
manager.reserve()
os._exit(25)
"""
            result = subprocess.run([sys.executable, "-c", child, directory],
                                    cwd=Path(__file__).parent, timeout=10)
            self.assertEqual(result.returncode, 25)
            manager = Standby(Path(directory), 1234, "original")
            self.assertEqual(manager.state, "Recovery needed")
            self.state["loaded"] = False
            manager.client.request = self.request
            manager.recover()
            manager.recover()
            self.assertFalse(manager.file.exists())
            self.assertEqual(self.posts, ["load"])

    def test_managed_busy_sleeping_and_external_wake(self):
        with tempfile.TemporaryDirectory() as directory:
            m = Standby(Path(directory), 1234, "original")
            m.client.request = self.request
            self.state["activity"]["in_flight"] = 1
            with self.assertRaises(Busy):
                m.reserve()
            self.state["activity"]["in_flight"] = 0
            self.state["loaded"] = False
            m.reserve()
            m.release()
            self.assertEqual(self.posts, [])
            self.state["loaded"] = True
            m.reserve()
            self.state["loaded"] = True
            with self.assertRaises(Busy):
                m.check(force=True)
            m.release()
            self.assertEqual(self.posts, ["unload?wait=0"])
