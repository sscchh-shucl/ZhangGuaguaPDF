import os
from pathlib import Path
import queue
import threading

import pytest

from app.core.desktop_instance import DesktopInstance


@pytest.mark.skipif(os.name != "nt", reason="Windows 本地进程通信")
def test_forward_and_reopen(tmp_path: Path):
    owner = DesktopInstance(tmp_path)
    received = queue.Queue()
    try:
        assert owner.acquire_or_forward(None)
        threading.Thread(target=owner.serve, args=(received.put,), daemon=True).start()
        for filename in ["中文 1.pdf", "另一个.pdf", None]:
            sender = DesktopInstance(tmp_path)
            try:
                path = str(tmp_path / filename) if filename else ""
                assert not sender.acquire_or_forward(path)
                assert received.get(timeout=3) == path
            finally:
                sender.close()
    finally:
        owner.close()
    reopened = DesktopInstance(tmp_path)
    try:
        assert reopened.acquire_or_forward(None)
    finally:
        reopened.close()
