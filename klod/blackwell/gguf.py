"""Zero-weight-read GGUF & Safetensors inspector with MTP & Thinking detection."""
from __future__ import annotations

import functools
import json
import os
from pathlib import Path
import re
import struct

GiB = 2 ** 30
MiB = 2 ** 20
KV_BYTES = 34 / 32
KV_FORMATS = {"f16": 2.0, "q8_0": KV_BYTES, "q4_0": 18 / 32}
EFFORT_ORDER = ("off", "none", "minimal", "low", "medium", "high", "xhigh", "max")
FMT = {0: "B", 1: "b", 2: "H", 3: "h", 4: "I", 5: "i", 6: "f", 7: "?", 10: "Q", 11: "q", 12: "d"}


def parse_thinking(template: str | None) -> dict:
    """Detect reasoning/thinking template support and supported effort tiers."""
    if not isinstance(template, str) or not template:
        return {"supported": False, "efforts": [], "default_effort": None}
    supported = bool(
        re.search(r"enable_thinking|reasoning_effort|<think>|<\|channel\|>analysis|<\|thought\|>", template)
    )
    efforts: list[str] = []
    default_effort = None
    if "reasoning_effort" in template:
        supported = True
        guard = re.search(r"reasoning_effort\s+(?:not\s+)?in\s*\(([^)]+)\)", template)
        if guard:
            found = re.findall(r"['\"]([a-zA-Z0-9_-]+)['\"]", guard.group(1))
        else:
            found = [lvl for lvl in EFFORT_ORDER if re.search(rf"['\"]{re.escape(lvl)}['\"]", template)]
        seen = set()
        rank = {name: i for i, name in enumerate(EFFORT_ORDER)}
        efforts = sorted(
            [lvl for lvl in found if not (lvl in seen or seen.add(lvl))],
            key=lambda lvl: (rank.get(lvl, len(EFFORT_ORDER)), found.index(lvl)),
        )
        m = re.search(r"reasoning_effort\s*\|\s*default\(\s*['\"]([a-zA-Z0-9_-]+)['\"]", template)
        if m:
            default_effort = m.group(1)
    return {"supported": supported, "efforts": efforts, "default_effort": default_effort}


def _file_signature(paths: list[str] | tuple[str, ...]) -> tuple[tuple[str, int, int], ...]:
    out = []
    for p in paths:
        st = os.stat(p)
        out.append((str(p), st.st_size, st.st_mtime_ns))
    return tuple(out)


@functools.lru_cache(maxsize=128)
def _read_gguf_cached(path: str, size: int, mtime_ns: int):
    with open(path, "rb") as stream:
        def read(n: int) -> bytes:
            if n > size - stream.tell():
                raise ValueError("Truncated GGUF metadata or tensor directory.")
            return stream.read(n)

        def skip(n: int) -> None:
            if n > size - stream.tell():
                raise ValueError("Truncated GGUF metadata or tensor directory.")
            stream.seek(n, os.SEEK_CUR)

        def unpack(fmt: str):
            full = "<" + fmt
            return struct.unpack(full, read(struct.calcsize(full)))

        def read_str() -> str:
            return read(unpack("Q")[0]).decode("utf-8", "replace")

        def read_val(kind: int):
            if kind == 8:
                return read_str()
            if kind == 9:
                subtype, count = unpack("IQ")
                if subtype == 8:
                    for _ in range(count):
                        skip(unpack("Q")[0])
                    return None
                if subtype in FMT and count > 4096:
                    skip(count * struct.calcsize("<" + FMT[subtype]))
                    return None
                if subtype not in FMT:
                    raise ValueError(f"Unsupported GGUF array subtype: {subtype}")
                return [read_val(subtype) for _ in range(count)]
            if kind not in FMT:
                raise ValueError(f"Unsupported GGUF metadata type: {kind}")
            return unpack(FMT[kind])[0]

        if read(4) != b"GGUF":
            raise ValueError(f"{os.path.basename(path)} is not a GGUF file")
        version, tensor_count, metadata_count = unpack("IQQ")
        if version not in (2, 3):
            raise ValueError(f"Unsupported GGUF version {version}")

        metadata = {}
        for _ in range(metadata_count):
            k = read_str()
            v = read_val(unpack("I")[0])
            metadata[k] = v

        tensors = []
        types = set()
        for _ in range(tensor_count):
            t_name = read_str()
            dims = unpack("I")[0]
            skip(8 * dims)
            types.add(unpack("I")[0])
            tensors.append((unpack("Q")[0], t_name))

        alignment = metadata.get("general.alignment", 32)
        if not isinstance(alignment, int) or alignment <= 0:
            alignment = 32
        data_start = -(-stream.tell() // alignment) * alignment

    tensors.sort()
    ends = [offset for offset, _ in tensors[1:]] + [size - data_start]
    spans = {name: max(0, end - offset) for (offset, name), end in zip(tensors, ends)}
    return metadata, spans, frozenset(types)


def read_gguf(path: str | Path):
    sig = _file_signature([str(path)])[0]
    return _read_gguf_cached(*sig)


def find_companion_files(model_path: str | Path) -> dict:
    """Locate companion mmproj vision, MTP sidecar, or DFlash/Eagle3 draft GGUFs nearby."""
    p = Path(model_path)
    parent = p.parent
    result = {"mmproj": None, "mtp_sidecar": None, "draft_dflash": None, "draft_eagle3": None}
    if not parent.is_dir():
        return result
    stem = p.stem.lower()
    for sibling in sorted(parent.glob("*.gguf")):
        if sibling.resolve() == p.resolve():
            continue
        low = sibling.name.lower()
        if "mmproj" in low and result["mmproj"] is None:
            result["mmproj"] = str(sibling)
        elif (low.startswith("mtp-") or "-mtp." in low or "_mtp." in low) and result["mtp_sidecar"] is None:
            result["mtp_sidecar"] = str(sibling)
        elif "dflash" in low and result["draft_dflash"] is None:
            result["draft_dflash"] = str(sibling)
        elif "eagle3" in low and result["draft_eagle3"] is None:
            result["draft_eagle3"] = str(sibling)
    # Prefer mmproj with matching stem token if multiple exist
    if result["mmproj"]:
        for sibling in sorted(parent.glob("*mmproj*.gguf")):
            if any(tok in sibling.stem.lower() for tok in stem.split("-")[:2] if len(tok) > 2):
                result["mmproj"] = str(sibling)
                break
    return result


def inspect_gguf_model(files: list[str] | tuple[str, ...]) -> dict:
    """Inspect one or more sharded GGUF files and summarize VRAM geometry & MTP support."""
    sig = _file_signature(files)
    metadata = {}
    tensors = {}
    all_types = set()
    for item in sig:
        meta, spans, types = _read_gguf_cached(*item)
        if not metadata:
            metadata = meta
        tensors.update(spans)
        all_types.update(types)

    arch = metadata.get("general.architecture") or "llama"

    def setting(key: str, default=None):
        return metadata.get(f"{arch}.{key}", default)

    layers = setting("block_count")
    if not isinstance(layers, int) or layers <= 0:
        raise ValueError("GGUF does not describe a layered transformer model.")

    def per_layer(val):
        if isinstance(val, list):
            if len(val) == layers:
                return val
            return (val + [val[-1]] * layers)[:layers]
        return [val] * layers

    embedding = setting("embedding_length", 0) or 0
    heads = per_layer(setting("attention.head_count", 1))
    kv_heads = per_layer(setting("attention.head_count_kv", heads))
    keys = per_layer(setting("attention.key_length"))
    values = per_layer(setting("attention.value_length"))
    compressed = setting("attention.kv_lora_rank", 0) or 0

    dense = [0] * layers
    experts = [0] * layers
    nextn_bytes = 0
    head = 0
    for name, sz in tensors.items():
        if ".nextn." in name or name.startswith("nextn."):
            nextn_bytes += sz
            continue
        m = re.match(r"blk\.(\d+)\.", name)
        if m and int(m.group(1)) < layers:
            idx = int(m.group(1))
            if re.match(r"blk\.\d+\.ffn_.*_exps\.", name):
                experts[idx] += sz
            else:
                dense[idx] += sz
        elif name != "token_embd.weight" or "output.weight" not in tensors:
            head += sz

    dimensions = []
    quantizable = True
    interval = setting("full_attention_interval")
    for i, (h, hkv, key_d, val_d) in enumerate(zip(heads, kv_heads, keys, values)):
        if not h or not hkv or (interval and (i + 1) % interval):
            dimensions.append((0, 0))
            continue
        key_d = key_d or (embedding // h if h else 0)
        val_d = val_d or key_d
        if compressed:
            key_d = max(key_d, compressed)
        dimensions.append((hkv * key_d, hkv * val_d))
        quantizable &= bool(key_d and val_d and key_d % 32 == 0 and val_d % 32 == 0)

    companions = find_companion_files(files[0])
    nextn_layers = setting("nextn_predict_layers", 0) or 0
    has_embedded_mtp = bool(nextn_layers > 0 or nextn_bytes > 0)
    has_sidecar_mtp = bool(companions["mtp_sidecar"])
    mtp_supported = has_embedded_mtp or has_sidecar_mtp

    recurrent = bool(interval or setting("ssm.state_size") or setting("ssm.conv_kernel"))
    total_size = sum(item[1] for item in sig)

    return {
        "format": "gguf",
        "arch": arch,
        "name": metadata.get("general.name", Path(files[0]).stem),
        "n_layer": layers,
        "ctx_train": int(setting("context_length", 8192) or 8192),
        "kv_dimensions": dimensions,
        "kv_quantizable": quantizable and any(k or v for k, v in dimensions),
        "kv_per_token": sum(k + v for k, v in dimensions) * KV_BYTES,
        "dense": dense,
        "experts": experts,
        "head": head,
        "nextn_bytes": nextn_bytes,
        "nextn_layers": int(nextn_layers),
        "total": total_size,
        "moe": any(experts),
        "mtp": mtp_supported,
        "mtp_embedded": has_embedded_mtp,
        "mtp_sidecar": companions["mtp_sidecar"],
        "draft_dflash": companions["draft_dflash"],
        "draft_eagle3": companions["draft_eagle3"],
        "mmproj": companions["mmproj"],
        "vision": bool(companions["mmproj"]),
        "recurrent": recurrent,
        "thinking": parse_thinking(metadata.get("tokenizer.chat_template", "")),
    }


def inspect_safetensors_dir(model_dir: str | Path) -> dict:
    """Inspect a Hugging Face Safetensors model directory (config.json + headers)."""
    d = Path(model_dir)
    cfg_path = d / "config.json"
    if not cfg_path.is_file():
        raise ValueError(f"Missing config.json in {d}")
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    text_cfg = cfg.get("text_config", cfg)

    arch_list = cfg.get("architectures") or [cfg.get("model_type", "transformer")]
    arch = cfg.get("model_type") or text_cfg.get("model_type") or arch_list[0]
    layers = int(text_cfg.get("num_hidden_layers") or cfg.get("num_hidden_layers") or 24)
    hidden = int(text_cfg.get("hidden_size") or 2048)
    heads = int(text_cfg.get("num_attention_heads") or 16)
    kv_heads = int(text_cfg.get("num_key_value_heads") or heads)
    head_dim = int(text_cfg.get("head_dim") or (hidden // max(1, heads)))

    mtp_layers = int(
        cfg.get("mtp_num_hidden_layers")
        or cfg.get("num_nextn_predict_layers")
        or text_cfg.get("mtp_num_hidden_layers")
        or text_cfg.get("num_nextn_predict_layers")
        or 0
    )

    st_files = sorted(d.glob("*.safetensors"))
    total_size = sum(f.stat().st_size for f in st_files)
    mtp_tensor_count = 0
    for stf in st_files[:4]:
        try:
            with open(stf, "rb") as f:
                hlen = struct.unpack("<Q", f.read(8))[0]
                hdr = json.loads(f.read(min(hlen, 16 * 1024 * 1024)))
                mtp_tensor_count += sum(1 for k in hdr if "mtp" in k.lower() or "nextn" in k.lower())
        except Exception:
            pass

    tokenizer_cfg = {}
    tc_path = d / "tokenizer_config.json"
    if tc_path.is_file():
        try:
            tokenizer_cfg = json.loads(tc_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    chat_tpl = tokenizer_cfg.get("chat_template", "")
    if isinstance(chat_tpl, list):
        chat_tpl = "\n".join(str(x) for x in chat_tpl)
    if not chat_tpl and (d / "chat_template.jinja").is_file():
        chat_tpl = (d / "chat_template.jinja").read_text(encoding="utf-8", errors="replace")

    return {
        "format": "safetensors",
        "arch": str(arch),
        "name": d.name,
        "n_layer": layers,
        "ctx_train": int(text_cfg.get("max_position_embeddings") or 8192),
        "kv_dimensions": [(kv_heads * head_dim, kv_heads * head_dim)] * layers,
        "kv_quantizable": False,
        "kv_per_token": layers * 2 * kv_heads * head_dim * 2,
        "dense": [max(1, total_size // max(1, layers))] * layers,
        "experts": [0] * layers,
        "head": 0,
        "nextn_bytes": 0,
        "nextn_layers": mtp_layers,
        "total": total_size,
        "moe": bool(text_cfg.get("num_experts") or text_cfg.get("num_local_experts")),
        "mtp": bool(mtp_layers > 0 or mtp_tensor_count > 0),
        "mtp_embedded": bool(mtp_tensor_count > 0),
        "mtp_declared_in_config": bool(mtp_layers > 0),
        "vision": "vision_config" in cfg,
        "recurrent": False,
        "thinking": parse_thinking(chat_tpl),
    }
