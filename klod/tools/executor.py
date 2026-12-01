"""Sandboxed local Code Execution & authorized Workspace File tools for Klod."""
from __future__ import annotations

import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import uuid

SANDBOX_ROOT = Path.home() / ".klod" / "sandbox"
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def run_code_snippet(language: str, code: str, timeout_s: int = 25) -> dict:
    """Execute Python, JavaScript (Node), or shell code inside ~/.klod/sandbox."""
    SANDBOX_ROOT.mkdir(parents=True, exist_ok=True)
    run_dir = SANDBOX_ROOT / f"run_{uuid.uuid4().hex[:8]}"
    run_dir.mkdir(parents=True, exist_ok=True)

    lang = (language or "python").strip().lower()
    if lang in ("py", "python", "python3"):
        script = run_dir / "script.py"
        script.write_text(code, encoding="utf-8")
        cmd = [sys.executable, str(script)]
    elif lang in ("js", "javascript", "node"):
        node = shutil.which("node")
        if not node:
            return {"ok": False, "stdout": "", "stderr": "Node.js is not installed.", "exit_code": -1, "files": []}
        script = run_dir / "script.mjs"
        script.write_text(code, encoding="utf-8")
        cmd = [node, str(script)]
    elif lang in ("ps1", "powershell", "bash", "sh"):
        if os.name == "nt":
            script = run_dir / "script.ps1"
            script.write_text(code, encoding="utf-8")
            cmd = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(script)]
        else:
            script = run_dir / "script.sh"
            script.write_text(code, encoding="utf-8")
            cmd = ["bash", str(script)]
    else:
        return {"ok": False, "stdout": "", "stderr": f"Unsupported runtime: {language}", "exit_code": -1, "files": []}

    before = set(p.name for p in run_dir.iterdir())
    try:
        res = subprocess.run(
            cmd,
            cwd=str(run_dir),
            capture_output=True,
            text=True,
            timeout=max(2, min(int(timeout_s), 60)),
            creationflags=NO_WINDOW,
        )
        created = sorted(p.name for p in run_dir.iterdir() if p.name not in before)
        return {
            "ok": res.returncode == 0,
            "exit_code": res.returncode,
            "stdout": (res.stdout or "")[:12000],
            "stderr": (res.stderr or "")[:6000],
            "sandbox_dir": str(run_dir),
            "files": created,
        }
    except subprocess.TimeoutExpired:
        return {
            "ok": False,
            "exit_code": -1,
            "stdout": "",
            "stderr": f"Execution timed out after {timeout_s}s.",
            "sandbox_dir": str(run_dir),
            "files": [],
        }


def workspace_action(workspace_dir: str, action: str, rel_path: str = ".", content: str = "") -> dict:
    """Scoped workspace file operations (only runs when user configures workspace_dir)."""
    if not workspace_dir:
        return {"error": "No workspace directory configured in Plugins -> Local Workspace Files."}
    root = Path(workspace_dir).resolve()
    if not root.is_dir():
        return {"error": f"Workspace directory does not exist: {workspace_dir}"}

    target = (root / rel_path).resolve()
    if not target.is_relative_to(root):
        return {"error": "Access outside configured workspace directory is denied."}

    if action == "list":
        items = []
        base = target if target.is_dir() else root
        for p in sorted(base.iterdir()):
            if p.name in (".git", "node_modules", ".venv", "__pycache__"):
                continue
            items.append({"name": p.name, "type": "dir" if p.is_dir() else "file", "size": p.stat().st_size if p.is_file() else 0})
            if len(items) >= 150:
                break
        return {"root": str(root), "path": str(base.relative_to(root)), "items": items}

    if action == "read":
        if not target.is_file():
            return {"error": f"File not found: {rel_path}"}
        txt = target.read_text(encoding="utf-8", errors="replace")
        return {"path": rel_path, "content": txt[:40000], "truncated": len(txt) > 40000}

    if action == "write":
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return {"ok": True, "path": rel_path, "bytes": len(content.encode("utf-8"))}

    return {"error": f"Unknown workspace action: {action}"}
