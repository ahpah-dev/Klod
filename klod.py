"""Klod CLI & Desktop Application Entrypoint."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import socket
import subprocess
import sys
import threading
import time

import uvicorn

ROOT = Path(__file__).resolve().parent


def _pick_port(preferred: int = 8765) -> int:
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", preferred))
            return preferred
        except OSError:
            s.bind(("127.0.0.1", 0))
            return s.getsockname()[1]


def ensure_frontend_built() -> None:
    dist_index = ROOT / "dist" / "index.html"
    if not dist_index.is_file():
        print("Building Klod frontend (vite build)...")
        subprocess.run(["npm", "run", "build"], cwd=str(ROOT), check=True, shell=(sys.platform == "win32"))


def cmd_serve(args: argparse.Namespace) -> None:
    ensure_frontend_built()
    port = args.port or _pick_port(8765)
    url = f"http://127.0.0.1:{port}/"
    if not args.headless:
        def _open():
            time.sleep(1.1)
            from klod.desktop import open_desktop_window
            open_desktop_window(url)
        threading.Thread(target=_open, daemon=True).start()
    print(f"Klod running at {url}")
    uvicorn.run("klod.server:app", host="127.0.0.1", port=port, log_level="warning")


def cmd_bench(_args: argparse.Namespace) -> None:
    from klod.blackwell.bench import run_blackwell_benchmarks
    print(json.dumps(run_blackwell_benchmarks(), indent=2))


def cmd_doctor(_args: argparse.Namespace) -> None:
    from klod.blackwell.engine_manager import discover_llama_server, scan_local_models
    from klod.blackwell.native import probe_gpu_telemetry
    exe = discover_llama_server()
    report = {
        "gpu": probe_gpu_telemetry(),
        "llama_server": str(exe) if exe else None,
        "models_found": len(scan_local_models()),
    }
    print(json.dumps(report, indent=2))


def cmd_build_cuda(_args: argparse.Namespace) -> None:
    from klod.blackwell.cuda.build_cuda import build
    out = build(force=True)
    print(f"Built {out}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Klod — Local Claude-style AI workspace with Blackwell Acceleration & Auto-MTP.")
    sub = parser.add_subparsers(dest="cmd")

    p_serve = sub.add_parser("serve", help="Start Klod server (default)")
    p_serve.add_argument("--port", type=int, default=0)
    p_serve.add_argument("--headless", action="store_true", help="Do not launch desktop window")

    sub.add_parser("bench", help="Run native Blackwell CUDA benchmarks")
    sub.add_parser("doctor", help="Inspect GPU, CUDA DLL, llama-server, and local models")
    sub.add_parser("build-cuda", help="Compile klod_blackwell.dll for sm_120")

    args = parser.parse_args()
    if args.cmd == "bench":
        cmd_bench(args)
    elif args.cmd == "doctor":
        cmd_doctor(args)
    elif args.cmd == "build-cuda":
        cmd_build_cuda(args)
    else:
        if not hasattr(args, "port"):
            args.port = 0
            args.headless = False
        cmd_serve(args)


if __name__ == "__main__":
    main()
