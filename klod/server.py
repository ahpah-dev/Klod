"""Klod FastAPI Backend Server — Blackwell Engine, Auto-MTP, Tools, MCP & Scheduler."""
from __future__ import annotations

import asyncio
from datetime import datetime
import json
import os
from pathlib import Path
import threading
import time
import urllib.parse
import uuid

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
import httpx

from .blackwell.bench import run_blackwell_benchmarks
from .blackwell.engine_manager import EngineManager, discover_llama_server, scan_local_models
from .blackwell.gguf import inspect_gguf_model, inspect_safetensors_dir
from .blackwell.native import probe_gpu_telemetry
from .blackwell.planner import parse_server_caps, plan_blackwell_launch
from .store import KlodStore
from .tools.documents import extract_document_text, select_relevant_passages
from .tools.executor import run_code_snippet, workspace_action
from .tools.mcp_client import call_mcp_tool, discover_mcp_tools
from .tools.scheduler import TaskScheduler, compute_next_run
from .tools.web_search import fetch_url_text, web_search

ROOT_DIR = Path(__file__).resolve().parent.parent
DIST_DIR = ROOT_DIR / "dist"

store = KlodStore()
engine = EngineManager()


def _execute_scheduled_task(task: dict) -> dict:
    """Run a scheduled task headlessly using active/configured model and enabled tools."""
    settings = store.get_settings()
    model_id = task.get("modelId") or settings["generation"].get("defaultModelId")
    if not model_id:
        models = scan_local_models(settings["generation"].get("extraModelDirs"))
        if models:
            model_id = models[0]["id"]
    if not model_id:
        raise RuntimeError("No local model available to run scheduled task.")

    tools_requested = set(task.get("tools") or [])
    context_notes = []
    if "web_search" in tools_requested:
        hits = web_search(task["prompt"], max_results=4)
        if hits:
            context_notes.append("Web search context:\n" + "\n".join(f"- {h['title']} ({h['url']}): {h['snippet']}" for h in hits))

    messages = [
        {"role": "system", "content": f"You are Klod executing a scheduled task titled '{task['title']}'. Current time: {datetime.now().isoformat(timespec='minutes')}."},
        {"role": "user", "content": task["prompt"] + ("\n\n" + "\n\n".join(context_notes) if context_notes else "")},
    ]

    full_text = ""
    thinking_text = ""
    for ev in engine.stream_chat_completion(
        messages=messages,
        model_id=model_id,
        effort=task.get("effort", "medium"),
        temperature=0.5,
        max_tokens=2048,
    ):
        if ev["type"] == "text":
            full_text += ev["text"]
        elif ev["type"] == "thinking":
            thinking_text += ev["text"]

    # Save result as a conversation so user can open the scheduled run directly in chat!
    root_id = "root"
    user_id = f"msg_{uuid.uuid4().hex[:8]}"
    asst_id = f"msg_{uuid.uuid4().hex[:8]}"
    conv = store.save_conversation({
        "title": f"[Scheduled] {task['title']}",
        "projectId": task.get("projectId") or None,
        "modelId": model_id,
        "effort": task.get("effort", "medium"),
        "tree": {
            "rootId": root_id,
            "activeLeafId": asst_id,
            "nodes": {
                root_id: {"id": root_id, "parentId": None, "childrenIds": [user_id]},
                user_id: {"id": user_id, "parentId": root_id, "role": "user", "content": task["prompt"], "childrenIds": [asst_id], "createdAt": time.time()},
                asst_id: {"id": asst_id, "parentId": user_id, "role": "assistant", "content": full_text, "thinking": thinking_text, "childrenIds": [], "createdAt": time.time()},
            },
        },
    })
    return {"output": full_text, "conversationId": conv["id"]}


scheduler = TaskScheduler(store, _execute_scheduled_task)

app = FastAPI(title="Klod Local AI", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def _on_startup() -> None:
    scheduler.start()


@app.on_event("shutdown")
def _on_shutdown() -> None:
    scheduler.stop()
    engine.unload()


# ---- System & Blackwell Engine Status ----

@app.get("/api/health")
def api_health():
    return {"ok": True, "app": "klod"}


@app.get("/api/status")
def api_status():
    settings = store.get_settings()
    st = engine.status()
    st["settings"] = settings
    return st


@app.post("/api/benchmarks/run")
def api_run_benchmarks():
    return run_blackwell_benchmarks()


# ---- Models, Blackwell Planner & Hugging Face Search ----

@app.get("/api/models")
def api_models():
    settings = store.get_settings()
    local = scan_local_models(settings["generation"].get("extraModelDirs"))
    ext = settings.get("externalProviders") or []
    return {"local": local, "external": ext, "status": engine.status()}


@app.post("/api/models/plan")
def api_model_plan(payload: dict):
    model_id = payload.get("modelId", "")
    ctx = int(payload.get("ctx", 8192))
    mode = payload.get("mode", "auto")
    mtp_auto = bool(payload.get("mtpAuto", True))
    models = scan_local_models(store.get_settings()["generation"].get("extraModelDirs"))
    entry = next((m for m in models if m["id"] == model_id), None)
    if not entry:
        raise HTTPException(404, "Model not found")
    gpu = probe_gpu_telemetry()
    if entry["backend"] == "gguf":
        meta = inspect_gguf_model([entry["path"]])
        exe = discover_llama_server()
        from .blackwell.engine_manager import _raw_help
        caps = parse_server_caps(_raw_help(exe)) if exe else None
        return plan_blackwell_launch(
            meta,
            vram_free_bytes=gpu.get("free_vram_bytes") or gpu.get("total_vram_bytes") or 0,
            vram_total_bytes=gpu.get("total_vram_bytes") or 0,
            ctx=ctx,
            mode=mode,
            caps=caps,
            mtp_auto=mtp_auto,
        )
    if entry["backend"] == "safetensors":
        meta = inspect_safetensors_dir(entry["path"])
        return {
            "mode": mode,
            "context": ctx,
            "mtp_supported": bool(meta.get("mtp")),
            "mtp_active": bool(mtp_auto and meta.get("mtp") and mode != "cpu-safe"),
            "residency_summary": "Blackwell PyTorch Runner (SM120 FP8/BF16 + CUDA Graphs)",
            "speculative": {"label": "MTP Auto-ON" if (mtp_auto and meta.get("mtp")) else "SM120 Tensor Cores"},
        }
    return {"mode": mode, "context": ctx, "mtp_supported": False, "mtp_active": False, "residency_summary": "Ollama local daemon"}


@app.post("/api/models/load")
def api_load_model(payload: dict):
    settings = store.get_settings()
    model_id = payload.get("modelId")
    if not model_id:
        raise HTTPException(400, "modelId is required")
    ctx = int(payload.get("ctx") or settings["generation"].get("defaultContext", 8192))
    mode = payload.get("mode") or settings["generation"].get("accelMode", "auto")
    mtp_auto = payload.get("mtpAuto", settings["generation"].get("mtpAuto", True))
    try:
        res = engine.load_model(
            model_id=model_id,
            ctx=ctx,
            mode=mode,
            mtp_auto=bool(mtp_auto),
            extra_dirs=settings["generation"].get("extraModelDirs"),
        )
        store.update_settings({"generation": {"defaultModelId": model_id, "accelMode": mode}})
        return res
    except Exception as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/models/unload")
def api_unload_model():
    engine.unload()
    return {"ok": True}


@app.post("/api/models/install-runtime")
def api_install_runtime():
    return engine.install_llama_runtime()


@app.get("/api/models/hf-search")
def api_hf_search(q: str = "GGUF", limit: int = 24, mtp_only: bool = False):
    query = q.strip() or "GGUF"
    if mtp_only and "mtp" not in query.lower():
        query = f"{query} mtp"
    try:
        r = httpx.get(
            "https://huggingface.co/api/models",
            params={"search": query, "sort": "downloads", "direction": -1, "limit": min(limit, 50), "full": "true"},
            timeout=15.0,
        )
        r.raise_for_status()
        items = []
        for m in r.json():
            tags = m.get("tags") or []
            mid = m.get("id", "")
            siblings = [s.get("rfilename", "") for s in (m.get("siblings") or [])]
            has_gguf = any(s.endswith(".gguf") for s in siblings) or "gguf" in tags
            has_mtp = "mtp" in mid.lower() or any("mtp" in s.lower() for s in siblings)
            items.append({
                "id": mid,
                "downloads": m.get("downloads", 0),
                "likes": m.get("likes", 0),
                "pipeline_tag": m.get("pipeline_tag", ""),
                "has_gguf": has_gguf,
                "has_mtp": has_mtp,
                "tags": tags[:8],
            })
        return {"results": items}
    except Exception as exc:
        raise HTTPException(502, f"Hugging Face search failed: {exc}")


@app.get("/api/models/hf-files")
def api_hf_files(repo: str):
    try:
        r = httpx.get(f"https://huggingface.co/api/models/{repo}", timeout=15.0)
        r.raise_for_status()
        data = r.json()
        files = []
        for s in data.get("siblings") or []:
            fn = s.get("rfilename", "")
            if fn.endswith(".gguf"):
                files.append({"filename": fn, "size": s.get("size") or 0, "is_mtp": "mtp" in fn.lower()})
        return {"repo": repo, "files": files}
    except Exception as exc:
        raise HTTPException(502, f"Failed to list Hugging Face files: {exc}")


@app.post("/api/models/hf-download")
def api_hf_download(payload: dict):
    repo = (payload.get("repo") or "").strip()
    filename = (payload.get("filename") or "").strip()
    if not repo or not filename:
        raise HTTPException(400, "repo and filename are required")
    return engine.download_hf_file(repo, filename)


# ---- Attachment Text Extraction ----

@app.post("/api/extract")
async def api_extract_file(file: UploadFile = File(...)):
    raw = await file.read()
    text = extract_document_text(file.filename or "file.txt", raw)
    return {
        "filename": file.filename,
        "size": len(raw),
        "text": text[:200000],
        "lines": text.count("\n") + 1,
    }


# ---- Chat Streaming with Tool Loop (Web Search, Code Execution, Workspace, Memory, MCP) ----

def _build_tool_definitions(enabled_tools: set[str], plugins: list[dict]) -> tuple[list[dict], dict[str, dict]]:
    defs: list[dict] = []
    mcp_map: dict[str, dict] = {}

    if "web_search" in enabled_tools:
        defs.append({
            "type": "function",
            "function": {
                "name": "web_search",
                "description": "Search the live web for current information, docs, facts, or URLs.",
                "parameters": {
                    "type": "object",
                    "properties": {"query": {"type": "string", "description": "Search query"}},
                    "required": ["query"],
                },
            },
        })
        defs.append({
            "type": "function",
            "function": {
                "name": "fetch_url",
                "description": "Fetch and read readable text content from a public http/https URL.",
                "parameters": {
                    "type": "object",
                    "properties": {"url": {"type": "string"}},
                    "required": ["url"],
                },
            },
        })

    if "code_exec" in enabled_tools:
        defs.append({
            "type": "function",
            "function": {
                "name": "execute_code",
                "description": "Execute Python, JavaScript (node), or PowerShell/bash code in a local sandbox and inspect stdout/stderr/files.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "language": {"type": "string", "enum": ["python", "javascript", "shell"]},
                        "code": {"type": "string"},
                    },
                    "required": ["language", "code"],
                },
            },
        })

    if "memory" in enabled_tools:
        defs.append({
            "type": "function",
            "function": {
                "name": "save_memory",
                "description": "Save an important preference, fact, or workflow to Klod's persistent memory across chats.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "content": {"type": "string"},
                        "category": {"type": "string", "enum": ["preference", "fact", "project", "workflow"]},
                    },
                    "required": ["content"],
                },
            },
        })

    ws_plug = next((p for p in plugins if p["id"] == "builtin_workspace" and p["enabled"]), None)
    if ws_plug and (ws_plug.get("config") or {}).get("workspace_dir"):
        defs.append({
            "type": "function",
            "function": {
                "name": "workspace_files",
                "description": "List, read, or write files in the authorized local workspace folder.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "action": {"type": "string", "enum": ["list", "read", "write"]},
                        "path": {"type": "string", "default": "."},
                        "content": {"type": "string"},
                    },
                    "required": ["action"],
                },
            },
        })

    # Add tools from enabled MCP plugins
    for p in plugins:
        if p.get("kind") == "mcp" and p.get("enabled"):
            for t in p.get("tools") or []:
                tname = f"mcp__{p['id']}__{t['name']}"
                mcp_map[tname] = {"plugin": p, "tool": t["name"]}
                defs.append({
                    "type": "function",
                    "function": {
                        "name": tname,
                        "description": t.get("description") or f"MCP tool {t['name']} from {p['name']}",
                        "parameters": t.get("inputSchema") or {"type": "object", "properties": {}},
                    },
                })

    return defs, mcp_map


def _run_tool_call(name: str, args: dict, plugins: list[dict], mcp_map: dict, incognito: bool) -> dict:
    if name == "web_search":
        res = web_search(args.get("query", ""))
        return {"results": res}
    if name == "fetch_url":
        return fetch_url_text(args.get("url", ""))
    if name == "execute_code":
        return run_code_snippet(args.get("language", "python"), args.get("code", ""))
    if name == "save_memory":
        if incognito:
            return {"saved": False, "note": "Memory is disabled during Incognito chats."}
        m = store.save_memory(args.get("content", ""), category=args.get("category", "fact"), source="assistant")
        return {"saved": True, "memory": m}
    if name == "workspace_files":
        ws_plug = next((p for p in plugins if p["id"] == "builtin_workspace"), None)
        ws_dir = ((ws_plug or {}).get("config") or {}).get("workspace_dir", "")
        return workspace_action(ws_dir, args.get("action", "list"), args.get("path", "."), args.get("content", ""))
    if name in mcp_map:
        entry = mcp_map[name]
        return {"result": call_mcp_tool(entry["plugin"]["config"], entry["tool"], args)}
    return {"error": f"Unknown tool: {name}"}


@app.post("/api/chat")
async def api_chat(payload: dict):
    settings = store.get_settings()
    plugins = store.list_plugins()
    styles = store.get_styles()

    raw_messages = payload.get("messages") or []
    model_id = payload.get("modelId") or settings["generation"].get("defaultModelId")
    effort = payload.get("effort") or settings["generation"].get("defaultEffort", "medium")
    project_id = payload.get("projectId")
    style_id = payload.get("styleId") or settings["generation"].get("activeStyleId", "normal")
    per_chat_sys = payload.get("systemPrompt", "")
    incognito = bool(payload.get("incognito", False))
    use_web_search = bool(payload.get("webSearch", settings["generation"].get("webSearchEnabled", True)))
    use_code_exec = bool(payload.get("codeExec", settings["generation"].get("codeExecEnabled", True)))
    artifacts_on = bool(payload.get("artifacts", settings["generation"].get("artifactsEnabled", True)))
    explicit_external = payload.get("externalProvider")

    # Assemble Claude-style rich system prompt (Base + Profile + Style + Skills + Memory + Project Instructions & Knowledge)
    sys_parts = [
        f"You are Klod, a helpful, thoughtful, and highly capable AI assistant. Current local date/time: {datetime.now().strftime('%Y-%m-%d %H:%M')}.",
    ]
    if settings["generation"].get("systemPrompt"):
        sys_parts.append(settings["generation"]["systemPrompt"])
    if per_chat_sys:
        sys_parts.append(per_chat_sys)

    style_obj = next((s for s in styles if s["id"] == style_id), None)
    if style_obj and style_obj.get("prompt"):
        sys_parts.append(f"Writing style ({style_obj['name']}): {style_obj['prompt']}")

    for p in plugins:
        if p.get("kind") == "skill" and p.get("enabled"):
            inst = (p.get("config") or {}).get("instructions", "")
            if inst:
                if p["id"] == "skill_artifacts_craft" and not artifacts_on:
                    continue
                sys_parts.append(inst)

    if not incognito and settings["generation"].get("memoryEnabled", True):
        mem_plug = next((p for p in plugins if p["id"] == "builtin_memory"), None)
        if not mem_plug or mem_plug.get("enabled", True):
            mems = store.list_memories()
            if mems:
                sys_parts.append(
                    "Remembered user context:\n" + "\n".join(f"- [{m['category']}] {m['content']}" for m in mems[:25])
                )

    last_user_text = ""
    for m in reversed(raw_messages):
        if m.get("role") == "user":
            last_user_text = str(m.get("content") or "")
            break

    if project_id:
        proj = store.get_project_full(project_id)
        if proj:
            if proj.get("instructions"):
                sys_parts.append(f"Project '{proj['name']}' instructions:\n{proj['instructions']}")
            if proj.get("docs"):
                passages = select_relevant_passages(proj["docs"], last_user_text, char_budget=14000)
                if passages:
                    doc_txt = "\n\n".join(
                        f"--- Project file: {p['filename']} {'(relevant excerpts)' if p['truncated'] else ''} ---\n{p['excerpt']}"
                        for p in passages
                    )
                    sys_parts.append(doc_txt)

    enabled_tools: set[str] = set()
    if use_web_search:
        ws = next((p for p in plugins if p["id"] == "builtin_web_search"), None)
        if not ws or ws.get("enabled", True):
            enabled_tools.add("web_search")
    if use_code_exec:
        ce = next((p for p in plugins if p["id"] == "builtin_code_exec"), None)
        if not ce or ce.get("enabled", True):
            enabled_tools.add("code_exec")
    if not incognito and settings["generation"].get("memoryEnabled", True):
        enabled_tools.add("memory")

    tool_defs, mcp_map = _build_tool_definitions(enabled_tools, plugins)

    # Convert incoming messages + attachments (images & documents) into OpenAI chat format
    formatted_msgs = [{"role": "system", "content": "\n\n".join(sys_parts)}]
    for m in raw_messages:
        role = m.get("role", "user")
        content = m.get("content") or ""
        attachments = m.get("attachments") or []
        if role == "user" and attachments:
            text_chunks = [content] if content else []
            image_parts = []
            for att in attachments:
                if att.get("kind") == "image" and att.get("dataUrl"):
                    image_parts.append({"type": "image_url", "image_url": {"url": att["dataUrl"]}})
                elif att.get("content"):
                    label = att.get("name") or "Attachment"
                    text_chunks.append(f"\n[{label}]\n```\n{att['content'][:45000]}\n```")
            if image_parts:
                parts = [{"type": "text", "text": "\n".join(text_chunks)}] + image_parts
                formatted_msgs.append({"role": role, "content": parts})
            else:
                formatted_msgs.append({"role": role, "content": "\n".join(text_chunks)})
        else:
            formatted_msgs.append({"role": role, "content": content})

    # If web search was explicitly forced by user or external toggle on a small model without native tool calling,
    # run an automatic initial search context helper ONLY if requested with `forceSearch: true`
    if payload.get("forceSearch") and last_user_text:
        pre_hits = web_search(last_user_text, max_results=4)
        if pre_hits:
            formatted_msgs[0]["content"] += "\n\nLive web search results for the user's latest query:\n" + "\n".join(
                f"- {h['title']} ({h['url']}): {h['snippet']}" for h in pre_hits
            )

    ext_cfg = explicit_external
    if not ext_cfg and model_id and str(model_id).startswith("ext::"):
        parts = str(model_id).split("::", 2)
        if len(parts) == 3:
            prov = next((x for x in (settings.get("externalProviders") or []) if x.get("id") == parts[1]), None)
            if prov:
                ext_cfg = {"base_url": prov["baseUrl"], "api_key": prov.get("apiKey", ""), "model": parts[2]}

    def sse_generator():
        try:
            loop_msgs = list(formatted_msgs)
            max_rounds = 4
            for round_idx in range(max_rounds):
                pending_tools = None
                for ev in engine.stream_chat_completion(
                    messages=loop_msgs,
                    model_id=None if ext_cfg else model_id,
                    effort=effort,
                    temperature=float(settings["generation"].get("temperature", 0.7)),
                    max_tokens=int(settings["generation"].get("maxTokens", 4096)),
                    tools=tool_defs or None,
                    external_cfg=ext_cfg,
                ):
                    if ev["type"] == "tool_calls":
                        pending_tools = ev["tool_calls"]
                    else:
                        yield f"data: {json.dumps(ev)}\n\n"

                if not pending_tools:
                    break

                # Execute tool calls and continue model loop
                assistant_tc_msg = {
                    "role": "assistant",
                    "content": "",
                    "tool_calls": [
                        {"id": tc["id"], "type": "function", "function": {"name": tc["name"], "arguments": tc["arguments"]}}
                        for tc in pending_tools
                    ],
                }
                loop_msgs.append(assistant_tc_msg)
                for tc in pending_tools:
                    try:
                        parsed_args = json.loads(tc["arguments"] or "{}")
                    except json.JSONDecodeError:
                        parsed_args = {}
                    yield f"data: {json.dumps({'type': 'tool_start', 'id': tc['id'], 'name': tc['name'], 'args': parsed_args})}\n\n"
                    result = _run_tool_call(tc["name"], parsed_args, plugins, mcp_map, incognito)
                    yield f"data: {json.dumps({'type': 'tool_result', 'id': tc['id'], 'name': tc['name'], 'result': result})}\n\n"
                    loop_msgs.append({
                        "role": "tool",
                        "tool_call_id": tc["id"],
                        "content": json.dumps(result)[:16000],
                    })

            yield "data: [DONE]\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'error': str(exc)})}\n\n"
            yield "data: [DONE]\n\n"

    return StreamingResponse(sse_generator(), media_type="text/event-stream")


# ---- Conversations, Projects, Artifacts, Scheduled, Plugins, Memory, Search, Settings ----

@app.get("/api/conversations")
def api_list_conversations():
    return {"conversations": store.list_conversations()}


@app.get("/api/conversations/{conv_id}")
def api_get_conversation(conv_id: str):
    conv = store.get_conversation(conv_id)
    if not conv:
        raise HTTPException(404, "Conversation not found")
    return conv


@app.post("/api/conversations")
def api_save_conversation(payload: dict):
    return store.save_conversation(payload)


@app.delete("/api/conversations/{conv_id}")
def api_delete_conversation(conv_id: str):
    store.delete_conversation(conv_id)
    return {"ok": True}


@app.get("/api/projects")
def api_list_projects():
    return {"projects": store.list_projects()}


@app.get("/api/projects/{project_id}")
def api_get_project(project_id: str):
    p = store.get_project_full(project_id)
    if not p:
        raise HTTPException(404, "Project not found")
    return p


@app.post("/api/projects")
def api_save_project(payload: dict):
    return store.save_project(payload)


@app.delete("/api/projects/{project_id}")
def api_delete_project(project_id: str):
    store.delete_project(project_id)
    return {"ok": True}


@app.post("/api/projects/{project_id}/docs")
async def api_upload_project_doc(project_id: str, file: UploadFile = File(...)):
    raw = await file.read()
    text = extract_document_text(file.filename or "doc.txt", raw)
    doc = store.add_project_doc(project_id, file.filename or "doc.txt", file.content_type or "text/plain", len(raw), text)
    return doc


@app.delete("/api/projects/{project_id}/docs/{doc_id}")
def api_delete_project_doc(project_id: str, doc_id: str):
    store.delete_project_doc(project_id, doc_id)
    return {"ok": True}


@app.get("/api/artifacts")
def api_list_artifacts(limit: int = 100):
    return {"artifacts": store.list_artifacts(limit)}


@app.post("/api/artifacts")
def api_save_artifact(payload: dict):
    return store.save_artifact(payload)


@app.delete("/api/artifacts/{art_id}")
def api_delete_artifact(art_id: str):
    store.delete_artifact(art_id)
    return {"ok": True}


@app.get("/api/scheduled")
def api_list_scheduled():
    return {"tasks": store.list_scheduled_tasks()}


@app.post("/api/scheduled")
def api_save_scheduled(payload: dict):
    if "nextRunAt" not in payload:
        payload["nextRunAt"] = compute_next_run(payload)
    return store.save_scheduled_task(payload)


@app.post("/api/scheduled/{task_id}/run")
def api_run_scheduled_now(task_id: str):
    try:
        return scheduler.run_now(task_id)
    except Exception as exc:
        raise HTTPException(400, str(exc))


@app.delete("/api/scheduled/{task_id}")
def api_delete_scheduled(task_id: str):
    store.delete_scheduled_task(task_id)
    return {"ok": True}


@app.get("/api/plugins")
def api_list_plugins():
    return {"plugins": store.list_plugins()}


@app.post("/api/plugins")
def api_save_plugin(payload: dict):
    if payload.get("kind") == "mcp" and payload.get("discover", True):
        try:
            tools = discover_mcp_tools(payload.get("config") or {})
            payload["tools"] = tools
        except Exception as exc:
            payload["tools"] = payload.get("tools") or []
            payload["config"] = {**(payload.get("config") or {}), "lastError": str(exc)}
    return store.save_plugin(payload)


@app.post("/api/plugins/mcp-discover")
def api_mcp_discover(payload: dict):
    try:
        tools = discover_mcp_tools(payload.get("config") or {})
        return {"ok": True, "tools": tools}
    except Exception as exc:
        raise HTTPException(400, str(exc))


@app.delete("/api/plugins/{plugin_id}")
def api_delete_plugin(plugin_id: str):
    store.delete_plugin(plugin_id)
    return {"ok": True}


@app.get("/api/memory")
def api_list_memory():
    return {"memories": store.list_memories()}


@app.post("/api/memory")
def api_save_memory(payload: dict):
    content = (payload.get("content") or "").strip()
    if not content:
        raise HTTPException(400, "Memory content is required")
    return store.save_memory(content, category=payload.get("category", "fact"), source="user", mem_id=payload.get("id"))


@app.delete("/api/memory/{mem_id}")
def api_delete_memory(mem_id: str):
    store.delete_memory(mem_id)
    return {"ok": True}


@app.get("/api/styles")
def api_list_styles():
    return {"styles": store.get_styles()}


@app.post("/api/styles")
def api_save_style(payload: dict):
    return {"styles": store.save_style(payload)}


@app.delete("/api/styles/{style_id}")
def api_delete_style(style_id: str):
    return {"styles": store.delete_style(style_id)}


@app.get("/api/settings")
def api_get_settings():
    return store.get_settings()


@app.put("/api/settings")
def api_put_settings(payload: dict):
    return store.update_settings(payload)


@app.get("/api/search")
def api_search(q: str = ""):
    return store.search_all(q)


# ---- Static React SPA Serving ----

if DIST_DIR.is_dir():
    assets_dir = DIST_DIR / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def spa_fallback(full_path: str):
        cand = (DIST_DIR / full_path).resolve()
        if full_path and cand.is_file() and cand.is_relative_to(DIST_DIR.resolve()):
            return FileResponse(cand)
        return FileResponse(DIST_DIR / "index.html")
