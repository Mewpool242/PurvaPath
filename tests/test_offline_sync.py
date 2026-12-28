import subprocess
import unittest
from pathlib import Path


class TestOfflineSyncQueue(unittest.TestCase):
    def test_node_offline_sync_suite(self) -> None:
        js_test = Path(__file__).resolve().parent / "test_offline_sync.js"
        proc = subprocess.run(
            ["node", "--test", str(js_test)],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")


if __name__ == "__main__":
    unittest.main()
