"""12 GB Blackwell VRAM Budgeter, Auto-MTP Enabler, and Acceleration Planner."""
from __future__ import annotations

import os
import re

from .gguf import KV_BYTES, KV_FORMATS, MiB, GiB

RESERVE = int(1.1 * GiB)
ACCEL_MODES = ("auto", "speed", "low-vram", "cpu-safe")


def auto_threads() -> int:
    try:
        logical = len(os.sched_getaffinity(0))  # type: ignore[attr-defined]
    except (AttributeError, OSError):
        logical = os.cpu_count() or 8
    phys = logical // 2 if logical > 2 else logical
    return max(2, min(16, phys))


def parse_server_caps(help_text: str) -> dict:
    """Detect supported flags from `llama-server --help` output."""
    lines = [ln for ln in help_text.splitlines() if ln.lstrip().startswith("-")]
    aliases = [re.match(r"^\s*-\S+(?:[ \t]+-\S+)*", ln) for ln in lines]
    decls = "\n".join(m[0] for m in aliases if m)

    def has(flag: str) -> bool:
        return re.search(rf"(?<![\w-]){re.escape(flag)}(?![\w-])", decls) is not None

    spec_m = re.search(r"(?m)^\s*--spec-type\b([^\n]*(?:\n(?!\s*-)[^\n]*)*)", help_text)
    flash_line = next((ln for ln in lines if "--flash-attn" in ln), "")
    cache_flags = [ln for ln in lines if "--cache-type-k " in ln or "--cache-type-v " in ln]
    spec_types = sorted(set(re.findall(r"\b(?:ngram|draft)[\w-]*", spec_m[1].split("default:")[0]))) if spec_m else []

    return {
        "spec": spec_types,
        "n_flag": next((f for f in ("--spec-draft-n-max", "--draft-max") if has(f)), None),
        "p_min": has("--spec-draft-p-min"),
        "ngram_mod": has("--spec-ngram-mod-n-max"),
        "cache_reuse": has("--cache-reuse"),
        "np": has("--parallel"),
        "flash": "mode" if "on|off|auto" in flash_line else "boolean" if flash_line else None,
        "kv": len(cache_flags) == 2,
        "fit": has("--fit"),
        "moe": has("--n-cpu-moe"),
        "cache_ram": has("--cache-ram"),
        "device": has("--device"),
        "ubatch": has("--ubatch-size"),
        "projector": has("--mmproj"),
        "projector_cpu": has("--no-mmproj-offload"),
        "draft_model": has("--spec-draft-model") or has("--model-draft"),
        "draft_ngl": has("--spec-draft-ngl") or has("--gpu-layers-draft"),
        "reasoning_budget_message": has("--reasoning-budget-message"),
    }


def _kv_layers(model: dict, ctx: int, k_type: str, v_type: str) -> list[int]:
    padded = -(-ctx // 256) * 256
    if "kv_dimensions" in model:
        return [
            int((k * KV_FORMATS[k_type] + v * KV_FORMATS[v_type]) * padded)
            for k, v in model["kv_dimensions"]
        ]
    scaled = model["kv_per_token"] * (KV_FORMATS[k_type] + KV_FORMATS[v_type]) / (2 * KV_BYTES)
    return [int(scaled * padded / max(1, model["n_layer"]))] * model["n_layer"]


def _split_layers(model: dict, kv_layers: list[int], budget: int, allow_moe: bool):
    count = model["n_layer"]
    dense = [w + c for w, c in zip(model["dense"], kv_layers)]
    experts = model["experts"]
    extra_head = model["head"] + model.get("nextn_bytes", 0)
    if model["moe"] and allow_moe and sum(dense) + extra_head <= budget:
        used = sum(dense) + extra_head
        for idx in range(count - 1, -1, -1):
            if used + experts[idx] > budget:
                return count, idx + 1, used, True
            used += experts[idx]
        return count, 0, used, True

    used = 0
    room = budget - extra_head
    cpu_experts = count if model["moe"] and allow_moe else 0
    sizes = dense if cpu_experts else [d + e for d, e in zip(dense, experts)]
    for layers, size in enumerate(reversed(sizes)):
        if used + size > room:
            return layers, cpu_experts, used + (extra_head if layers else 0), False
        used += size
    return count, cpu_experts, used + extra_head, True


def select_speculative_strategy(model: dict, caps: dict, mode: str, mtp_auto: bool = True) -> dict:
    """Choose the fastest supported speculative strategy, enabling MTP automatically whenever supported."""
    if mode == "cpu-safe":
        return {"spec": None, "reason": "CPU Safe mode requested"}

    spec_caps = set(caps.get("spec") or [])
    # 1. Native Multi-Token Prediction (MTP) — ALWAYS ON automatically for every model that supports it!
    if mtp_auto and model.get("mtp") and "draft-mtp" in spec_caps:
        n_draft = 2 if mode == "low-vram" else 3
        return {
            "spec": "draft-mtp",
            "n_max": n_draft,
            "p_min": 0.25 if mode == "auto" else 0.15,
            "sidecar": model.get("mtp_sidecar"),
            "automatic": True,
            "mtp_active": True,
            "label": f"MTP Auto-ON ({n_draft} tokens/step)",
        }

    # 2. Paired DFlash / Eagle3 draft sidecars if present locally
    if mode != "low-vram" and model.get("draft_dflash") and "draft-dflash" in spec_caps:
        return {
            "spec": "draft-dflash",
            "n_max": 6,
            "sidecar": model.get("draft_dflash"),
            "automatic": True,
            "mtp_active": False,
            "label": "DFlash Speculative Draft",
        }
    if mode != "low-vram" and model.get("draft_eagle3") and "draft-eagle3" in spec_caps:
        return {
            "spec": "draft-eagle3",
            "n_max": 5,
            "sidecar": model.get("draft_eagle3"),
            "automatic": True,
            "mtp_active": False,
            "label": "EAGLE-3 Speculative Draft",
        }

    # 3. Universal model-free acceleration for EVERY model without MTP heads: ngram-mod / ngram-simple
    for ng in ("ngram-mod", "ngram-simple", "ngram-map-k"):
        if ng in spec_caps:
            return {
                "spec": ng,
                "n_max": 48 if model.get("moe") else 24,
                "automatic": True,
                "mtp_active": False,
                "label": f"Self-Speculative ({ng})",
            }

    return {"spec": None, "automatic": False, "mtp_active": False, "label": "Blackwell CUDA Direct"}


def plan_blackwell_launch(
    model: dict,
    vram_free_bytes: int,
    vram_total_bytes: int,
    ctx: int = 8192,
    mode: str = "auto",
    caps: dict | None = None,
    mtp_auto: bool = True,
    use_vision: bool = True,
) -> dict:
    """Compute an optimal Blackwell 12 GB launch plan for llama-server or native runner."""
    if mode not in ACCEL_MODES:
        mode = "auto"
    caps = caps if caps is not None else {
        "spec": ["draft-mtp", "ngram-mod"],
        "n_flag": "--spec-draft-n-max",
        "p_min": True,
        "ngram_mod": True,
        "cache_reuse": True,
        "np": True,
        "flash": "mode",
        "kv": True,
        "fit": True,
        "moe": True,
        "ubatch": True,
        "projector": True,
        "projector_cpu": True,
        "draft_model": True,
        "draft_ngl": True,
    }

    ctx = max(512, min(int(ctx), int(model.get("ctx_train", 131072))))
    safe = mode == "cpu-safe"
    vram_eff = 0 if safe else max(0, vram_free_bytes)

    reserve = RESERVE
    if mode == "low-vram":
        reserve += min(768 * MiB, vram_total_bytes // 10)
    elif mode == "speed":
        reserve = int(0.85 * GiB)

    budget = max(0, vram_eff - reserve)
    ubatch = 256 if (mode == "low-vram" or safe) else (1024 if mode == "speed" else 512)
    batch_vram = int(max(0, ubatch - 512) / 1536 * 0.55 * GiB)

    projector = model.get("mmproj") if (use_vision and model.get("mmproj") and caps.get("projector")) else None
    projector_vram = 0
    if projector and budget > 0:
        try:
            projector_vram = int(os.path.getsize(projector) * 1.15) + 256 * MiB
        except OSError:
            projector_vram = 512 * MiB

    quantize_kv = (
        vram_eff > 0
        and not safe
        and caps.get("kv")
        and caps.get("flash")
        and model.get("kv_quantizable", True)
    )
    if not quantize_kv:
        kv_candidates = [("f16", "f16")]
    elif mode == "low-vram":
        kv_candidates = [("q8_0", "q4_0")]
    elif mode == "speed":
        kv_candidates = [("q8_0", "q8_0"), ("f16", "f16")]
    else:
        kv_candidates = [("q8_0", "q8_0"), ("q8_0", "q4_0")]

    best = None
    for k_type, v_type in kv_candidates:
        kv_layers = _kv_layers(model, ctx, k_type, v_type)
        eff_budget = max(0, budget - batch_vram - projector_vram)
        split = _split_layers(model, kv_layers, eff_budget, bool(caps.get("moe"))) if eff_budget > 0 else (0, 0, 0, False)
        layers, cpu_experts, used, full = split
        rank = (layers, -cpu_experts, -sum(kv_layers) if mode == "low-vram" else (k_type == v_type))
        if best is None or rank > best[0]:
            best = (rank, split, kv_layers, k_type, v_type)

    _, (layers, cpu_experts, used, full), kv_layers, k_type, v_type = best
    # If projector squeezed layers off GPU and CPU projector offload is available, reclaim VRAM for model layers
    if projector and not full and caps.get("projector_cpu") and budget > 0:
        kv_layers = _kv_layers(model, ctx, k_type, v_type)
        no_proj = _split_layers(model, kv_layers, max(0, budget - batch_vram), bool(caps.get("moe")))
        if no_proj[0] > layers:
            layers, cpu_experts, used, full = no_proj
            projector_vram = 0

    spec_plan = select_speculative_strategy(model, caps, mode, mtp_auto=mtp_auto)
    # If MTP/DFlash needs extra small scratchpad, verify it doesn't spill GPU layers
    flash = "on" if (k_type != "f16" or v_type != "f16" or mode in ("auto", "speed")) else "auto"

    args = ["-c", str(ctx), "-ngl", "999" if full else str(layers)]
    if caps.get("flash") == "mode":
        args += ["-fa", flash]
    elif caps.get("flash") == "boolean" and flash == "on":
        args += ["-fa"]
    if caps.get("kv"):
        args += ["-ctk", k_type, "-ctv", v_type]
    if layers and caps.get("moe") and model.get("moe"):
        args += ["--n-cpu-moe", str(cpu_experts)]
    if caps.get("np"):
        args += ["-np", "1"]
    if caps.get("fit"):
        args += ["--fit", "off"]
    if caps.get("cache_reuse") and not safe and not model.get("recurrent"):
        args += ["--cache-reuse", "256"]
    if caps.get("ubatch"):
        args += ["-b", str(min(ctx, max(512, ubatch))), "-ub", str(min(ctx, ubatch))]
    args += ["-t", str(auto_threads())]

    if projector:
        args += ["--mmproj", projector]
        if projector_vram == 0 and caps.get("projector_cpu"):
            args.append("--no-mmproj-offload")

    if spec_plan.get("spec"):
        sp = spec_plan["spec"]
        args += ["--spec-type", sp]
        if sp.startswith("ngram") and caps.get("ngram_mod") and sp == "ngram-mod":
            n_max = spec_plan["n_max"]
            args += ["--spec-ngram-mod-n-min", str(min(12, n_max)), "--spec-ngram-mod-n-max", str(n_max)]
        elif sp.startswith("draft-"):
            if spec_plan.get("sidecar") and caps.get("draft_model"):
                args += ["--spec-draft-model", spec_plan["sidecar"]]
                if caps.get("draft_ngl"):
                    args += ["--spec-draft-ngl", "999"]
            if caps.get("n_flag") and spec_plan.get("n_max"):
                args += [caps["n_flag"], str(spec_plan["n_max"])]
            if caps.get("p_min") and spec_plan.get("p_min") is not None:
                args += ["--spec-draft-p-min", str(spec_plan["p_min"])]

    if safe and caps.get("device"):
        args += ["--device", "none"]

    env = {"CUDA_CACHE_MAXSIZE": str(4 * GiB)}
    if spec_plan.get("spec") == "draft-mtp":
        env["LLAMA_MTP_PREFILL_LEAN"] = "1"

    count = model["n_layer"]
    if not layers:
        residency = "CPU fallback"
    elif full and not cpu_experts:
        residency = f"100% GPU Resident ({count}/{count} layers)"
    elif cpu_experts:
        residency = f"All {count} attention layers on GPU, {count - cpu_experts}/{count} MoE experts on GPU"
    else:
        residency = f"{layers}/{count} layers on Blackwell GPU"

    return {
        "args": args,
        "env": env,
        "mode": mode,
        "context": ctx,
        "gpu_layers": layers,
        "total_layers": count,
        "cpu_experts": cpu_experts,
        "full_gpu": full and cpu_experts == 0,
        "kv_types": {"k": k_type, "v": v_type},
        "kv_vram_bytes": sum(kv_layers[count - layers:]) if layers else 0,
        "vram_estimated_bytes": int(used + projector_vram + batch_vram) if layers else 0,
        "vram_budget_bytes": int(budget),
        "flash_attention": flash,
        "mtp_supported": bool(model.get("mtp")),
        "mtp_active": bool(spec_plan.get("mtp_active")),
        "speculative": spec_plan,
        "projector": bool(projector),
        "residency_summary": residency,
    }
