"""Unified Model Discovery, CUDA 13 Runtime Manager, and Auto-MTP Inference Orchestrator."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import threading
import time
import urllib.request
import zipfile
from typing import Iterator

import httpx

from .gguf import inspect_gguf_model, inspect_safetensors_dir
from .native import NO_WINDOW, get_native, probe_gpu_telemetry
from .planner import parse_server_caps, plan_blackwell_launch
from .pytorch_runner import PyTorchBlackwellRunner

KLOD_HOME = Path(os.environ.get("KLOD_HOME") or (Path.home() / ".klod"))
BIN_DIR = KLOD_HOME / "bin"
MODELS_DIR = KLOD_HOME / "models"
RELEASES_API = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=8"

EFFORT_RANK = ("off", "none", "minimal", "low", "medium", "high", "xhigh", "max")


def _find_free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def discover_llama_server() -> Path | None:
    """Locate a CUDA-capable llama-server binary (Klod managed bin, env, PATH, or local toolchains)."""
    names = ("llama-server.exe", "llama-server") if os.name == "nt" else ("llama-server",)
    candidates: list[Path] = []
    if env := os.environ.get("KLOD_LLAMA_SERVER") or os.environ.get("LLAMA_SERVER"):
        candidates.append(Path(env))
    if BIN_DIR.is_dir():
        for name in names:
            candidates.extend(BIN_DIR.rglob(name))
    for name in names:
        if found := shutil.which(name):
            candidates.append(Path(found))
    if os.name == "nt":
        # Check common user model/runtime folders without blindly crawling everything
        dl = Path.home() / "Downloads"
        for sub in (
            dl / "qwen38-rtx5070" / "bin" / "llama-server.exe",
            dl / "cloud-ai" / "engine" / "llama-server.exe",
            Path.home() / ".boost5070" / "bin" / "llama-server.exe",
        ):
            candidates.append(sub)
        if (Path.home() / ".boost5070" / "bin").is_dir():
            candidates.extend((Path.home() / ".boost5070" / "bin").rglob("llama-server.exe"))

    best: tuple[int, Path] | None = None
    for cand in candidates:
        if not cand.is_file():
            continue
        # Prefer CUDA builds that support draft-mtp
        score = 1
        if (cand.parent / "ggml-cuda.dll").is_file() or any(cand.parent.glob("cublas64_*.dll")):
            score += 10
        if "draft-mtp" in _raw_help(cand):
            score += 20
        if best is None or score > best[0]:
            best = (score, cand)
    return best[1] if best else None


_HELP_CACHE: dict[str, str] = {}


def _raw_help(exe: Path) -> str:
    key = f"{exe}:{exe.stat().st_mtime_ns}" if exe.is_file() else str(exe)
    if key in _HELP_CACHE:
        return _HELP_CACHE[key]
    try:
        res = subprocess.run(
            [str(exe), "--help"],
            capture_output=True,
            text=True,
            timeout=20,
            creationflags=NO_WINDOW,
        )
        txt = (res.stdout or "") + "\n" + (res.stderr or "")
    except Exception:
        txt = ""
    _HELP_CACHE[key] = txt
    return txt


def scan_local_models(extra_dirs: list[str] | None = None) -> list[dict]:
    """Scan local GGUF, Safetensors, and Ollama models with zero-read MTP detection."""
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    roots: list[Path] = [MODELS_DIR]
    dl = Path.home() / "Downloads"
    for candidate in (
        dl / "qwen38-rtx5070" / "models",
        dl / "cloud-ai" / "models",
        dl / "Qwen35-2B-Knowledge",
        dl / "Qwen35-4B-Coding-Knowledge",
        Path.home() / ".boost5070" / "models",
    ):
        if candidate.is_dir():
            roots.append(candidate)
    for d in extra_dirs or []:
        p = Path(d)
        if p.is_dir():
            roots.append(p)

    # Also check HF cache snapshots for downloaded GGUFs / Safetensors weights
    hf_hub = Path.home() / ".cache" / "huggingface" / "hub"
    if hf_hub.is_dir():
        for snap in hf_hub.glob("models--*/snapshots/*"):
            if snap.is_dir():
                roots.append(snap)

    seen_paths: set[str] = set()
    models: list[dict] = []

    def add_gguf(p: Path) -> None:
        rp = str(p.resolve())
        if rp in seen_paths:
            return
        low = p.name.lower()
        # Skip sidecar projectors/drafts/imatrix/split tail shards
        if any(tok in low for tok in ("mmproj", "imatrix")) or low.startswith(("mtp-", "dflash-", "dspark-", "eagle3-")):
            return
        if re.search(r"-\d{5}-of-\d{5}\.gguf$", low) and not low.endswith("-00001-of-" + low[-10:]):
            if not re.search(r"-00001-of-\d{5}\.gguf$", low):
                return
        seen_paths.add(rp)
        try:
            meta = inspect_gguf_model([rp])
        except Exception:
            meta = {"arch": "gguf", "name": p.stem, "mtp": False, "vision": False, "moe": False, "n_layer": 0, "total": p.stat().st_size, "thinking": {"supported": False, "efforts": []}}
        models.append({
            "id": f"gguf::{rp}",
            "name": meta.get("name") or p.stem,
            "filename": p.name,
            "path": rp,
            "backend": "gguf",
            "arch": meta.get("arch", "llama"),
            "size_bytes": meta.get("total", p.stat().st_size),
            "size_gb": round(meta.get("total", p.stat().st_size) / (1024 ** 3), 2),
            "mtp": bool(meta.get("mtp")),
            "vision": bool(meta.get("vision")),
            "moe": bool(meta.get("moe")),
            "thinking": meta.get("thinking", {"supported": False, "efforts": []}),
            "meta": meta,
        })

    for root in roots:
        for p in root.glob("*.gguf"):
            add_gguf(p)
        for sub in root.iterdir():
            if sub.is_dir():
                for p in sub.glob("*.gguf"):
                    add_gguf(p)
                if (sub / "config.json").is_file() and any(sub.glob("*.safetensors")):
                    rp = str(sub.resolve())
                    if rp not in seen_paths:
                        seen_paths.add(rp)
                        try:
                            meta = inspect_safetensors_dir(sub)
                        except Exception:
                            continue
                        models.append({
                            "id": f"safetensors::{rp}",
                            "name": f"{sub.name} (Safetensors)",
                            "filename": sub.name,
                            "path": rp,
                            "backend": "safetensors",
                            "arch": meta.get("arch", "transformer"),
                            "size_bytes": meta.get("total", 0),
                            "size_gb": round(meta.get("total", 0) / (1024 ** 3), 2),
                            "mtp": bool(meta.get("mtp")),
                            "vision": bool(meta.get("vision")),
                            "moe": bool(meta.get("moe")),
                            "thinking": meta.get("thinking", {"supported": False, "efforts": []}),
                            "meta": meta,
                        })

    # Include Ollama local models if Ollama daemon is up
    try:
        r = httpx.get("http://127.0.0.1:11434/api/tags", timeout=1.0)
        if r.status_code == 200:
            for item in r.json().get("models", []):
                name = item.get("name", "")
                if name:
                    sz = int(item.get("size") or 0)
                    models.append({
                        "id": f"ollama::{name}",
                        "name": f"{name} (Ollama)",
                        "filename": name,
                        "path": name,
                        "backend": "ollama",
                        "arch": (item.get("details") or {}).get("family", "ollama"),
                        "size_bytes": sz,
                        "size_gb": round(sz / (1024 ** 3), 2),
                        "mtp": False,
                        "vision": "vl" in name.lower() or "vision" in name.lower(),
                        "moe": False,
                        "thinking": {"supported": True, "efforts": ["low", "medium", "high"]},
                        "meta": item,
                    })
    except Exception:
        pass

    models.sort(key=lambda m: (0 if m["backend"] == "gguf" else (1 if m["backend"] == "safetensors" else 2), not m["mtp"], m["name"].lower()))
    return models


class EngineManager:
    """Manages active model lifecycle, Blackwell llama-server process, PyTorch runner, and downloads."""

    def __init__(self) -> None:
        KLOD_HOME.mkdir(parents=True, exist_ok=True)
        BIN_DIR.mkdir(parents=True, exist_ok=True)
        MODELS_DIR.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._proc: subprocess.Popen | None = None
        self._port: int = 0
        self._api_key: str = os.urandom(16).hex()
        self._state: str = "idle"  # idle | loading | ready | error
        self._error: str = ""
        self._active_model: dict | None = None
        self._active_plan: dict | None = None
        self._logs: list[str] = []
        self._dl = {"active": False, "pct": 0, "msg": "", "error": ""}
        self._torch_runner = PyTorchBlackwellRunner()
        self._native = get_native()

    def status(self) -> dict:
        exe = discover_llama_server()
        caps = parse_server_caps(_raw_help(exe)) if exe else {}
        gpu = probe_gpu_telemetry()
        return {
            "engine_installed": bool(exe),
            "engine_path": str(exe) if exe else None,
            "engine_caps": caps,
            "state": self._state,
            "error": self._error,
            "active_model": self._active_model,
            "active_plan": self._active_plan,
            "download": self._dl,
            "gpu": gpu,
            "logs": self._logs[-40:],
        }

    def unload(self) -> None:
        with self._lock:
            p = self._proc
            self._proc = None
            self._port = 0
            self._active_model = None
            self._active_plan = None
            self._state = "idle"
            self._error = ""
        if p and p.poll() is None:
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
        self._torch_runner.unload()

    def install_llama_runtime(self) -> dict:
        """Download latest official ggml-org/llama.cpp CUDA build matching local GPU driver."""
        if self._dl["active"]:
            return {"started": False, "message": "A download is already running."}
        self._dl = {"active": True, "pct": 0, "msg": "Fetching release metadata...", "error": ""}

        def _job():
            try:
                gpu = probe_gpu_telemetry()
                drv = gpu.get("cuda_driver_version") or "12.4"
                drv_tuple = tuple(int(x) for x in drv.split(".")[:2])
                req = urllib.request.Request(RELEASES_API, headers={"User-Agent": "klod"})
                with urllib.request.urlopen(req, timeout=30) as resp:
                    releases = json.loads(resp.read().decode("utf-8"))

                chosen = None
                for rel in releases:
                    assets = {a["name"]: a for a in rel.get("assets", [])}
                    cands = []
                    for name in assets:
                        m = re.fullmatch(r"llama-b\d+-bin-win-cuda-(\d+)\.(\d+)-x64\.zip", name)
                        if m and int(m[1]) <= drv_tuple[0]:
                            rt_name = f"cudart-llama-bin-win-cuda-{m[1]}.{m[2]}-x64.zip"
                            if rt_name in assets:
                                cands.append(((int(m[1]), int(m[2])), assets[name], assets[rt_name]))
                    if cands:
                        chosen = max(cands, key=lambda item: item[0])
                        break

                if not chosen:
                    raise RuntimeError("No matching Windows CUDA llama.cpp release found.")

                _, main_asset, rt_asset = chosen
                self.unload()
                shutil.rmtree(BIN_DIR, ignore_errors=True)
                BIN_DIR.mkdir(parents=True, exist_ok=True)
                for asset in (main_asset, rt_asset):
                    self._dl = {"active": True, "pct": 0, "msg": f"Downloading {asset['name']}...", "error": ""}
                    dest = BIN_DIR / asset["name"]
                    sha_expected = (asset.get("digest") or "").removeprefix("sha256:")
                    h = hashlib.sha256()
                    areq = urllib.request.Request(asset["browser_download_url"], headers={"User-Agent": "klod"})
                    with urllib.request.urlopen(areq, timeout=120) as r, open(dest, "wb") as f:
                        total = int(r.headers.get("Content-Length") or 0)
                        got = 0
                        while chunk := r.read(1 << 20):
                            f.write(chunk)
                            h.update(chunk)
                            got += len(chunk)
                            if total:
                                self._dl["pct"] = min(99, round(100 * got / total))
                    if sha_expected and h.hexdigest() != sha_expected:
                        dest.unlink(missing_ok=True)
                        raise RuntimeError(f"SHA-256 verification failed for {asset['name']}")
                    with zipfile.ZipFile(dest) as zf:
                        for member in zf.namelist():
                            if not (BIN_DIR / member).resolve().is_relative_to(BIN_DIR.resolve()):
                                raise RuntimeError("Unsafe zip member path")
                        zf.extractall(BIN_DIR)
                    dest.unlink(missing_ok=True)
                self._dl = {"active": False, "pct": 100, "msg": "Blackwell CUDA runtime installed.", "error": ""}
            except Exception as exc:
                self._dl = {"active": False, "pct": 0, "msg": "Install failed", "error": str(exc)}

        threading.Thread(target=_job, daemon=True).start()
        return {"started": True}

    def download_hf_file(self, repo_id: str, filename: str) -> dict:
        """Download a GGUF file (plus any matching MTP or mmproj sidecars if specified) into ~/.klod/models."""
        if self._dl["active"]:
            return {"started": False, "message": "Download already in progress."}
        self._dl = {"active": True, "pct": 5, "msg": f"Downloading {filename}...", "error": ""}

        def _job():
            try:
                from huggingface_hub import hf_hub_download, list_repo_files
                target_dir = MODELS_DIR / repo_id.replace("/", "__")
                target_dir.mkdir(parents=True, exist_ok=True)
                local_path = hf_hub_download(
                    repo_id=repo_id,
                    filename=filename,
                    local_dir=str(target_dir),
                )
                # Also auto-fetch MTP sidecar if repo ships one!
                try:
                    files = list_repo_files(repo_id)
                    stem = Path(filename).stem.lower()
                    for f in files:
                        low = Path(f).name.lower()
                        if low.endswith(".gguf") and (low.startswith("mtp-") or "-mtp." in low):
                            self._dl["msg"] = f"Fetching companion MTP head {Path(f).name}..."
                            hf_hub_download(repo_id=repo_id, filename=f, local_dir=str(target_dir))
                            break
                        if low.endswith(".gguf") and "mmproj" in low and ("bf16" in low or "f16" in low):
                            hf_hub_download(repo_id=repo_id, filename=f, local_dir=str(target_dir))
                except Exception:
                    pass
                self._dl = {"active": False, "pct": 100, "msg": f"Ready: {Path(local_path).name}", "error": ""}
            except Exception as exc:
                self._dl = {"active": False, "pct": 0, "msg": "Download failed", "error": str(exc)}

        threading.Thread(target=_job, daemon=True).start()
        return {"started": True}

    def load_model(
        self,
        model_id: str,
        ctx: int = 8192,
        mode: str = "auto",
        mtp_auto: bool = True,
        extra_dirs: list[str] | None = None,
    ) -> dict:
        models = scan_local_models(extra_dirs)
        entry = next((m for m in models if m["id"] == model_id or m["path"] == model_id or m["name"] == model_id), None)
        if not entry:
            raise ValueError(f"Model not found: {model_id}")

        backend = entry["backend"]
        if backend == "ollama":
            self.unload()
            self._active_model = entry
            self._active_plan = {
                "mode": mode,
                "context": ctx,
                "mtp_supported": False,
                "mtp_active": False,
                "residency_summary": "Ollama local daemon",
                "speculative": {"label": "Ollama Runtime"},
            }
            self._state = "ready"
            return {"status": "ready", "model": entry, "plan": self._active_plan}

        if backend == "safetensors":
            self.unload()
            self._state = "loading"
            info = self._torch_runner.load(entry["path"], mode=mode, mtp_auto=mtp_auto)
            self._active_model = entry
            self._active_plan = {
                "mode": mode,
                "context": ctx,
                "mtp_supported": info["mtp_supported"],
                "mtp_active": info["mtp_active"],
                "residency_summary": f"Blackwell PyTorch Runner ({info['dtype']})",
                "speculative": {"label": "MTP Auto-ON" if info["mtp_active"] else "CUDA Graph + SM120 Tensor Cores"},
            }
            self._state = "ready"
            return {"status": "ready", "model": entry, "plan": self._active_plan}

        # GGUF via Blackwell CUDA llama-server
        exe = discover_llama_server()
        if not exe:
            raise RuntimeError("llama-server binary not found. Click 'Install Blackwell Engine' in Models.")

        self.unload()
        caps = parse_server_caps(_raw_help(exe))
        gpu = probe_gpu_telemetry()
        meta = inspect_gguf_model([entry["path"]])
        plan = plan_blackwell_launch(
            meta,
            vram_free_bytes=gpu.get("free_vram_bytes") or gpu.get("total_vram_bytes") or 0,
            vram_total_bytes=gpu.get("total_vram_bytes") or 0,
            ctx=ctx,
            mode=mode,
            caps=caps,
            mtp_auto=mtp_auto,
        )

        port = _find_free_port()
        cmd = [
            str(exe),
            "-m", entry["path"],
            "--host", "127.0.0.1",
            "--port", str(port),
            "--api-key", self._api_key,
            "--jinja",
            "--alias", entry["name"],
            *plan["args"],
        ]
        env = {**os.environ, **plan["env"]}
        self._logs.clear()
        proc = subprocess.Popen(
            cmd,
            cwd=str(exe.parent),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            errors="replace",
            env=env,
            creationflags=NO_WINDOW,
        )
        with self._lock:
            self._proc = proc
            self._port = port
            self._active_model = entry
            self._active_plan = {**plan, "cmd": subprocess.list2cmdline(cmd)}
            self._state = "loading"
            self._error = ""

        def _pump():
            assert proc.stdout is not None
            for ln in proc.stdout:
                self._logs.append(ln.rstrip())
                if len(self._logs) > 250:
                    del self._logs[:100]

        def _wait_ready():
            deadline = time.time() + 180
            while time.time() < deadline:
                with self._lock:
                    if self._proc is not proc:
                        return
                if proc.poll() is not None:
                    with self._lock:
                        self._state = "error"
                        self._error = "\n".join(self._logs[-8:]) or f"llama-server exited ({proc.returncode})"
                    return
                try:
                    r = httpx.get(f"http://127.0.0.1:{port}/health", timeout=1.0)
                    if r.status_code == 200:
                        with self._lock:
                            self._state = "ready"
                        return
                except Exception:
                    pass
                time.sleep(0.3)
            with self._lock:
                self._state = "error"
                self._error = "Timed out waiting for llama-server readiness."

        threading.Thread(target=_pump, daemon=True).start()
        threading.Thread(target=_wait_ready, daemon=True).start()
        return {"status": "loading", "model": entry, "plan": self._active_plan}

    def wait_until_ready(self, timeout: float = 90.0) -> None:
        deadline = time.time() + timeout
        while time.time() < deadline:
            if self._state == "ready":
                return
            if self._state == "error":
                raise RuntimeError(self._error or "Model load failed")
            time.sleep(0.25)
        raise TimeoutError("Model did not finish loading in time.")

    def _prepare_effort_payload(self, body: dict, effort: str, thinking_meta: dict) -> dict:
        eff = (effort or "medium").strip().lower()
        supported_efforts = thinking_meta.get("efforts") or []
        kwargs = dict(body.get("chat_template_kwargs") or {})
        if eff in ("off", "none"):
            kwargs["enable_thinking"] = False
            if "none" in supported_efforts:
                body["reasoning_effort"] = "none"
                kwargs["reasoning_effort"] = "none"
        else:
            kwargs["enable_thinking"] = True
            if supported_efforts:
                if eff in supported_efforts:
                    chosen = eff
                else:
                    rank = {n: i for i, n in enumerate(EFFORT_RANK)}
                    t = rank.get(eff, 4)
                    chosen = min(supported_efforts, key=lambda x: abs(rank.get(x, t) - t))
                body["reasoning_effort"] = chosen
                kwargs["reasoning_effort"] = chosen
            else:
                budgets = {"minimal": 256, "low": 512, "medium": 2048, "high": 4096, "xhigh": 8192, "max": 12288}
                if eff in budgets:
                    body["thinking_budget_tokens"] = budgets[eff]
        body["chat_template_kwargs"] = kwargs
        return body

    def stream_chat_completion(
        self,
        messages: list[dict],
        model_id: str | None = None,
        effort: str = "medium",
        temperature: float = 0.7,
        max_tokens: int = 4096,
        tools: list[dict] | None = None,
        external_cfg: dict | None = None,
    ) -> Iterator[dict]:
        """Stream structured delta events (`thinking`, `text`, `tool_calls`, `metrics`) from active backend."""
        if external_cfg and external_cfg.get("base_url") and external_cfg.get("model"):
            yield from self._stream_openai_compat(
                base_url=external_cfg["base_url"],
                api_key=external_cfg.get("api_key", ""),
                model=external_cfg["model"],
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
                tools=tools,
                effort=effort,
            )
            return

        if model_id and (not self._active_model or self._active_model["id"] != model_id):
            res = self.load_model(model_id)
            if res["status"] == "loading":
                self.wait_until_ready(timeout=120.0)
        elif self._state == "loading":
            self.wait_until_ready(timeout=120.0)

        active = self._active_model
        if not active or self._state != "ready":
            raise RuntimeError("No local model loaded. Open the Model selector to load a GGUF, Safetensors, or Ollama model.")

        backend = active["backend"]
        if backend == "safetensors":
            yield from self._torch_runner.stream_chat(
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
                thinking=effort not in ("off", "none"),
            )
            return

        if backend == "ollama":
            yield from self._stream_openai_compat(
                base_url="http://127.0.0.1:11434/v1",
                api_key="ollama",
                model=active["path"],
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
                tools=tools,
                effort=effort,
            )
            return

        # GGUF llama-server
        body = {
            "model": active["name"],
            "messages": messages,
            "stream": True,
            "stream_options": {"include_usage": True},
            "temperature": temperature,
            "max_tokens": max_tokens,
            "cache_prompt": True,
        }
        if tools:
            body["tools"] = tools
            body["tool_choice"] = "auto"
        body = self._prepare_effort_payload(body, effort, active.get("thinking") or {})

        yield from self._stream_openai_compat(
            base_url=f"http://127.0.0.1:{self._port}/v1",
            api_key=self._api_key,
            model=active["name"],
            messages=messages,
            temperature=temperature,
            max_tokens=max_tokens,
            tools=tools,
            effort=effort,
            prebuilt_body=body,
            mtp_active=bool((self._active_plan or {}).get("mtp_active")),
            spec_label=((self._active_plan or {}).get("speculative") or {}).get("label", ""),
        )

    def _stream_openai_compat(
        self,
        base_url: str,
        api_key: str,
        model: str,
        messages: list[dict],
        temperature: float,
        max_tokens: int,
        tools: list[dict] | None,
        effort: str,
        prebuilt_body: dict | None = None,
        mtp_active: bool = False,
        spec_label: str = "",
    ) -> Iterator[dict]:
        url = base_url.rstrip("/") + "/chat/completions"
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"

        body = prebuilt_body or {
            "model": model,
            "messages": messages,
            "stream": True,
            "stream_options": {"include_usage": True},
            "temperature": temperature,
            "max_tokens": max_tokens,
            **({"tools": tools, "tool_choice": "auto"} if tools else {}),
        }

        t0 = time.perf_counter()
        first_token_at: float | None = None
        token_count = 0
        tool_accum: dict[int, dict] = {}
        in_think_tag = False
        think_buf = ""

        with httpx.Client(timeout=httpx.Timeout(300.0, connect=10.0)) as client:
            with client.stream("POST", url, headers=headers, json=body) as resp:
                if resp.status_code >= 400:
                    err_txt = resp.read().decode("utf-8", "replace")
                    raise RuntimeError(f"Engine HTTP {resp.status_code}: {err_txt[:500]}")
                for line in resp.iter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    payload = line[5:].strip()
                    if payload == "[DONE]":
                        break
                    try:
                        chunk = json.loads(payload)
                    except json.JSONDecodeError:
                        continue

                    if usage := chunk.get("usage"):
                        if comp := usage.get("completion_tokens"):
                            token_count = int(comp)
                    if timings := chunk.get("timings"):
                        if ps := timings.get("predicted_per_second"):
                            yield {
                                "type": "metrics",
                                "tok_s": round(float(ps), 1),
                                "prompt_ms": round(float(timings.get("prompt_ms") or 0), 1),
                                "mtp_active": mtp_active,
                                "spec_label": spec_label,
                            }

                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}

                    if rc := delta.get("reasoning_content"):
                        if first_token_at is None:
                            first_token_at = time.perf_counter()
                        token_count += 1
                        yield {"type": "thinking", "text": rc}

                    if tc_list := delta.get("tool_calls"):
                        for tc in tc_list:
                            idx = int(tc.get("index", 0))
                            acc = tool_accum.setdefault(idx, {"id": tc.get("id") or f"call_{idx}", "name": "", "arguments": ""})
                            if tc.get("id"):
                                acc["id"] = tc["id"]
                            fn = tc.get("function") or {}
                            if fn.get("name"):
                                acc["name"] += fn["name"]
                            if fn.get("arguments"):
                                acc["arguments"] += fn["arguments"]

                    if content := delta.get("content"):
                        if first_token_at is None:
                            first_token_at = time.perf_counter()
                        token_count += 1
                        # Handle inline <think>...</think> models cleanly
                        think_buf += content
                        while think_buf:
                            if not in_think_tag:
                                idx = think_buf.find("<think>")
                                if idx == -1:
                                    # Keep trailing partial prefix if "<think" starts near end
                                    safe_cut = len(think_buf)
                                    for prefix_len in range(min(6, len(think_buf)), 0, -1):
                                        if "<think>".startswith(think_buf[-prefix_len:]):
                                            safe_cut = len(think_buf) - prefix_len
                                            break
                                    if safe_cut > 0:
                                        yield {"type": "text", "text": think_buf[:safe_cut]}
                                        think_buf = think_buf[safe_cut:]
                                    break
                                if idx > 0:
                                    yield {"type": "text", "text": think_buf[:idx]}
                                think_buf = think_buf[idx + 7:]
                                in_think_tag = True
                            else:
                                idx = think_buf.find("</think>")
                                if idx == -1:
                                    safe_cut = len(think_buf)
                                    for prefix_len in range(min(7, len(think_buf)), 0, -1):
                                        if "</think>".startswith(think_buf[-prefix_len:]):
                                            safe_cut = len(think_buf) - prefix_len
                                            break
                                    if safe_cut > 0:
                                        yield {"type": "thinking", "text": think_buf[:safe_cut]}
                                        think_buf = think_buf[safe_cut:]
                                    break
                                if idx > 0:
                                    yield {"type": "thinking", "text": think_buf[:idx]}
                                think_buf = think_buf[idx + 8:]
                                in_think_tag = False

        if think_buf:
            yield {"type": "thinking" if in_think_tag else "text", "text": think_buf}

        if tool_accum:
            yield {
                "type": "tool_calls",
                "tool_calls": [tool_accum[k] for k in sorted(tool_accum)],
            }

        dt = max(1e-4, time.perf_counter() - (first_token_at or t0))
        yield {
            "type": "metrics",
            "tok_s": round(token_count / dt, 1),
            "mtp_active": mtp_active,
            "spec_label": spec_label,
        }
