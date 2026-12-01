"""Model Context Protocol (MCP) client supporting stdio & HTTP JSON-RPC servers."""
from __future__ import annotations

import json
import os
import shlex
import subprocess
from typing import Any

import httpx

NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _stdio_rpc(command: str, args: list[str] | None, env: dict | None, requests: list[dict]) -> list[dict]:
    if not command:
        raise ValueError("MCP command is empty")
    argv = [command, *(args or [])] if args else shlex.split(command, posix=os.name != "nt")
    proc_env = {**os.environ, **(env or {})}
    proc = subprocess.Popen(
        argv,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=proc_env,
        creationflags=NO_WINDOW,
    )
    assert proc.stdin and proc.stdout
    try:
        for req in requests:
            proc.stdin.write(json.dumps(req) + "\n")
        proc.stdin.flush()
        proc.stdin.close()
        responses = []
        for line in proc.stdout:
            line = line.strip()
            if not line:
                continue
            try:
                responses.append(json.loads(line))
            except json.JSONDecodeError:
                continue
        return responses
    finally:
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


def _http_rpc(url: str, headers: dict | None, payload: dict) -> dict:
    with httpx.Client(timeout=20.0) as client:
        r = client.post(
            url,
            headers={"Content-Type": "application/json", "Accept": "application/json, text/event-stream", **(headers or {})},
            json=payload,
        )
        r.raise_for_status()
        if "text/event-stream" in r.headers.get("content-type", ""):
            for ln in r.text.splitlines():
                if ln.startswith("data:"):
                    return json.loads(ln[5:].strip())
        return r.json()


def discover_mcp_tools(config: dict) -> list[dict]:
    """Connect to an MCP server (stdio or http) and return its declared tool schemas."""
    transport = (config.get("transport") or "stdio").lower()
    init_req = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "klod", "version": "1.0.0"},
        },
    }
    notify = {"jsonrpc": "2.0", "method": "notifications/initialized"}
    list_req = {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}

    if transport == "http":
        url = config.get("url", "")
        if not url:
            raise ValueError("MCP HTTP server URL is required.")
        _http_rpc(url, config.get("headers"), init_req)
        res = _http_rpc(url, config.get("headers"), list_req)
        return ((res.get("result") or {}).get("tools")) or []

    resps = _stdio_rpc(config.get("command", ""), config.get("args"), config.get("env"), [init_req, notify, list_req])
    for r in resps:
        if r.get("id") == 2 and "result" in r:
            return (r["result"] or {}).get("tools") or []
    return []


def call_mcp_tool(config: dict, tool_name: str, arguments: dict[str, Any]) -> Any:
    """Invoke a tool on a configured MCP server."""
    transport = (config.get("transport") or "stdio").lower()
    init_req = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "klod", "version": "1.0.0"}},
    }
    notify = {"jsonrpc": "2.0", "method": "notifications/initialized"}
    call_req = {
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/call",
        "params": {"name": tool_name, "arguments": arguments},
    }
    if transport == "http":
        url = config.get("url", "")
        res = _http_rpc(url, config.get("headers"), call_req)
        return res.get("result") or res
    resps = _stdio_rpc(config.get("command", ""), config.get("args"), config.get("env"), [init_req, notify, call_req])
    for r in resps:
        if r.get("id") == 2:
            return r.get("result") or r.get("error") or r
    return {"error": "No response from MCP tool"}
