"""Numerical verification and RTX 5070 hardware checks for Klod's native sm_120 CUDA DLL."""
from __future__ import annotations

import ctypes
import struct
import unittest

import numpy as np

from klod.blackwell.bench import run_blackwell_benchmarks
from klod.blackwell.native import get_native


def _encode_e4m3(val: float) -> int:
    """Encode a positive float into simplified FP8 E4M3 (exp bias 7)."""
    if val <= 0:
        return 0
    best_b, best_err = 0, float("inf")
    for b in range(1, 127):
        exp = (b >> 3) & 0xF
        mant = b & 0x7
        if exp == 0xF and mant == 0x7:
            continue
        v = (mant / 8.0) * (2.0 ** -6) if exp == 0 else (1.0 + mant / 8.0) * (2.0 ** (exp - 7))
        err = abs(v - val)
        if err < best_err:
            best_err = err
            best_b = b
    return best_b


def _decode_e4m3(b: int) -> float:
    exp = (b >> 3) & 0xF
    mant = b & 0x7
    if exp == 0:
        return (mant / 8.0) * (2.0 ** -6)
    return (1.0 + mant / 8.0) * (2.0 ** (exp - 7))


class TestBlackwellCudaKernels(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.native = get_native()
        cls.lib = cls.native.load(auto_build=True)
        if cls.lib is None:
            raise unittest.SkipTest(f"CUDA DLL unavailable: {cls.native.error}")

    def test_probe_blackwell_device(self) -> None:
        info = self.native.probe(0)
        self.assertIsNotNone(info)
        self.assertTrue(info["dll_loaded"])
        self.assertGreaterEqual(info["sm_count"], 1)
        self.assertGreater(info["total_vram_bytes"], 1_000_000_000)

    def _run_dev(self, arrays: list[np.ndarray], out_sizes: list[int], fn):
        d_in = []
        d_out = []
        try:
            for arr in arrays:
                p = ctypes.c_void_p()
                self.assertEqual(self.lib.klod_alloc_device(arr.nbytes, ctypes.byref(p)), 0)
                self.assertEqual(self.lib.klod_memcpy_h2d(p, arr.ctypes.data_as(ctypes.c_void_p), arr.nbytes), 0)
                d_in.append(p)
            for nbytes in out_sizes:
                p = ctypes.c_void_p()
                self.assertEqual(self.lib.klod_alloc_device(nbytes, ctypes.byref(p)), 0)
                d_out.append(p)
            fn(d_in, d_out)
            self.assertEqual(self.lib.klod_sync(), 0)
            outs = []
            for p, nbytes in zip(d_out, out_sizes):
                buf = np.empty(nbytes, dtype=np.uint8)
                self.assertEqual(self.lib.klod_memcpy_d2h(buf.ctypes.data_as(ctypes.c_void_p), p, nbytes), 0)
                outs.append(buf)
            return outs
        finally:
            for p in d_in + d_out:
                self.lib.klod_free_device(p)

    def test_rmsnorm_residual_f16(self) -> None:
        rng = np.random.default_rng(1)
        rows, dim = 3, 256
        x = (rng.standard_normal((rows, dim)) * 0.4).astype(np.float16)
        res = (rng.standard_normal((rows, dim)) * 0.4).astype(np.float16)
        w = (rng.uniform(0.5, 1.5, size=(dim,))).astype(np.float16)
        eps = 1e-6

        # Reference in FP32
        sum_ref = x.astype(np.float32) + res.astype(np.float32)
        rms = np.sqrt(np.mean(sum_ref ** 2, axis=-1, keepdims=True) + eps)
        norm_ref = (sum_ref / rms) * w.astype(np.float32)

        d_x = ctypes.c_void_p()
        d_res = ctypes.c_void_p()
        d_w = ctypes.c_void_p()
        d_out = ctypes.c_void_p()
        for ptr, sz in ((d_x, x.nbytes), (d_res, res.nbytes), (d_w, w.nbytes), (d_out, x.nbytes)):
            self.assertEqual(self.lib.klod_alloc_device(sz, ctypes.byref(ptr)), 0)
        try:
            self.lib.klod_memcpy_h2d(d_x, x.ctypes.data_as(ctypes.c_void_p), x.nbytes)
            self.lib.klod_memcpy_h2d(d_res, res.ctypes.data_as(ctypes.c_void_p), res.nbytes)
            self.lib.klod_memcpy_h2d(d_w, w.ctypes.data_as(ctypes.c_void_p), w.nbytes)
            rc = self.lib.klod_rmsnorm_residual_f16(d_out, d_res, d_x, d_w, rows, dim, ctypes.c_float(eps), None)
            self.assertEqual(rc, 0)
            self.assertEqual(self.lib.klod_sync(), 0)
            got_out = np.empty_like(x)
            got_res = np.empty_like(res)
            self.lib.klod_memcpy_d2h(got_out.ctypes.data_as(ctypes.c_void_p), d_out, got_out.nbytes)
            self.lib.klod_memcpy_d2h(got_res.ctypes.data_as(ctypes.c_void_p), d_res, got_res.nbytes)
        finally:
            for ptr in (d_x, d_res, d_w, d_out):
                self.lib.klod_free_device(ptr)

        np.testing.assert_allclose(got_res.astype(np.float32), sum_ref, rtol=1e-2, atol=5e-3)
        np.testing.assert_allclose(got_out.astype(np.float32), norm_ref, rtol=1e-2, atol=5e-3)

    def test_swiglu_f16(self) -> None:
        rng = np.random.default_rng(2)
        n = 1031  # intentional non-multiple-of-8 tail test!
        gate = (rng.standard_normal(n) * 1.2).astype(np.float16)
        up = (rng.standard_normal(n) * 0.8).astype(np.float16)
        g32 = gate.astype(np.float32)
        ref = (g32 / (1.0 + np.exp(-g32))) * up.astype(np.float32)

        [out_bytes] = self._run_dev(
            [gate, up],
            [gate.nbytes],
            lambda ins, outs: self.assertEqual(self.lib.klod_swiglu_f16(outs[0], ins[0], ins[1], n, None), 0),
        )
        got = out_bytes.view(np.float16).astype(np.float32)
        np.testing.assert_allclose(got, ref, rtol=1e-2, atol=5e-3)

    def test_gemv_q4_0_and_q8_0_f16(self) -> None:
        rng = np.random.default_rng(3)
        M_out, K_in = 16, 128
        x = (rng.standard_normal(K_in) * 0.3).astype(np.float16)

        # Pack exact GGML Q4_0 blocks (2-byte fp16 scale + 16-byte nibbles per 32 elems)
        q4_buf = bytearray()
        w_q4_ref = np.zeros((M_out, K_in), dtype=np.float32)
        for r in range(M_out):
            for b in range(K_in // 32):
                d = np.float16(rng.uniform(0.05, 0.25))
                q4_buf.extend(d.tobytes())
                los = rng.integers(0, 16, size=16)
                his = rng.integers(0, 16, size=16)
                packed = (los | (his << 4)).astype(np.uint8)
                q4_buf.extend(packed.tobytes())
                w_q4_ref[r, b * 32 : b * 32 + 16] = float(d) * (los.astype(np.float32) - 8.0)
                w_q4_ref[r, b * 32 + 16 : b * 32 + 32] = float(d) * (his.astype(np.float32) - 8.0)

        q4_arr = np.frombuffer(q4_buf, dtype=np.uint8)
        [out_q4] = self._run_dev(
            [q4_arr, x],
            [M_out * 2],
            lambda ins, outs: self.assertEqual(self.lib.klod_gemv_q4_0_f16(outs[0], ins[0], ins[1], M_out, K_in, None), 0),
        )
        got_q4 = out_q4.view(np.float16).astype(np.float32)
        ref_q4 = w_q4_ref @ x.astype(np.float32)
        np.testing.assert_allclose(got_q4, ref_q4, rtol=2e-2, atol=2e-2)

        # Pack exact GGML Q8_0 blocks (2-byte fp16 scale + 32 int8 per 32 elems)
        q8_buf = bytearray()
        w_q8_ref = np.zeros((M_out, K_in), dtype=np.float32)
        for r in range(M_out):
            for b in range(K_in // 32):
                d = np.float16(rng.uniform(0.01, 0.08))
                q8_buf.extend(d.tobytes())
                qs = rng.integers(-127, 128, size=32, dtype=np.int8)
                q8_buf.extend(qs.tobytes())
                w_q8_ref[r, b * 32 : (b + 1) * 32] = float(d) * qs.astype(np.float32)

        q8_arr = np.frombuffer(q8_buf, dtype=np.uint8)
        [out_q8] = self._run_dev(
            [q8_arr, x],
            [M_out * 2],
            lambda ins, outs: self.assertEqual(self.lib.klod_gemv_q8_0_f16(outs[0], ins[0], ins[1], M_out, K_in, None), 0),
        )
        got_q8 = out_q8.view(np.float16).astype(np.float32)
        ref_q8 = w_q8_ref @ x.astype(np.float32)
        np.testing.assert_allclose(got_q8, ref_q8, rtol=2e-2, atol=2e-2)

    def test_gemv_nvfp4_and_argmax_f16(self) -> None:
        rng = np.random.default_rng(4)
        M_out, K_in = 8, 64
        x = (rng.standard_normal(K_in) * 0.4).astype(np.float16)
        e2m1_lut = [0.0, 0.5, 1.0, 1.5, 2.0, 3.0, 4.0, 6.0]
        def dec_nib(n):
            v = e2m1_lut[n & 7]
            return -v if (n & 8) else v

        packed = np.zeros((M_out, K_in // 2), dtype=np.uint8)
        scales = np.zeros((M_out, K_in // 16), dtype=np.uint8)
        w_ref = np.zeros((M_out, K_in), dtype=np.float32)
        gscale = 0.25
        for r in range(M_out):
            for b in range(K_in // 16):
                sb = _encode_e4m3(0.5)
                scales[r, b] = sb
                s_val = _decode_e4m3(sb)
                for j in range(8):
                    n0 = int(rng.integers(0, 16))
                    n1 = int(rng.integers(0, 16))
                    packed[r, b * 8 + j] = n0 | (n1 << 4)
                    w_ref[r, b * 16 + 2 * j] = dec_nib(n0) * s_val * gscale
                    w_ref[r, b * 16 + 2 * j + 1] = dec_nib(n1) * s_val * gscale

        [out_fp4] = self._run_dev(
            [packed.ravel(), scales.ravel(), x],
            [M_out * 2],
            lambda ins, outs: self.assertEqual(
                self.lib.klod_gemv_nvfp4_f16(outs[0], ins[0], ins[1], ctypes.c_float(gscale), ins[2], M_out, K_in, None),
                0,
            ),
        )
        got_fp4 = out_fp4.view(np.float16).astype(np.float32)
        ref_fp4 = w_ref @ x.astype(np.float32)
        np.testing.assert_allclose(got_fp4, ref_fp4, rtol=2e-2, atol=2e-2)

        # Argmax test
        logits = rng.standard_normal(4096).astype(np.float16)
        logits[2719] = np.float16(42.5)
        [out_idx] = self._run_dev(
            [logits],
            [4],
            lambda ins, outs: self.assertEqual(self.lib.klod_argmax_f16(ins[0], len(logits), outs[0], None), 0),
        )
        self.assertEqual(int(out_idx.view(np.int32)[0]), 2719)

    def test_benchmark_suite(self) -> None:
        res = run_blackwell_benchmarks()
        self.assertTrue(res["native_dll_loaded"])
        self.assertGreater(res["bandwidth_gbps"], 100.0)
        self.assertGreaterEqual(len(res["kernels"]), 4)


if __name__ == "__main__":
    unittest.main()
