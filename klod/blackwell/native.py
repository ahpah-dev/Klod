"""Python ctypes bridge to Klod's native Blackwell CUDA DLL + live GPU telemetry."""
from __future__ import annotations

import ctypes
import os
from pathlib import Path
import re
import subprocess
import threading

from .cuda.build_cuda import HERE as CUDA_DIR, OUT as DLL_PATH, build as build_cuda_dll, find_nvcc

NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class KlodDeviceInfo(ctypes.Structure):
    _fields_ = [
        ("device_id", ctypes.c_int32),
        ("major", ctypes.c_int32),
        ("minor", ctypes.c_int32),
        ("sm_count", ctypes.c_int32),
        ("l2_cache_bytes", ctypes.c_int32),
        ("memory_bus_width_bits", ctypes.c_int32),
        ("warp_size", ctypes.c_int32),
        ("max_threads_per_block", ctypes.c_int32),
        ("is_blackwell", ctypes.c_int32),
        ("supports_fp8", ctypes.c_int32),
        ("supports_nvfp4", ctypes.c_int32),
        ("reserved", ctypes.c_int32),
        ("total_vram_bytes", ctypes.c_uint64),
        ("free_vram_bytes", ctypes.c_uint64),
        ("name", ctypes.c_char * 128),
    ]


class BlackwellNative:
    """Thread-safe wrapper around klod_blackwell.dll with lazy build & graceful fallback."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._lib = None
        self._load_error = ""
        self._tried = False

    def _ensure_dll_paths(self) -> None:
        if os.name == "nt" and hasattr(os, "add_dll_directory"):
            nvcc = find_nvcc()
            if nvcc and nvcc.parent.is_dir():
                try:
                    os.add_dll_directory(str(nvcc.parent))
                except OSError:
                    pass
            try:
                os.add_dll_directory(str(CUDA_DIR))
            except OSError:
                pass

    def load(self, auto_build: bool = True):
        with self._lock:
            if self._lib is not None:
                return self._lib
            if self._tried and not auto_build:
                return None
            self._tried = True
            self._ensure_dll_paths()
            target = DLL_PATH
            if not target.is_file() and auto_build:
                try:
                    target = build_cuda_dll(force=False)
                except Exception as exc:
                    self._load_error = str(exc)
                    return None
            if not target.is_file():
                return None
            try:
                lib = ctypes.CDLL(str(target))
                lib.klod_probe_device.argtypes = [ctypes.c_int, ctypes.POINTER(KlodDeviceInfo)]
                lib.klod_probe_device.restype = ctypes.c_int
                lib.klod_alloc_device.argtypes = [ctypes.c_size_t, ctypes.POINTER(ctypes.c_void_p)]
                lib.klod_alloc_device.restype = ctypes.c_int
                lib.klod_free_device.argtypes = [ctypes.c_void_p]
                lib.klod_free_device.restype = ctypes.c_int
                lib.klod_memcpy_h2d.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t]
                lib.klod_memcpy_h2d.restype = ctypes.c_int
                lib.klod_memcpy_d2h.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t]
                lib.klod_memcpy_d2h.restype = ctypes.c_int
                lib.klod_sync.argtypes = []
                lib.klod_sync.restype = ctypes.c_int
                lib.klod_rmsnorm_residual_f16.argtypes = [
                    ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
                    ctypes.c_int, ctypes.c_int, ctypes.c_float, ctypes.c_void_p,
                ]
                lib.klod_rmsnorm_residual_f16.restype = ctypes.c_int
                lib.klod_swiglu_f16.argtypes = [
                    ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p,
                ]
                lib.klod_swiglu_f16.restype = ctypes.c_int
                lib.klod_rope_inplace_f16.argtypes = [
                    ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int,
                    ctypes.c_int, ctypes.c_int, ctypes.c_float, ctypes.c_void_p,
                ]
                lib.klod_rope_inplace_f16.restype = ctypes.c_int
                lib.klod_gemv_q4_0_f16.argtypes = [
                    ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_void_p,
                ]
                lib.klod_gemv_q4_0_f16.restype = ctypes.c_int
                lib.klod_gemv_q8_0_f16.argtypes = [
                    ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_void_p,
                ]
                lib.klod_gemv_q8_0_f16.restype = ctypes.c_int
                lib.klod_gemv_nvfp4_f16.argtypes = [
                    ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_float,
                    ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_void_p,
                ]
                lib.klod_gemv_nvfp4_f16.restype = ctypes.c_int
                lib.klod_argmax_f16.argtypes = [
                    ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p,
                ]
                lib.klod_argmax_f16.restype = ctypes.c_int
                lib.klod_bandwidth_bench.argtypes = [
                    ctypes.c_size_t, ctypes.c_int, ctypes.POINTER(ctypes.c_float),
                ]
                lib.klod_bandwidth_bench.restype = ctypes.c_int
                self._lib = lib
                self._load_error = ""
                return lib
            except Exception as exc:
                self._load_error = str(exc)
                return None

    @property
    def error(self) -> str:
        return self._load_error

    def probe(self, device_id: int = 0) -> dict | None:
        lib = self.load(auto_build=True)
        if not lib:
            return None
        info = KlodDeviceInfo()
        rc = lib.klod_probe_device(device_id, ctypes.byref(info))
        if rc != 0:
            return None
        return {
            "device_id": int(info.device_id),
            "name": info.name.decode("utf-8", "replace"),
            "compute_capability": f"{info.major}.{info.minor}",
            "sm_arch": f"sm_{info.major}{info.minor}",
            "sm_count": int(info.sm_count),
            "l2_cache_mb": round(info.l2_cache_bytes / (1024 * 1024), 2),
            "memory_bus_width_bits": int(info.memory_bus_width_bits),
            "is_blackwell": bool(info.is_blackwell),
            "supports_fp8": bool(info.supports_fp8),
            "supports_nvfp4": bool(info.supports_nvfp4),
            "total_vram_bytes": int(info.total_vram_bytes),
            "free_vram_bytes": int(info.free_vram_bytes),
            "dll_loaded": True,
        }

    def measure_bandwidth_gbps(self, size_mb: int = 128, iters: int = 40) -> float | None:
        lib = self.load(auto_build=True)
        if not lib:
            return None
        out = ctypes.c_float(0.0)
        rc = lib.klod_bandwidth_bench(size_mb * 1024 * 1024, iters, ctypes.byref(out))
        if rc != 0:
            return None
        return round(float(out.value), 2)


_NATIVE = BlackwellNative()


def get_native() -> BlackwellNative:
    return _NATIVE


def probe_gpu_telemetry() -> dict:
    """Fast GPU telemetry combining nvidia-smi + native CUDA sm_120 probe."""
    smi_data = {
        "available": False,
        "name": None,
        "total_vram_bytes": 0,
        "free_vram_bytes": 0,
        "used_vram_bytes": 0,
        "utilization_gpu": 0,
        "temperature_c": None,
        "power_w": None,
        "power_cap_w": None,
        "cuda_driver_version": None,
        "compute_capability": None,
        "is_blackwell": False,
        "native_dll_loaded": False,
        "l2_cache_mb": None,
        "sm_count": None,
        "supports_fp8": False,
        "supports_nvfp4": False,
    }
    try:
        res = subprocess.run(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,memory.free,memory.used,utilization.gpu,temperature.gpu,power.draw,power.limit,compute_cap",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=5,
            creationflags=NO_WINDOW,
        )
        if res.returncode == 0 and res.stdout.strip():
            parts = [p.strip() for p in res.stdout.strip().splitlines()[0].split(",")]
            if len(parts) >= 9:
                mib = 1024 * 1024
                cap = parts[8]
                maj = int(cap.split(".")[0]) if "." in cap else 0
                smi_data.update({
                    "available": True,
                    "name": parts[0],
                    "total_vram_bytes": int(float(parts[1])) * mib,
                    "free_vram_bytes": int(float(parts[2])) * mib,
                    "used_vram_bytes": int(float(parts[3])) * mib,
                    "utilization_gpu": int(float(parts[4])) if parts[4] not in ("", "[N/A]") else 0,
                    "temperature_c": int(float(parts[5])) if parts[5] not in ("", "[N/A]") else None,
                    "power_w": round(float(parts[6]), 1) if parts[6] not in ("", "[N/A]") else None,
                    "power_cap_w": round(float(parts[7]), 1) if parts[7] not in ("", "[N/A]") else None,
                    "compute_capability": cap,
                    "is_blackwell": maj in (10, 12),
                })
        full = subprocess.run(
            ["nvidia-smi"],
            capture_output=True,
            text=True,
            timeout=5,
            creationflags=NO_WINDOW,
        ).stdout
        if m := re.search(r"CUDA (?:UMD )?Version:\s*(\d+\.\d+)", full):
            smi_data["cuda_driver_version"] = m.group(1)
    except Exception:
        pass

    try:
        native_info = _NATIVE.probe(0)
    except Exception:
        native_info = None

    if native_info:
        smi_data.update({
            "available": True,
            "name": native_info["name"] or smi_data["name"],
            "total_vram_bytes": native_info["total_vram_bytes"] or smi_data["total_vram_bytes"],
            "free_vram_bytes": native_info["free_vram_bytes"] or smi_data["free_vram_bytes"],
            "compute_capability": native_info["compute_capability"],
            "sm_arch": native_info["sm_arch"],
            "sm_count": native_info["sm_count"],
            "l2_cache_mb": native_info["l2_cache_mb"],
            "memory_bus_width_bits": native_info["memory_bus_width_bits"],
            "is_blackwell": native_info["is_blackwell"],
            "supports_fp8": native_info["supports_fp8"],
            "supports_nvfp4": native_info["supports_nvfp4"],
            "native_dll_loaded": True,
        })
    elif _NATIVE.error:
        smi_data["native_dll_error"] = _NATIVE.error

    return smi_data
