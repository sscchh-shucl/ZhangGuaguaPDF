"""同一 Windows 登录会话和工作区复用一个窗口，文件路径只走本地命名管道。"""

import ctypes
import json
import logging
import os
import secrets
import time
from multiprocessing.connection import Client, Listener
from pathlib import Path

logger = logging.getLogger(__name__)


class DesktopInstance:
    def __init__(self, workspace: Path):
        import msvcrt

        session = ctypes.c_ulong()
        ctypes.windll.kernel32.ProcessIdToSessionId(os.getpid(), ctypes.byref(session))
        self.info = workspace / f".desktop-{session.value}.json"
        self.lock = self.info.with_suffix(".lock").open("a+b")
        self.listener = None
        self._locking = msvcrt.locking

    def acquire_or_forward(self, filename: str | None) -> bool:
        """锁随进程退出自动释放。首次启动未完成时等待管道就绪。"""
        import msvcrt

        path = os.path.abspath(filename) if filename else ""
        deadline = time.monotonic() + 20
        while True:
            self.lock.seek(0)
            try:
                self._locking(self.lock.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                try:
                    info = json.loads(self.info.read_text(encoding="utf8"))
                    ctypes.windll.user32.AllowSetForegroundWindow(info["pid"])
                    with Client(info["address"], family="AF_PIPE",
                                authkey=bytes.fromhex(info["secret"])) as client:
                        client.send_bytes(path.encode("utf8"))
                        if client.poll(20) and client.recv_bytes() == b"ok":
                            return False
                except (OSError, EOFError, ValueError, KeyError):
                    pass
                if time.monotonic() >= deadline:
                    raise TimeoutError("现有窗口没有响应，请稍后重试")
                time.sleep(.1)
                continue
            address = r"\\.\pipe\ZhangGuaguaPDF-" + secrets.token_hex(16)
            secret = secrets.token_bytes(32)
            self.listener = Listener(address, family="AF_PIPE", authkey=secret)
            self.info.write_text(json.dumps({"pid": os.getpid(), "address": address,
                                             "secret": secret.hex()}), encoding="utf8")
            return True

    def serve(self, callback):
        while self.listener is not None:
            try:
                with self.listener.accept() as client:
                    path = client.recv_bytes(131072).decode("utf8")
                    client.send_bytes(b"ok")
                callback(path)
            except Exception:
                if self.listener is not None:
                    logger.exception("无法处理新窗口请求")

    def close(self):
        if self.listener:
            listener, self.listener = self.listener, None
            self.info.unlink(missing_ok=True)
            listener.close()
        self.lock.close()
