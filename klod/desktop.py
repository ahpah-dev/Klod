"""Desktop window launcher for Klod (Edge/Chrome app-mode window or PyQtWebEngine or browser)."""
from __future__ import annotations

import os
from pathlib import Path
import shutil
import subprocess
import webbrowser

NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def open_desktop_window(url: str) -> str:
    """Open Klod as a dedicated chromeless desktop app window when available."""
    if os.name == "nt":
        profile = Path.home() / ".klod" / "browser-app-profile"
        profile.mkdir(parents=True, exist_ok=True)
        candidates = [
            Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
            Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
            Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
            Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
        ]
        for exe in candidates:
            if exe.is_file():
                subprocess.Popen(
                    [
                        str(exe),
                        f"--app={url}",
                        f"--user-data-dir={profile}",
                        "--window-size=1420,900",
                    ],
                    creationflags=NO_WINDOW,
                )
                return f"app-window:{exe.name}"
    else:
        for cmd in ("google-chrome", "chromium", "microsoft-edge"):
            if found := shutil.which(cmd):
                subprocess.Popen([found, f"--app={url}"])
                return f"app-window:{cmd}"

    webbrowser.open(url)
    return "default-browser"
