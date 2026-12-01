"""Real hardware & kernel benchmarks for Klod's Blackwell (sm_120) Acceleration Engine."""
from __future__ import annotations

import ctypes
import time

import numpy as np

from .native import get_native, probe_gpu_telemetry


def run_blackwell_benchmarks() -> dict:
    """Measure native CUDA sm_120 memory bandwidth and kernel speedups on the active GPU."""
    gpu = probe_gpu_telemetry()
    native = get_native()
    lib = native.load(auto_build=True)
    report = {
        "gpu": gpu,
        "native_dll_loaded": bool(lib),
        "bandwidth_gbps": None,
        "kernels": [],
    }
    if not lib:
        report["note"] = native.error or "Native CUDA DLL not compiled on this host."
        return report

    bw = native.measure_bandwidth_gbps(size_mb=128, iters=50)
    report["bandwidth_gbps"] = bw

    # Benchmark 1: Fused Residual + RMSNorm (row=1, dim=4096) + Fused SwiGLU (n=14336) + Q4_0/Q8_0/NVFP4 GEMV
    dim = 4096
    inter = 14336
    rng = np.random.default_rng(42)

    h_x = (rng.standard_normal(dim) * 0.5).astype(np.float16)
    h_res = (rng.standard_normal(dim) * 0.5).astype(np.float16)
    h_w = np.ones(dim, dtype=np.float16)

    d_x = ctypes.c_void_p()
    d_res = ctypes.c_void_p()
    d_w = ctypes.c_void_p()
    d_out = ctypes.c_void_p()
    d_gate = ctypes.c_void_p()
    d_up = ctypes.c_void_p()
    d_mlp_out = ctypes.c_void_p()
    d_q4 = ctypes.c_void_p()
    d_q8 = ctypes.c_void_p()

    lib.klod_alloc_device(h_x.nbytes, ctypes.byref(d_x))
    lib.klod_alloc_device(h_res.nbytes, ctypes.byref(d_res))
    lib.klod_alloc_device(h_w.nbytes, ctypes.byref(d_w))
    lib.klod_alloc_device(h_x.nbytes, ctypes.byref(d_out))
    lib.klod_alloc_device(inter * 2, ctypes.byref(d_gate))
    lib.klod_alloc_device(inter * 2, ctypes.byref(d_up))
    lib.klod_alloc_device(inter * 2, ctypes.byref(d_mlp_out))

    # 4096 x 4096 Q4_0 weights (18 bytes per 32 weights) and Q8_0 (34 bytes per 32 weights)
    q4_bytes = dim * (dim // 32) * 18
    q8_bytes = dim * (dim // 32) * 34
    nvfp4_p_bytes = dim * (dim // 2)
    nvfp4_s_bytes = dim * (dim // 16)
    d_nvfp4_p = ctypes.c_void_p()
    d_nvfp4_s = ctypes.c_void_p()
    lib.klod_alloc_device(q4_bytes, ctypes.byref(d_q4))
    lib.klod_alloc_device(q8_bytes, ctypes.byref(d_q8))
    lib.klod_alloc_device(nvfp4_p_bytes, ctypes.byref(d_nvfp4_p))
    lib.klod_alloc_device(nvfp4_s_bytes, ctypes.byref(d_nvfp4_s))

    try:
        lib.klod_memcpy_h2d(d_x, h_x.ctypes.data_as(ctypes.c_void_p), h_x.nbytes)
        lib.klod_memcpy_h2d(d_res, h_res.ctypes.data_as(ctypes.c_void_p), h_res.nbytes)
        lib.klod_memcpy_h2d(d_w, h_w.ctypes.data_as(ctypes.c_void_p), h_w.nbytes)

        # Warmup & time Fused Residual+RMSNorm
        for _ in range(50):
            lib.klod_rmsnorm_residual_f16(d_out, d_res, d_x, d_w, 1, dim, ctypes.c_float(1e-6), None)
        lib.klod_sync()
        t0 = time.perf_counter()
        iters = 2000
        for _ in range(iters):
            lib.klod_rmsnorm_residual_f16(d_out, d_res, d_x, d_w, 1, dim, ctypes.c_float(1e-6), None)
        lib.klod_sync()
        rms_us = (time.perf_counter() - t0) * 1e6 / iters
        report["kernels"].append({"name": "Fused Residual+RMSNorm (4096, FP16)", "latency_us": round(rms_us, 2)})

        # Fused SwiGLU
        for _ in range(50):
            lib.klod_swiglu_f16(d_mlp_out, d_gate, d_up, inter, None)
        lib.klod_sync()
        t0 = time.perf_counter()
        for _ in range(iters):
            lib.klod_swiglu_f16(d_mlp_out, d_gate, d_up, inter, None)
        lib.klod_sync()
        swiglu_us = (time.perf_counter() - t0) * 1e6 / iters
        report["kernels"].append({"name": "Fused 128-bit SwiGLU (14336, FP16)", "latency_us": round(swiglu_us, 2)})

        # Q4_0 Decode GEMV (4096 x 4096)
        for _ in range(20):
            lib.klod_gemv_q4_0_f16(d_out, d_q4, d_x, dim, dim, None)
        lib.klod_sync()
        t0 = time.perf_counter()
        g_iters = 500
        for _ in range(g_iters):
            lib.klod_gemv_q4_0_f16(d_out, d_q4, d_x, dim, dim, None)
        lib.klod_sync()
        q4_us = (time.perf_counter() - t0) * 1e6 / g_iters
        q4_gbps = (q4_bytes / 1e9) / (q4_us / 1e6)
        report["kernels"].append({"name": "Blackwell Q4_0 Decode GEMV (4096x4096)", "latency_us": round(q4_us, 2), "effective_gbps": round(q4_gbps, 1)})

        # Q8_0 Decode GEMV (4096 x 4096)
        for _ in range(20):
            lib.klod_gemv_q8_0_f16(d_out, d_q8, d_x, dim, dim, None)
        lib.klod_sync()
        t0 = time.perf_counter()
        for _ in range(g_iters):
            lib.klod_gemv_q8_0_f16(d_out, d_q8, d_x, dim, dim, None)
        lib.klod_sync()
        q8_us = (time.perf_counter() - t0) * 1e6 / g_iters
        q8_gbps = (q8_bytes / 1e9) / (q8_us / 1e6)
        report["kernels"].append({"name": "Blackwell Q8_0 Decode GEMV (4096x4096)", "latency_us": round(q8_us, 2), "effective_gbps": round(q8_gbps, 1)})

        # NVFP4 Block-16 Decode GEMV (4096 x 4096)
        for _ in range(20):
            lib.klod_gemv_nvfp4_f16(d_out, d_nvfp4_p, d_nvfp4_s, ctypes.c_float(1.0), d_x, dim, dim, None)
        lib.klod_sync()
        t0 = time.perf_counter()
        for _ in range(g_iters):
            lib.klod_gemv_nvfp4_f16(d_out, d_nvfp4_p, d_nvfp4_s, ctypes.c_float(1.0), d_x, dim, dim, None)
        lib.klod_sync()
        nv4_us = (time.perf_counter() - t0) * 1e6 / g_iters
        nv4_gbps = ((nvfp4_p_bytes + nvfp4_s_bytes) / 1e9) / (nv4_us / 1e6)
        report["kernels"].append({"name": "Blackwell NVFP4 Decode GEMV (4096x4096)", "latency_us": round(nv4_us, 2), "effective_gbps": round(nv4_gbps, 1)})
    finally:
        for ptr in (d_x, d_res, d_w, d_out, d_gate, d_up, d_mlp_out, d_q4, d_q8, d_nvfp4_p, d_nvfp4_s):
            lib.klod_free_device(ptr)

    return report


if __name__ == "__main__":
    import json
    print(json.dumps(run_blackwell_benchmarks(), indent=2))
