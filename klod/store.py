"""SQLite + JSON persistent store for Klod under ~/.klod."""
from __future__ import annotations

import copy
import json
from pathlib import Path
import sqlite3
import threading
import time
import uuid

import os

KLOD_HOME = Path(os.environ.get("KLOD_HOME") or (Path.home() / ".klod"))
DB_PATH = KLOD_HOME / "klod.db"

DEFAULT_STYLES = [
    {
        "id": "normal",
        "name": "Normal",
        "description": "Default balanced Klod responses",
        "prompt": "",
        "builtin": True,
    },
    {
        "id": "concise",
        "name": "Concise",
        "description": "Shorter responses and direct answers",
        "prompt": "Keep responses crisp, direct, and concise. Avoid filler and focus on the essential answer.",
        "builtin": True,
    },
    {
        "id": "explanatory",
        "name": "Explanatory",
        "description": "Educational explanations with step-by-step reasoning",
        "prompt": "Provide thorough, clear educational explanations, breaking down complex ideas step by step with concrete examples.",
        "builtin": True,
    },
    {
        "id": "formal",
        "name": "Formal",
        "description": "Clear, structured, executive prose",
        "prompt": "Use a polished, objective, and structured professional tone suitable for technical or executive writing.",
        "builtin": True,
    },
    {
        "id": "learning",
        "name": "Learning",
        "description": "Guided Socratic coaching and active recall",
        "prompt": "Act as a patient tutor: explain core principles intuitively, check understanding, and guide the user toward insight.",
        "builtin": True,
    },
]

DEFAULT_PLUGINS = [
    {
        "id": "builtin_web_search",
        "name": "Web Search & Research",
        "kind": "connector",
        "description": "Search the live web and fetch documentation pages with inline source citations.",
        "enabled": True,
        "builtin": True,
        "config": {"max_results": 5},
    },
    {
        "id": "builtin_code_exec",
        "name": "Code Execution Sandbox",
        "kind": "connector",
        "description": "Execute Python, JavaScript, and shell code in a local isolated sandbox to verify math, data, and scripts.",
        "enabled": True,
        "builtin": True,
        "config": {"timeout_s": 25},
    },
    {
        "id": "builtin_workspace",
        "name": "Local Workspace Files",
        "kind": "connector",
        "description": "Read, search, and edit files inside an authorized local project folder.",
        "enabled": False,
        "builtin": True,
        "config": {"workspace_dir": ""},
    },
    {
        "id": "builtin_memory",
        "name": "Cross-Chat Memory",
        "kind": "connector",
        "description": "Recall saved user preferences, project facts, and recurring workflows across conversations.",
        "enabled": True,
        "builtin": True,
        "config": {},
    },
    {
        "id": "skill_artifacts_craft",
        "name": "Interactive Artifacts Craft",
        "kind": "skill",
        "description": "Generate rich, self-contained HTML5, React, SVG, Mermaid, Docs, and Slides artifacts cleanly.",
        "enabled": True,
        "builtin": True,
        "config": {
            "instructions": "When creating substantial visual, interactive, multi-file, diagram, document, or presentation content, wrap it in <antArtifact identifier=\"...\" type=\"...\" title=\"...\">...</antArtifact> so it opens cleanly in the Artifacts canvas."
        },
    },
    {
        "id": "skill_blackwell_cuda",
        "name": "Blackwell CUDA & Performance Engineer",
        "kind": "skill",
        "description": "Specialized guidance for NVIDIA Blackwell sm_120, Tensor Cores, FP8/NVFP4, and low-VRAM optimization.",
        "enabled": False,
        "builtin": True,
        "config": {
            "instructions": "Optimize GPU code specifically for NVIDIA Blackwell (sm_120, 48 MB L2, GDDR7, FP8/NVFP4 Tensor Cores, CUDA Graphs) with explicit VRAM budgeting."
        },
    },
]

DEFAULT_SETTINGS = {
    "profile": {
        "firstName": "",
        "fullName": "",
        "tierBadge": "Local",
    },
    "appearance": {
        "theme": "light",  # light | dark | system
        "chatFont": "default",  # default | serif | mono
        "greetingStyle": "claude",  # claude | time | minimal
        "beverageStyle": "coffee",  # coffee | tea | all
        "personalizeGreeting": False,
    },
    "generation": {
        "systemPrompt": "",
        "activeStyleId": "normal",
        "defaultModelId": "",
        "defaultEffort": "medium",
        "accelMode": "auto",
        "defaultContext": 8192,
        "mtpAuto": True,
        "blackwellEngine": True,
        "artifactsEnabled": True,
        "memoryEnabled": True,
        "webSearchEnabled": True,
        "codeExecEnabled": True,
        "sendWithEnter": True,
        "temperature": 0.7,
        "maxTokens": 4096,
        "extraModelDirs": [],
    },
    "externalProviders": [],
}


def _now() -> float:
    return time.time()


def _deep_merge(base: dict, patch: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (patch or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


class KlodStore:
    """Thread-safe local SQLite store for all Klod data."""

    def __init__(self, db_path: Path = DB_PATH) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._init_db()

    def _conn(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        return conn

    def _init_db(self) -> None:
        with self._lock, self._conn() as c:
            c.executescript(
                """
                CREATE TABLE IF NOT EXISTS kv (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT DEFAULT '',
                    instructions TEXT DEFAULT '',
                    color TEXT DEFAULT '#D97757',
                    pinned INTEGER DEFAULT 0,
                    starred INTEGER DEFAULT 0,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS project_docs (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    filename TEXT NOT NULL,
                    mime_type TEXT DEFAULT 'text/plain',
                    size_bytes INTEGER DEFAULT 0,
                    text_content TEXT DEFAULT '',
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS conversations (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
                    pinned INTEGER DEFAULT 0,
                    starred INTEGER DEFAULT 0,
                    model_id TEXT DEFAULT '',
                    effort TEXT DEFAULT 'medium',
                    accel_mode TEXT DEFAULT 'auto',
                    style_id TEXT DEFAULT 'normal',
                    system_prompt TEXT DEFAULT '',
                    tree_json TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS artifacts (
                    id TEXT PRIMARY KEY,
                    conversation_id TEXT,
                    message_id TEXT,
                    identifier TEXT NOT NULL,
                    title TEXT NOT NULL,
                    type TEXT NOT NULL,
                    language TEXT DEFAULT '',
                    content TEXT NOT NULL,
                    version INTEGER DEFAULT 1,
                    pinned INTEGER DEFAULT 0,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS scheduled_tasks (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    prompt TEXT NOT NULL,
                    schedule_kind TEXT NOT NULL,
                    interval_minutes INTEGER DEFAULT 60,
                    run_time TEXT DEFAULT '09:00',
                    cron_expr TEXT DEFAULT '0 9 * * *',
                    model_id TEXT DEFAULT '',
                    project_id TEXT DEFAULT '',
                    effort TEXT DEFAULT 'medium',
                    tools_json TEXT DEFAULT '["web_search"]',
                    enabled INTEGER DEFAULT 1,
                    last_run_at REAL,
                    next_run_at REAL,
                    last_status TEXT DEFAULT 'idle',
                    last_output TEXT DEFAULT '',
                    last_conversation_id TEXT DEFAULT '',
                    run_history_json TEXT DEFAULT '[]',
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS plugins (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    description TEXT DEFAULT '',
                    enabled INTEGER DEFAULT 1,
                    builtin INTEGER DEFAULT 0,
                    config_json TEXT DEFAULT '{}',
                    tools_json TEXT DEFAULT '[]',
                    created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS memories (
                    id TEXT PRIMARY KEY,
                    content TEXT NOT NULL,
                    category TEXT DEFAULT 'fact',
                    source TEXT DEFAULT 'user',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                """
            )
            # Seed default settings, styles, and built-in plugins on first run
            if not c.execute("SELECT 1 FROM kv WHERE key='settings'").fetchone():
                c.execute(
                    "INSERT INTO kv(key, value_json) VALUES('settings', ?)",
                    (json.dumps(DEFAULT_SETTINGS),),
                )
            if not c.execute("SELECT 1 FROM kv WHERE key='styles'").fetchone():
                c.execute(
                    "INSERT INTO kv(key, value_json) VALUES('styles', ?)",
                    (json.dumps(DEFAULT_STYLES),),
                )
            now = _now()
            for p in DEFAULT_PLUGINS:
                if not c.execute("SELECT 1 FROM plugins WHERE id=?", (p["id"],)).fetchone():
                    c.execute(
                        "INSERT INTO plugins(id, name, kind, description, enabled, builtin, config_json, tools_json, created_at) "
                        "VALUES(?, ?, ?, ?, ?, ?, ?, '[]', ?)",
                        (p["id"], p["name"], p["kind"], p["description"], int(p["enabled"]), int(p["builtin"]), json.dumps(p["config"]), now),
                    )
            c.commit()

    # ---- Settings & Styles ----
    def get_settings(self) -> dict:
        with self._lock, self._conn() as c:
            row = c.execute("SELECT value_json FROM kv WHERE key='settings'").fetchone()
            saved = json.loads(row["value_json"]) if row else {}
        return _deep_merge(DEFAULT_SETTINGS, saved)

    def update_settings(self, patch: dict) -> dict:
        merged = _deep_merge(self.get_settings(), patch)
        with self._lock, self._conn() as c:
            c.execute("INSERT OR REPLACE INTO kv(key, value_json) VALUES('settings', ?)", (json.dumps(merged),))
            c.commit()
        return merged

    def get_styles(self) -> list[dict]:
        with self._lock, self._conn() as c:
            row = c.execute("SELECT value_json FROM kv WHERE key='styles'").fetchone()
            return json.loads(row["value_json"]) if row else copy.deepcopy(DEFAULT_STYLES)

    def save_style(self, style: dict) -> list[dict]:
        styles = self.get_styles()
        sid = style.get("id") or f"style_{uuid.uuid4().hex[:8]}"
        entry = {
            "id": sid,
            "name": style.get("name", "Custom Style").strip() or "Custom Style",
            "description": style.get("description", ""),
            "prompt": style.get("prompt", ""),
            "builtin": bool(style.get("builtin", False)),
        }
        idx = next((i for i, s in enumerate(styles) if s["id"] == sid), None)
        if idx is None:
            styles.append(entry)
        else:
            styles[idx] = entry
        with self._lock, self._conn() as c:
            c.execute("INSERT OR REPLACE INTO kv(key, value_json) VALUES('styles', ?)", (json.dumps(styles),))
            c.commit()
        return styles

    def delete_style(self, style_id: str) -> list[dict]:
        styles = [s for s in self.get_styles() if s["id"] != style_id or s.get("builtin")]
        with self._lock, self._conn() as c:
            c.execute("INSERT OR REPLACE INTO kv(key, value_json) VALUES('styles', ?)", (json.dumps(styles),))
            c.commit()
        return styles

    # ---- Conversations ----
    def list_conversations(self) -> list[dict]:
        with self._lock, self._conn() as c:
            rows = c.execute(
                "SELECT id, title, project_id, pinned, starred, model_id, effort, accel_mode, created_at, updated_at "
                "FROM conversations ORDER BY pinned DESC, updated_at DESC"
            ).fetchall()
        return [
            {
                "id": r["id"],
                "title": r["title"],
                "projectId": r["project_id"],
                "pinned": bool(r["pinned"]),
                "starred": bool(r["starred"]),
                "modelId": r["model_id"],
                "effort": r["effort"],
                "accelMode": r["accel_mode"],
                "createdAt": r["created_at"],
                "updatedAt": r["updated_at"],
            }
            for r in rows
        ]

    def get_conversation(self, conv_id: str) -> dict | None:
        with self._lock, self._conn() as c:
            r = c.execute("SELECT * FROM conversations WHERE id=?", (conv_id,)).fetchone()
        if not r:
            return None
        return {
            "id": r["id"],
            "title": r["title"],
            "projectId": r["project_id"],
            "pinned": bool(r["pinned"]),
            "starred": bool(r["starred"]),
            "modelId": r["model_id"],
            "effort": r["effort"],
            "accelMode": r["accel_mode"],
            "styleId": r["style_id"],
            "systemPrompt": r["system_prompt"],
            "tree": json.loads(r["tree_json"]),
            "createdAt": r["created_at"],
            "updatedAt": r["updated_at"],
        }

    def save_conversation(self, conv: dict) -> dict:
        if conv.get("incognito"):
            return conv
        now = _now()
        cid = conv.get("id") or f"chat_{uuid.uuid4().hex[:12]}"
        existing = self.get_conversation(cid)
        created = existing["createdAt"] if existing else (conv.get("createdAt") or now)
        title = (conv.get("title") or (existing or {}).get("title") or "New conversation").strip() or "New conversation"
        tree = conv.get("tree") or (existing or {}).get("tree") or {"rootId": "root", "activeLeafId": "root", "nodes": {"root": {"id": "root", "parentId": None, "childrenIds": []}}}
        proj_id = conv.get("projectId") if "projectId" in conv else (existing or {}).get("projectId")
        pinned = int(bool(conv.get("pinned", existing.get("pinned", False) if existing else False)))
        starred = int(bool(conv.get("starred", existing.get("starred", False) if existing else False)))
        model_id = conv.get("modelId", (existing or {}).get("modelId", ""))
        effort = conv.get("effort", (existing or {}).get("effort", "medium"))
        accel = conv.get("accelMode", (existing or {}).get("accelMode", "auto"))
        style_id = conv.get("styleId", (existing or {}).get("styleId", "normal"))
        sys_prompt = conv.get("systemPrompt", (existing or {}).get("systemPrompt", ""))

        with self._lock, self._conn() as c:
            c.execute(
                """
                INSERT OR REPLACE INTO conversations
                (id, title, project_id, pinned, starred, model_id, effort, accel_mode, style_id, system_prompt, tree_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (cid, title, proj_id, pinned, starred, model_id, effort, accel, style_id, sys_prompt, json.dumps(tree), created, now),
            )
            c.commit()
        return self.get_conversation(cid)  # type: ignore[return-value]

    def delete_conversation(self, conv_id: str) -> None:
        with self._lock, self._conn() as c:
            c.execute("DELETE FROM conversations WHERE id=?", (conv_id,))
            c.commit()

    # ---- Projects & Knowledge Docs ----
    def list_projects(self) -> list[dict]:
        with self._lock, self._conn() as c:
            projs = c.execute("SELECT * FROM projects ORDER BY pinned DESC, updated_at DESC").fetchall()
            out = []
            for p in projs:
                docs = c.execute(
                    "SELECT id, filename, mime_type, size_bytes, created_at FROM project_docs WHERE project_id=? ORDER BY created_at DESC",
                    (p["id"],),
                ).fetchall()
                chat_count = c.execute("SELECT COUNT(*) AS cnt FROM conversations WHERE project_id=?", (p["id"],)).fetchone()["cnt"]
                out.append({
                    "id": p["id"],
                    "name": p["name"],
                    "description": p["description"],
                    "instructions": p["instructions"],
                    "color": p["color"],
                    "pinned": bool(p["pinned"]),
                    "starred": bool(p["starred"]),
                    "chatCount": chat_count,
                    "docs": [
                        {"id": d["id"], "filename": d["filename"], "mimeType": d["mime_type"], "sizeBytes": d["size_bytes"], "createdAt": d["created_at"]}
                        for d in docs
                    ],
                    "createdAt": p["created_at"],
                    "updatedAt": p["updated_at"],
                })
        return out

    def get_project_full(self, project_id: str) -> dict | None:
        with self._lock, self._conn() as c:
            p = c.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            if not p:
                return None
            docs = c.execute("SELECT * FROM project_docs WHERE project_id=? ORDER BY created_at DESC", (project_id,)).fetchall()
        return {
            "id": p["id"],
            "name": p["name"],
            "description": p["description"],
            "instructions": p["instructions"],
            "color": p["color"],
            "pinned": bool(p["pinned"]),
            "starred": bool(p["starred"]),
            "docs": [
                {"id": d["id"], "filename": d["filename"], "mimeType": d["mime_type"], "sizeBytes": d["size_bytes"], "textContent": d["text_content"], "createdAt": d["created_at"]}
                for d in docs
            ],
            "createdAt": p["created_at"],
            "updatedAt": p["updated_at"],
        }

    def save_project(self, proj: dict) -> dict:
        now = _now()
        pid = proj.get("id") or f"proj_{uuid.uuid4().hex[:10]}"
        existing = self.get_project_full(pid)
        created = existing["createdAt"] if existing else now
        with self._lock, self._conn() as c:
            c.execute(
                "INSERT OR REPLACE INTO projects(id, name, description, instructions, color, pinned, starred, created_at, updated_at) "
                "VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    pid,
                    proj.get("name", (existing or {}).get("name", "Untitled Project")),
                    proj.get("description", (existing or {}).get("description", "")),
                    proj.get("instructions", (existing or {}).get("instructions", "")),
                    proj.get("color", (existing or {}).get("color", "#D97757")),
                    int(bool(proj.get("pinned", (existing or {}).get("pinned", False)))),
                    int(bool(proj.get("starred", (existing or {}).get("starred", False)))),
                    created,
                    now,
                ),
            )
            c.commit()
        return self.get_project_full(pid)  # type: ignore[return-value]

    def delete_project(self, project_id: str) -> None:
        with self._lock, self._conn() as c:
            c.execute("DELETE FROM projects WHERE id=?", (project_id,))
            c.commit()

    def add_project_doc(self, project_id: str, filename: str, mime_type: str, size_bytes: int, text_content: str) -> dict:
        now = _now()
        did = f"doc_{uuid.uuid4().hex[:10]}"
        with self._lock, self._conn() as c:
            c.execute(
                "INSERT INTO project_docs(id, project_id, filename, mime_type, size_bytes, text_content, created_at) "
                "VALUES(?, ?, ?, ?, ?, ?, ?)",
                (did, project_id, filename, mime_type, size_bytes, text_content, now),
            )
            c.execute("UPDATE projects SET updated_at=? WHERE id=?", (now, project_id))
            c.commit()
        return {"id": did, "filename": filename, "mimeType": mime_type, "sizeBytes": size_bytes, "createdAt": now}

    def delete_project_doc(self, project_id: str, doc_id: str) -> None:
        with self._lock, self._conn() as c:
            c.execute("DELETE FROM project_docs WHERE id=? AND project_id=?", (doc_id, project_id))
            c.commit()

    # ---- Artifacts ----
    def list_artifacts(self, limit: int = 100) -> list[dict]:
        with self._lock, self._conn() as c:
            rows = c.execute(
                "SELECT * FROM artifacts ORDER BY pinned DESC, updated_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [
            {
                "id": r["id"],
                "conversationId": r["conversation_id"],
                "messageId": r["message_id"],
                "identifier": r["identifier"],
                "title": r["title"],
                "type": r["type"],
                "language": r["language"],
                "content": r["content"],
                "version": r["version"],
                "pinned": bool(r["pinned"]),
                "createdAt": r["created_at"],
                "updatedAt": r["updated_at"],
            }
            for r in rows
        ]

    def save_artifact(self, art: dict) -> dict:
        now = _now()
        aid = art.get("id") or f"art_{uuid.uuid4().hex[:10]}"
        with self._lock, self._conn() as c:
            old = c.execute("SELECT * FROM artifacts WHERE id=?", (aid,)).fetchone()
            created = old["created_at"] if old else now
            pinned = int(bool(art.get("pinned", old["pinned"] if old else False)))
            c.execute(
                """
                INSERT OR REPLACE INTO artifacts
                (id, conversation_id, message_id, identifier, title, type, language, content, version, pinned, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    aid,
                    art.get("conversationId", old["conversation_id"] if old else ""),
                    art.get("messageId", old["message_id"] if old else ""),
                    art.get("identifier", old["identifier"] if old else aid),
                    art.get("title", old["title"] if old else "Untitled Artifact"),
                    art.get("type", old["type"] if old else "code"),
                    art.get("language", old["language"] if old else ""),
                    art.get("content", old["content"] if old else ""),
                    int(art.get("version", old["version"] if old else 1)),
                    pinned,
                    created,
                    now,
                ),
            )
            c.commit()
        return next(a for a in self.list_artifacts(500) if a["id"] == aid)

    def delete_artifact(self, art_id: str) -> None:
        with self._lock, self._conn() as c:
            c.execute("DELETE FROM artifacts WHERE id=?", (art_id,))
            c.commit()

    # ---- Scheduled Tasks ----
    def list_scheduled_tasks(self) -> list[dict]:
        with self._lock, self._conn() as c:
            rows = c.execute("SELECT * FROM scheduled_tasks ORDER BY created_at DESC").fetchall()
        return [
            {
                "id": r["id"],
                "title": r["title"],
                "prompt": r["prompt"],
                "scheduleKind": r["schedule_kind"],
                "intervalMinutes": r["interval_minutes"],
                "runTime": r["run_time"],
                "cronExpr": r["cron_expr"],
                "modelId": r["model_id"],
                "projectId": r["project_id"],
                "effort": r["effort"],
                "tools": json.loads(r["tools_json"] or "[]"),
                "enabled": bool(r["enabled"]),
                "lastRunAt": r["last_run_at"],
                "nextRunAt": r["next_run_at"],
                "lastStatus": r["last_status"],
                "lastOutput": r["last_output"],
                "lastConversationId": r["last_conversation_id"],
                "runHistory": json.loads(r["run_history_json"] or "[]"),
                "createdAt": r["created_at"],
            }
            for r in rows
        ]

    def save_scheduled_task(self, task: dict) -> dict:
        now = _now()
        tid = task.get("id") or f"sched_{uuid.uuid4().hex[:10]}"
        with self._lock, self._conn() as c:
            old = c.execute("SELECT * FROM scheduled_tasks WHERE id=?", (tid,)).fetchone()
            created = old["created_at"] if old else now
            c.execute(
                """
                INSERT OR REPLACE INTO scheduled_tasks
                (id, title, prompt, schedule_kind, interval_minutes, run_time, cron_expr, model_id, project_id, effort,
                 tools_json, enabled, last_run_at, next_run_at, last_status, last_output, last_conversation_id, run_history_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tid,
                    task.get("title", old["title"] if old else "Scheduled Task"),
                    task.get("prompt", old["prompt"] if old else ""),
                    task.get("scheduleKind", old["schedule_kind"] if old else "daily"),
                    int(task.get("intervalMinutes", old["interval_minutes"] if old else 60)),
                    task.get("runTime", old["run_time"] if old else "09:00"),
                    task.get("cronExpr", old["cron_expr"] if old else "0 9 * * *"),
                    task.get("modelId", old["model_id"] if old else ""),
                    task.get("projectId", old["project_id"] if old else ""),
                    task.get("effort", old["effort"] if old else "medium"),
                    json.dumps(task.get("tools", json.loads(old["tools_json"]) if old else ["web_search"])),
                    int(bool(task.get("enabled", old["enabled"] if old else True))),
                    task.get("lastRunAt", old["last_run_at"] if old else None),
                    task.get("nextRunAt", old["next_run_at"] if old else None),
                    task.get("lastStatus", old["last_status"] if old else "idle"),
                    task.get("lastOutput", old["last_output"] if old else ""),
                    task.get("lastConversationId", old["last_conversation_id"] if old else ""),
                    json.dumps(task.get("runHistory", json.loads(old["run_history_json"]) if old else [])[-25:]),
                    created,
                ),
            )
            c.commit()
        return next(t for t in self.list_scheduled_tasks() if t["id"] == tid)

    def delete_scheduled_task(self, task_id: str) -> None:
        with self._lock, self._conn() as c:
            c.execute("DELETE FROM scheduled_tasks WHERE id=?", (task_id,))
            c.commit()

    # ---- Plugins / Skills / MCP ----
    def list_plugins(self) -> list[dict]:
        with self._lock, self._conn() as c:
            rows = c.execute("SELECT * FROM plugins ORDER BY builtin DESC, kind ASC, name ASC").fetchall()
        return [
            {
                "id": r["id"],
                "name": r["name"],
                "kind": r["kind"],
                "description": r["description"],
                "enabled": bool(r["enabled"]),
                "builtin": bool(r["builtin"]),
                "config": json.loads(r["config_json"] or "{}"),
                "tools": json.loads(r["tools_json"] or "[]"),
                "createdAt": r["created_at"],
            }
            for r in rows
        ]

    def save_plugin(self, plugin: dict) -> dict:
        now = _now()
        pid = plugin.get("id") or f"plug_{uuid.uuid4().hex[:10]}"
        with self._lock, self._conn() as c:
            old = c.execute("SELECT * FROM plugins WHERE id=?", (pid,)).fetchone()
            created = old["created_at"] if old else now
            c.execute(
                "INSERT OR REPLACE INTO plugins(id, name, kind, description, enabled, builtin, config_json, tools_json, created_at) "
                "VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    pid,
                    plugin.get("name", old["name"] if old else "Plugin"),
                    plugin.get("kind", old["kind"] if old else "skill"),
                    plugin.get("description", old["description"] if old else ""),
                    int(bool(plugin.get("enabled", old["enabled"] if old else True))),
                    int(bool(plugin.get("builtin", old["builtin"] if old else False))),
                    json.dumps(plugin.get("config", json.loads(old["config_json"]) if old else {})),
                    json.dumps(plugin.get("tools", json.loads(old["tools_json"]) if old else [])),
                    created,
                ),
            )
            c.commit()
        return next(p for p in self.list_plugins() if p["id"] == pid)

    def delete_plugin(self, plugin_id: str) -> None:
        with self._lock, self._conn() as c:
            c.execute("DELETE FROM plugins WHERE id=? AND builtin=0", (plugin_id,))
            c.commit()

    # ---- Cross-chat Memory ----
    def list_memories(self) -> list[dict]:
        with self._lock, self._conn() as c:
            rows = c.execute("SELECT * FROM memories ORDER BY updated_at DESC").fetchall()
        return [
            {
                "id": r["id"],
                "content": r["content"],
                "category": r["category"],
                "source": r["source"],
                "createdAt": r["created_at"],
                "updatedAt": r["updated_at"],
            }
            for r in rows
        ]

    def save_memory(self, content: str, category: str = "fact", source: str = "user", mem_id: str | None = None) -> dict:
        now = _now()
        mid = mem_id or f"mem_{uuid.uuid4().hex[:10]}"
        with self._lock, self._conn() as c:
            old = c.execute("SELECT * FROM memories WHERE id=?", (mid,)).fetchone()
            created = old["created_at"] if old else now
            c.execute(
                "INSERT OR REPLACE INTO memories(id, content, category, source, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?)",
                (mid, content.strip(), category, source, created, now),
            )
            c.commit()
        return next(m for m in self.list_memories() if m["id"] == mid)

    def delete_memory(self, mem_id: str) -> None:
        with self._lock, self._conn() as c:
            c.execute("DELETE FROM memories WHERE id=?", (mem_id,))
            c.commit()

    # ---- Global Full-Text Search ----
    def search_all(self, query: str) -> dict:
        q = query.strip().lower()
        if not q:
            return {"conversations": [], "projects": [], "artifacts": [], "scheduled": [], "plugins": []}

        convs = []
        with self._lock, self._conn() as c:
            for r in c.execute("SELECT id, title, project_id, tree_json, updated_at FROM conversations ORDER BY updated_at DESC").fetchall():
                snippet = ""
                matched = q in r["title"].lower()
                tree = json.loads(r["tree_json"])
                for node in (tree.get("nodes") or {}).values():
                    txt = str(node.get("content") or "")
                    idx = txt.lower().find(q)
                    if idx != -1:
                        matched = True
                        start = max(0, idx - 50)
                        end = min(len(txt), idx + len(q) + 90)
                        snippet = ("..." if start > 0 else "") + txt[start:end].replace("\n", " ") + ("..." if end < len(txt) else "")
                        break
                if matched:
                    convs.append({"id": r["id"], "title": r["title"], "projectId": r["project_id"], "snippet": snippet, "updatedAt": r["updated_at"]})

        projs = [p for p in self.list_projects() if q in p["name"].lower() or q in p["description"].lower() or q in p["instructions"].lower()]
        arts = [a for a in self.list_artifacts(200) if q in a["title"].lower() or q in a["content"].lower()]
        sched = [t for t in self.list_scheduled_tasks() if q in t["title"].lower() or q in t["prompt"].lower()]
        plugs = [p for p in self.list_plugins() if q in p["name"].lower() or q in p["description"].lower()]
        return {
            "conversations": convs[:30],
            "projects": projs[:20],
            "artifacts": arts[:20],
            "scheduled": sched[:20],
            "plugins": plugs[:20],
        }
