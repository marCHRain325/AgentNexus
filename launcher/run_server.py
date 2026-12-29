"""Standalone desktop launcher for 灵枢 · AgentNexus.

Checks if an instance is already running on port 18420; if not, starts the
FastAPI backend silently and opens a clean native-like Edge/Chrome --app window.
"""
from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"
PORT = int(os.environ.get("AGENT_NEXUS_PORT", "18420"))
URL = f"http://127.0.0.1:{PORT}"


def is_server_alive() -> bool:
    try:
        with urllib.request.urlopen(f"{URL}/api/health", timeout=1.2) as resp:
            return resp.status == 200
    except Exception:
        return False


def is_port_in_use(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex(("127.0.0.1", port)) == 0


def start_backend_detached() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    py_exe = PROJECT_ROOT / ".venv" / "Scripts" / "pythonw.exe"
    if not py_exe.exists():
        py_exe = PROJECT_ROOT / ".venv" / "Scripts" / "python.exe"
    if not py_exe.exists():
        py_exe = Path(sys.executable)

    log_file = DATA_DIR / "server.log"
    env = os.environ.copy()
    env["PYTHONPATH"] = str(PROJECT_ROOT)
    env["AGENT_NEXUS_PORT"] = str(PORT)

    creation_flags = 0
    if sys.platform == "win32":
        creation_flags = subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS

    with open(log_file, "ab") as lf:
        subprocess.Popen(
            [
                str(py_exe),
                "-m",
                "uvicorn",
                "backend.app:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(PORT),
                "--log-level",
                "warning",
            ],
            cwd=str(PROJECT_ROOT),
            env=env,
            stdout=lf,
            stderr=lf,
            creationflags=creation_flags,
            close_fds=True,
        )


def open_app_window(url: str) -> None:
    candidates = [
        Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
        Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
        Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        Path.home() / r"AppData\Local\Google\Chrome\Application\chrome.exe",
    ]
    browser = next((p for p in candidates if p.exists()), None)
    if not browser:
        found = shutil.which("msedge") or shutil.which("chrome")
        browser = Path(found) if found else None

    if browser:
        profile_dir = DATA_DIR / "app_window_profile"
        profile_dir.mkdir(parents=True, exist_ok=True)
        subprocess.Popen(
            [
                str(browser),
                f"--app={url}",
                f"--user-data-dir={profile_dir}",
                "--window-size=1420,900",
                "--disable-features=msEdgeSidebarV2",
            ],
            close_fds=True,
        )
    else:
        webbrowser.open(url)


def main() -> None:
    no_window = "--server-only" in sys.argv
    if not is_server_alive():
        if not is_port_in_use(PORT):
            start_backend_detached()
        for _ in range(50):
            if is_server_alive():
                break
            time.sleep(0.2)

    if not no_window:
        open_app_window(URL)


if __name__ == "__main__":
    main()
