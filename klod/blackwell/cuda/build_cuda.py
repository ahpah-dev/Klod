"""Build script for Klod's native Blackwell (sm_120) CUDA C++ acceleration DLL."""
from __future__ import annotations

import os
from pathlib import Path
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
SRC = HERE / "klod_blackwell.cu"
OUT_NAME = "klod_blackwell.dll" if os.name == "nt" else "libklod_blackwell.so"
OUT = HERE / OUT_NAME


def find_nvcc() -> Path | None:
    if env := os.environ.get("CUDA_PATH"):
        cand = Path(env) / "bin" / ("nvcc.exe" if os.name == "nt" else "nvcc")
        if cand.is_file():
            return cand
    if found := shutil.which("nvcc"):
        return Path(found)
    if os.name == "nt":
        roots = [
            Path(r"C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA"),
            Path.home() / "Downloads" / "cloud-ai" / "engine-loop" / "cuda-toolkit",
        ]
        for root in roots:
            if not root.exists():
                continue
            direct = root / "bin" / "nvcc.exe"
            if direct.is_file():
                return direct
            for sub in sorted(root.glob("v*"), reverse=True):
                cand = sub / "bin" / "nvcc.exe"
                if cand.is_file():
                    return cand
    else:
        for cand in (Path("/usr/local/cuda/bin/nvcc"), Path("/usr/bin/nvcc")):
            if cand.is_file():
                return cand
    return None


def find_vcvars64() -> Path | None:
    if os.name != "nt":
        return None
    vswhere = Path(r"C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe")
    if vswhere.is_file():
        res = subprocess.run(
            [
                str(vswhere),
                "-latest",
                "-products",
                "*",
                "-requires",
                "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
                "-property",
                "installationPath",
            ],
            capture_output=True,
            text=True,
        )
        vs_path = res.stdout.strip().splitlines()[0] if res.stdout.strip() else ""
        if vs_path:
            vc = Path(vs_path) / "VC" / "Auxiliary" / "Build" / "vcvars64.bat"
            if vc.is_file():
                return vc
    for year in ("2022", "2025", "2019"):
        for ed in ("BuildTools", "Community", "Professional", "Enterprise"):
            vc = Path(rf"C:\Program Files (x86)\Microsoft Visual Studio\{year}\{ed}\VC\Auxiliary\Build\vcvars64.bat")
            if vc.is_file():
                return vc
            vc64 = Path(rf"C:\Program Files\Microsoft Visual Studio\{year}\{ed}\VC\Auxiliary\Build\vcvars64.bat")
            if vc64.is_file():
                return vc64
    return None


def detect_sm_arch() -> tuple[int, int]:
    """Return GPU (major, minor) from nvidia-smi, defaulting to Blackwell (12, 0)."""
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=compute_cap", "--format=csv,noheader"],
            capture_output=True,
            text=True,
            timeout=5,
        ).stdout.strip()
        if out:
            first = out.splitlines()[0].strip()
            maj, min_ = first.split(".")
            return int(maj), int(min_)
    except Exception:
        pass
    return 12, 0


def build(force: bool = False) -> Path:
    if OUT.is_file() and not force and OUT.stat().st_mtime >= SRC.stat().st_mtime:
        return OUT

    nvcc = find_nvcc()
    if not nvcc:
        raise RuntimeError("CUDA compiler (nvcc) not found on this machine.")

    maj, min_ = detect_sm_arch()
    sm = maj * 10 + min_
    gencodes = [f"-gencode=arch=compute_{sm},code=sm_{sm}"]
    if sm != 120:
        gencodes.append("-gencode=arch=compute_120,code=compute_120")
    else:
        gencodes.append("-gencode=arch=compute_120,code=compute_120")

    build_dir = HERE / "build"
    build_dir.mkdir(parents=True, exist_ok=True)
    tmp_out = build_dir / OUT_NAME

    if os.name == "nt":
        vcvars = find_vcvars64()
        if not vcvars and not shutil.which("cl"):
            raise RuntimeError("MSVC cl.exe / vcvars64.bat not found. Install Visual Studio C++ Build Tools.")
        nvcc_cmd = (
            f'"{nvcc}" -O3 --use_fast_math -std=c++17 '
            + " ".join(gencodes)
            + f' -shared -Xcompiler "/O2 /EHsc /MD" "{SRC}" -o "{tmp_out}"'
        )
        if vcvars:
            bat = build_dir / "compile_klod_cuda.bat"
            bat.write_text(
                f'@echo off\r\ncall "{vcvars}" >nul 2>&1\r\n{nvcc_cmd}\r\n',
                encoding="utf-8",
            )
            res = subprocess.run(["cmd.exe", "/c", str(bat)], capture_output=True, text=True)
        else:
            res = subprocess.run(nvcc_cmd, shell=True, capture_output=True, text=True)
    else:
        cmd = [
            str(nvcc),
            "-O3",
            "--use_fast_math",
            "-std=c++17",
            *gencodes,
            "-Xcompiler",
            "-fPIC",
            "--shared",
            str(SRC),
            "-o",
            str(tmp_out),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True)

    if res.returncode != 0 or not tmp_out.is_file():
        raise RuntimeError(
            f"nvcc compilation failed (exit {res.returncode}):\n{res.stdout}\n{res.stderr}"
        )

    for stale in build_dir.glob("old_*.dll"):
        try:
            stale.unlink(missing_ok=True)
        except OSError:
            pass
    if OUT.is_file():
        stale_target = build_dir / f"old_{os.getpid()}.dll"
        try:
            OUT.replace(stale_target)
        except OSError:
            pass
    shutil.copy2(tmp_out, OUT)
    # Also ensure CUDA runtime DLLs in toolkit bin are reachable if needed
    return OUT


if __name__ == "__main__":
    try:
        out_path = build(force="--force" in sys.argv)
        print(f"Built native Blackwell CUDA engine: {out_path}")
    except Exception as exc:
        print(f"Build skipped/failed: {exc}", file=sys.stderr)
        sys.exit(1)
