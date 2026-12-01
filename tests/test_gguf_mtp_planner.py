"""Tests for GGUF inspection, Auto-MTP activation, and 12 GB Blackwell VRAM Planning."""
from __future__ import annotations

from pathlib import Path
import struct
import tempfile
import unittest

from klod.blackwell.gguf import GiB, inspect_gguf_model
from klod.blackwell.planner import parse_server_caps, plan_blackwell_launch


def _write_synthetic_gguf(path: Path, arch: str = "qwen35", nextn_layers: int = 0, include_nextn_tensor: bool = False) -> None:
    """Create a valid minimal GGUF v3 file with layered weights and optional MTP tensors."""
    def pack_str(s: str) -> bytes:
        b = s.encode("utf-8")
        return struct.pack("<Q", len(b)) + b

    kvs = [
        ("general.architecture", 8, pack_str(arch)),
        ("general.name", 8, pack_str("Synthetic-Test-Model")),
        (f"{arch}.block_count", 4, struct.pack("<I", 4)),
        (f"{arch}.context_length", 4, struct.pack("<I", 32768)),
        (f"{arch}.embedding_length", 4, struct.pack("<I", 2048)),
        (f"{arch}.attention.head_count", 4, struct.pack("<I", 16)),
        (f"{arch}.attention.head_count_kv", 4, struct.pack("<I", 4)),
        ("tokenizer.chat_template", 8, pack_str("{% if enable_thinking %}<think>{% endif %}{{ reasoning_effort }}")),
    ]
    if nextn_layers > 0:
        kvs.append((f"{arch}.nextn_predict_layers", 4, struct.pack("<I", nextn_layers)))

    tensors = [
        ("token_embd.weight", (2048, 1024), 0, 0),
        ("blk.0.attn_q.weight", (2048, 2048), 0, 1024),
        ("blk.1.attn_q.weight", (2048, 2048), 0, 2048),
        ("blk.2.attn_q.weight", (2048, 2048), 0, 3072),
        ("blk.3.attn_q.weight", (2048, 2048), 0, 4096),
        ("output.weight", (2048, 1024), 0, 5120),
    ]
    if include_nextn_tensor:
        tensors.append(("blk.3.nextn.eh_proj.weight", (2048, 4096), 0, 6144))

    buf = bytearray()
    buf.extend(b"GGUF")
    buf.extend(struct.pack("<IQQ", 3, len(tensors), len(kvs)))
    for k, vtype, vbytes in kvs:
        buf.extend(pack_str(k))
        buf.extend(struct.pack("<I", vtype))
        buf.extend(vbytes)
    for name, dims, ttype, off in tensors:
        buf.extend(pack_str(name))
        buf.extend(struct.pack("<I", len(dims)))
        for d in dims:
            buf.extend(struct.pack("<Q", d))
        buf.extend(struct.pack("<IQ", ttype, off))
    # Pad alignment & tensor payload
    pad = (-len(buf)) % 32
    buf.extend(b"\x00" * pad)
    buf.extend(b"\x00" * 8192)
    path.write_bytes(bytes(buf))


class TestGgufMtpPlanner(unittest.TestCase):
    def test_auto_mtp_enabled_when_supported(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "qwen-mtp-test.gguf"
            _write_synthetic_gguf(p, arch="qwen35", nextn_layers=1, include_nextn_tensor=True)
            meta = inspect_gguf_model([str(p)])
            self.assertTrue(meta["mtp"])
            self.assertTrue(meta["mtp_embedded"])
            self.assertTrue(meta["thinking"]["supported"])

            plan = plan_blackwell_launch(meta, vram_free_bytes=11 * GiB, vram_total_bytes=12 * GiB, ctx=8192, mode="auto", mtp_auto=True)
            self.assertTrue(plan["mtp_active"])
            self.assertIn("--spec-type", plan["args"])
            idx = plan["args"].index("--spec-type")
            self.assertEqual(plan["args"][idx + 1], "draft-mtp")
            self.assertEqual(plan["env"].get("LLAMA_MTP_PREFILL_LEAN"), "1")

    def test_sidecar_mtp_detected_and_auto_enabled(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            main_p = Path(tmp) / "model-q4.gguf"
            side_p = Path(tmp) / "mtp-model.gguf"
            _write_synthetic_gguf(main_p, arch="gemma4", nextn_layers=0, include_nextn_tensor=False)
            _write_synthetic_gguf(side_p, arch="gemma4", nextn_layers=1, include_nextn_tensor=True)
            meta = inspect_gguf_model([str(main_p)])
            self.assertTrue(meta["mtp"])
            self.assertEqual(Path(meta["mtp_sidecar"]).name, "mtp-model.gguf")
            plan = plan_blackwell_launch(meta, vram_free_bytes=11 * GiB, vram_total_bytes=12 * GiB, ctx=8192, mode="auto", mtp_auto=True)
            self.assertTrue(plan["mtp_active"])
            self.assertIn("--spec-draft-model", plan["args"])

    def test_non_mtp_model_gets_blackwell_speculative_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "plain.gguf"
            _write_synthetic_gguf(p, arch="llama", nextn_layers=0, include_nextn_tensor=False)
            meta = inspect_gguf_model([str(p)])
            self.assertFalse(meta["mtp"])
            plan = plan_blackwell_launch(meta, vram_free_bytes=11 * GiB, vram_total_bytes=12 * GiB, ctx=8192, mode="auto", mtp_auto=True)
            self.assertFalse(plan["mtp_active"])
            self.assertIn("--spec-type", plan["args"])
            idx = plan["args"].index("--spec-type")
            self.assertEqual(plan["args"][idx + 1], "ngram-mod")
            self.assertIn("-fa", plan["args"])
            self.assertIn("-ctk", plan["args"])
            self.assertEqual(plan["kv_types"]["k"], "q8_0")

    def test_real_12gb_vram_planning_on_local_gguf(self) -> None:
        cand = Path.home() / "Downloads" / "Qwen35-4B-Coding-Knowledge" / "Qwen3.5-4B-Frontend-Knowledge-Q5_K_M.gguf"
        if not cand.is_file():
            self.skipTest("Local Qwen3.5-4B GGUF not present")
        meta = inspect_gguf_model([str(cand)])
        plan = plan_blackwell_launch(meta, vram_free_bytes=11 * GiB, vram_total_bytes=12 * GiB, ctx=16384, mode="auto")
        self.assertTrue(plan["full_gpu"])
        self.assertLessEqual(plan["vram_estimated_bytes"], 11 * GiB)


if __name__ == "__main__":
    unittest.main()
