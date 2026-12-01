"""End-to-end API, live GGUF inference, and Playwright UI verification for Klod."""
from __future__ import annotations

import os
from pathlib import Path
import socket
import subprocess
import sys
import time
import unittest

import httpx

import tempfile

ROOT = Path(__file__).resolve().parent.parent


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class TestKlodEndToEnd(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp_home = tempfile.TemporaryDirectory()
        cls.port = _free_port()
        cls.base = f"http://127.0.0.1:{cls.port}"
        env = {**os.environ, "KLOD_HOME": cls._tmp_home.name}
        cls.proc = subprocess.Popen(
            [sys.executable, "klod.py", "serve", "--headless", "--port", str(cls.port)],
            cwd=str(ROOT),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        deadline = time.time() + 40
        while time.time() < deadline:
            try:
                r = httpx.get(f"{cls.base}/api/health", timeout=1.0)
                if r.status_code == 200:
                    return
            except Exception:
                pass
            time.sleep(0.3)
        raise RuntimeError("Klod server failed to boot in time")

    @classmethod
    def tearDownClass(cls) -> None:
        if cls.proc and cls.proc.poll() is None:
            cls.proc.terminate()
            try:
                cls.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                cls.proc.kill()
        cls._tmp_home.cleanup()

    def test_01_status_models_and_blackwell_bench(self) -> None:
        r = httpx.get(f"{self.base}/api/status", timeout=10)
        self.assertEqual(r.status_code, 200)
        st = r.json()
        self.assertTrue(st["gpu"]["available"])
        self.assertTrue(st["gpu"]["native_dll_loaded"])

        m = httpx.get(f"{self.base}/api/models", timeout=15).json()
        self.assertGreater(len(m["local"]), 0)

        b = httpx.post(f"{self.base}/api/benchmarks/run", timeout=20).json()
        self.assertTrue(b["native_dll_loaded"])
        self.assertGreater(b["bandwidth_gbps"], 100.0)

    def test_02_projects_artifacts_scheduled_plugins_memory_search(self) -> None:
        # Project + knowledge doc upload
        proj = httpx.post(f"{self.base}/api/projects", json={"name": "E2E Test Project", "instructions": "Be crisp."}, timeout=10).json()
        pid = proj["id"]
        doc = httpx.post(
            f"{self.base}/api/projects/{pid}/docs",
            files={"file": ("notes.txt", b"Blackwell sm_120 L2 cache is 48 MB.", "text/plain")},
            timeout=10,
        ).json()
        self.assertEqual(doc["filename"], "notes.txt")

        # Artifact create + pin
        art = httpx.post(
            f"{self.base}/api/artifacts",
            json={"identifier": "e2e_art", "title": "E2E Test Card", "type": "html", "content": "<h1>Hello Klod</h1>", "pinned": True},
            timeout=10,
        ).json()
        self.assertTrue(art["pinned"])

        # Scheduled create
        sched = httpx.post(
            f"{self.base}/api/scheduled",
            json={"title": "E2E Scheduled Check", "prompt": "Say ok", "scheduleKind": "daily", "runTime": "08:00", "enabled": False},
            timeout=10,
        ).json()
        self.assertEqual(sched["title"], "E2E Scheduled Check")

        # Memory create
        mem = httpx.post(f"{self.base}/api/memory", json={"content": "E2E test remembers RTX 5070"}, timeout=10).json()
        self.assertIn("RTX 5070", mem["content"])

        # Search
        res = httpx.get(f"{self.base}/api/search?q=E2E", timeout=10).json()
        self.assertGreaterEqual(len(res["projects"]), 1)
        self.assertGreaterEqual(len(res["artifacts"]), 1)
        self.assertGreaterEqual(len(res["scheduled"]), 1)

        # Cleanup test records
        httpx.delete(f"{self.base}/api/projects/{pid}", timeout=10)
        httpx.delete(f"{self.base}/api/artifacts/{art['id']}", timeout=10)
        httpx.delete(f"{self.base}/api/scheduled/{sched['id']}", timeout=10)
        httpx.delete(f"{self.base}/api/memory/{mem['id']}", timeout=10)

    def test_03_live_gguf_streaming_inference(self) -> None:
        models = httpx.get(f"{self.base}/api/models", timeout=15).json()["local"]
        tiny = next((m for m in models if m["backend"] == "gguf" and m["size_gb"] <= 2.5), None)
        if not tiny:
            self.skipTest("No small GGUF <= 2.5 GB available for live inference test")

        lr = httpx.post(f"{self.base}/api/models/load", json={"modelId": tiny["id"], "ctx": 4096, "mode": "auto"}, timeout=20)
        self.assertEqual(lr.status_code, 200)

        # Wait until ready
        deadline = time.time() + 90
        while time.time() < deadline:
            st = httpx.get(f"{self.base}/api/status", timeout=5).json()
            if st["state"] == "ready":
                break
            if st["state"] == "error":
                self.fail(f"Model load failed: {st['error']}")
            time.sleep(0.5)
        self.assertEqual(st["state"], "ready")

        # Stream a real completion
        collected = []
        with httpx.stream(
            "POST",
            f"{self.base}/api/chat",
            json={
                "messages": [{"role": "user", "content": "Reply with exactly the single word: KLOD_OK"}],
                "modelId": tiny["id"],
                "effort": "off",
                "webSearch": False,
                "codeExec": False,
                "incognito": True,
            },
            timeout=60.0,
        ) as resp:
            self.assertEqual(resp.status_code, 200)
            for line in resp.iter_lines():
                if line.startswith("data:") and "[DONE]" not in line:
                    collected.append(line)
        self.assertGreater(len(collected), 0)
        httpx.post(f"{self.base}/api/models/unload", timeout=10)

    def test_04_playwright_ui_visual_and_interactions(self) -> None:
        try:
            from playwright.sync_api import sync_playwright
        except Exception:
            self.skipTest("Playwright not installed")

        errors = []
        with sync_playwright() as p:
            browser = None
            for launch_kwargs in ({"headless": True}, {"channel": "msedge", "headless": True}, {"channel": "chrome", "headless": True}):
                try:
                    browser = p.chromium.launch(**launch_kwargs)
                    break
                except Exception:
                    continue
            if browser is None:
                self.skipTest("No Chromium/Edge executable available for Playwright")
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)

            page.goto(self.base, wait_until="networkidle")
            page.wait_for_selector("textarea")

            # Verify sidebar navigation items exist
            for label in ("New", "Search", "Projects", "Artifacts", "Scheduled", "Plugins", "Pinned", "Recents"):
                self.assertTrue(page.get_by_text(label, exact=False).first.is_visible(), f"Missing sidebar item: {label}")

            # Verify composer & sub-bar
            self.assertTrue(page.get_by_placeholder("How can I help you today?").is_visible())
            self.assertTrue(page.get_by_text("Project", exact=True).first.is_visible())

            # Click starburst to verify dynamic greeting changes
            h1_before = page.locator("h1").first.inner_text()
            page.locator("h1").first.locator("..").locator("button").first.click()
            h1_after = page.locator("h1").first.inner_text()
            self.assertNotEqual(h1_before, h1_after)

            # Save home screenshot in isolated temp home for verification
            shot_dir = Path(self._tmp_home.name)
            page.screenshot(path=str(shot_dir / "klod_home.png"))
            self.assertTrue((shot_dir / "klod_home.png").is_file())

            # Navigate through Scheduled, Plugins, Projects, Artifacts
            page.get_by_role("button", name="Scheduled").click()
            self.assertTrue(page.get_by_role("heading", name="Scheduled").is_visible())

            page.get_by_role("button", name="Plugins").click()
            self.assertTrue(page.get_by_role("heading", name="Plugins").is_visible())

            page.get_by_role("button", name="Projects").click()
            self.assertTrue(page.get_by_role("heading", name="Projects").is_visible())

            page.get_by_role("button", name="Artifacts").click()
            self.assertTrue(page.get_by_role("heading", name="Artifacts").is_visible())

            browser.close()
        self.assertEqual(errors, [], f"Browser console/page errors: {errors}")


if __name__ == "__main__":
    unittest.main()
