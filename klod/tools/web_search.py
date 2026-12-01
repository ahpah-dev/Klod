"""Zero-API-key local Web Search & Page Reader for Klod Research & Citations."""
from __future__ import annotations

import html
import re
from urllib.parse import parse_qs, unquote, urlparse

import httpx

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def _clean_html(raw: str) -> str:
    txt = re.sub(r"<script\b[^>]*>.*?</script>", " ", raw, flags=re.S | re.I)
    txt = re.sub(r"<style\b[^>]*>.*?</style>", " ", txt, flags=re.S | re.I)
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = html.unescape(txt)
    return re.sub(r"\s+", " ", txt).strip()


def web_search(query: str, max_results: int = 5) -> list[dict]:
    """Search the web via DuckDuckGo HTML endpoint with clean fallback to Wikipedia API."""
    results: list[dict] = []
    try:
        with httpx.Client(timeout=12.0, follow_redirects=True, headers={"User-Agent": UA}) as client:
            resp = client.post("https://html.duckduckgo.com/html/", data={"q": query})
            if resp.status_code == 200:
                blocks = re.findall(
                    r'<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>.*?(?:<a[^>]+class="result__snippet"[^>]*>(.*?)</a>|<div[^>]+class="result__snippet"[^>]*>(.*?)</div>)',
                    resp.text,
                    flags=re.S | re.I,
                )
                for href, title_raw, snip_a, snip_b in blocks:
                    url = html.unescape(href)
                    if "duckduckgo.com/l/?" in url:
                        qs = parse_qs(urlparse(url).query)
                        if "uddg" in qs:
                            url = unquote(qs["uddg"][0])
                    if not url.startswith("http"):
                        continue
                    results.append({
                        "title": _clean_html(title_raw),
                        "url": url,
                        "snippet": _clean_html(snip_a or snip_b or ""),
                    })
                    if len(results) >= max_results:
                        break
    except Exception:
        pass

    if not results:
        try:
            with httpx.Client(timeout=10.0, headers={"User-Agent": "Klod/1.0"}) as client:
                r = client.get(
                    "https://en.wikipedia.org/w/api.php",
                    params={"action": "query", "list": "search", "srsearch": query, "format": "json", "srlimit": max_results},
                )
                if r.status_code == 200:
                    for item in (r.json().get("query") or {}).get("search") or []:
                        title = item.get("title", "")
                        results.append({
                            "title": title,
                            "url": f"https://en.wikipedia.org/wiki/{title.replace(' ', '_')}",
                            "snippet": _clean_html(item.get("snippet", "")),
                        })
        except Exception:
            pass

    return results[:max_results]


def fetch_url_text(url: str, max_chars: int = 8000) -> dict:
    """Fetch a public HTTP/HTTPS web page and extract clean readable text."""
    if not url.startswith(("http://", "https://")):
        return {"url": url, "error": "Only http:// and https:// URLs are supported."}
    try:
        with httpx.Client(timeout=15.0, follow_redirects=True, headers={"User-Agent": UA}) as client:
            r = client.get(url)
            ctype = r.headers.get("content-type", "")
            raw = r.text
            title_m = re.search(r"<title[^>]*>(.*?)</title>", raw, flags=re.S | re.I)
            title = _clean_html(title_m.group(1)) if title_m else url
            body = raw if "text/plain" in ctype or "application/json" in ctype else _clean_html(raw)
            return {
                "url": str(r.url),
                "status": r.status_code,
                "title": title,
                "content": body[:max_chars],
                "truncated": len(body) > max_chars,
            }
    except Exception as exc:
        return {"url": url, "error": str(exc)}
