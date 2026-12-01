"""Local document text extraction (PDF, DOCX, XLSX, PPTX, CSV, text/code) + chunk RAG."""
from __future__ import annotations

import io
import math
from pathlib import Path
import re
import xml.etree.ElementTree as ET
import zipfile


def extract_document_text(filename: str, raw_bytes: bytes) -> str:
    ext = Path(filename).suffix.lower()
    if ext == ".pdf":
        return _extract_pdf(raw_bytes)
    if ext == ".docx":
        return _extract_docx(raw_bytes)
    if ext in (".xlsx", ".xlsm"):
        return _extract_xlsx(raw_bytes)
    if ext == ".pptx":
        return _extract_pptx(raw_bytes)
    try:
        return raw_bytes.decode("utf-8")
    except UnicodeDecodeError:
        return raw_bytes.decode("latin-1", errors="replace")


def _extract_pdf(raw_bytes: bytes) -> str:
    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(raw_bytes))
        pages = []
        for idx, page in enumerate(reader.pages, start=1):
            txt = (page.extract_text() or "").strip()
            if txt:
                pages.append(f"[Page {idx}]\n{txt}")
        return "\n\n".join(pages) if pages else "(No extractable text found in PDF; may be scanned images.)"
    except Exception as exc:
        return f"(PDF extraction error: {exc})"


def _extract_docx(raw_bytes: bytes) -> str:
    try:
        import docx
        doc = docx.Document(io.BytesIO(raw_bytes))
        parts = [p.text for p in doc.paragraphs if p.text.strip()]
        for tbl in doc.tables:
            for row in tbl.rows:
                parts.append(" | ".join(cell.text.strip() for cell in row.cells))
        return "\n".join(parts)
    except Exception:
        pass
    # Pure stdlib XML fallback
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            xml_bytes = zf.read("word/document.xml")
        root = ET.fromstring(xml_bytes)
        lines = []
        for p in root.iter():
            if p.tag.endswith("}p"):
                texts = [t.text for t in p.iter() if t.tag.endswith("}t") and t.text]
                if texts:
                    lines.append("".join(texts))
        return "\n".join(lines)
    except Exception as exc:
        return f"(DOCX extraction error: {exc})"


def _extract_xlsx(raw_bytes: bytes) -> str:
    try:
        import openpyxl
        wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
        out = []
        for name in wb.sheetnames:
            ws = wb[name]
            out.append(f"## Sheet: {name}")
            for row in ws.iter_rows(values_only=True):
                vals = ["" if v is None else str(v) for v in row]
                if any(vals):
                    out.append(" | ".join(vals))
        return "\n".join(out)
    except Exception:
        pass
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            shared = []
            if "xl/sharedStrings.xml" in zf.namelist():
                sroot = ET.fromstring(zf.read("xl/sharedStrings.xml"))
                for si in sroot:
                    shared.append("".join(t.text or "" for t in si.iter() if t.tag.endswith("}t")))
            sheets = sorted(n for n in zf.namelist() if re.match(r"xl/worksheets/sheet\d+\.xml$", n))
            out = []
            for sname in sheets:
                out.append(f"## {Path(sname).stem}")
                root = ET.fromstring(zf.read(sname))
                for row in root.iter():
                    if row.tag.endswith("}row"):
                        cells = []
                        for c in row:
                            if not c.tag.endswith("}c"):
                                continue
                            ctype = c.attrib.get("t")
                            v_el = next((ch for ch in c if ch.tag.endswith("}v")), None)
                            val = v_el.text if v_el is not None and v_el.text else ""
                            if ctype == "s" and val.isdigit() and int(val) < len(shared):
                                val = shared[int(val)]
                            cells.append(val)
                        if any(cells):
                            out.append(" | ".join(cells))
            return "\n".join(out)
    except Exception as exc:
        return f"(XLSX extraction error: {exc})"


def _extract_pptx(raw_bytes: bytes) -> str:
    try:
        import pptx
        prs = pptx.Presentation(io.BytesIO(raw_bytes))
        out = []
        for idx, slide in enumerate(prs.slides, start=1):
            texts = []
            for shape in slide.shapes:
                if hasattr(shape, "text") and shape.text.strip():
                    texts.append(shape.text.strip())
            if texts:
                out.append(f"[Slide {idx}]\n" + "\n".join(texts))
        return "\n\n".join(out)
    except Exception:
        pass
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            slides = sorted(
                (n for n in zf.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n)),
                key=lambda x: int(re.search(r"(\d+)", x).group(1)),  # type: ignore[union-attr]
            )
            out = []
            for idx, s in enumerate(slides, start=1):
                root = ET.fromstring(zf.read(s))
                texts = [t.text for t in root.iter() if t.tag.endswith("}t") and t.text]
                if texts:
                    out.append(f"[Slide {idx}]\n" + " ".join(texts))
            return "\n\n".join(out)
    except Exception as exc:
        return f"(PPTX extraction error: {exc})"


def select_relevant_passages(docs: list[dict], query: str, char_budget: int = 16000) -> list[dict]:
    """Select full docs if small, or top BM25-scored chunks per document when docs exceed budget."""
    total_chars = sum(len(d.get("textContent", "")) for d in docs)
    if total_chars <= char_budget:
        return [{"filename": d["filename"], "excerpt": d.get("textContent", ""), "truncated": False} for d in docs]

    q_terms = [w for w in re.findall(r"[a-z0-9_]{2,}", query.lower())]
    chunks: list[tuple[float, str, str]] = []
    chunk_size = 1400
    overlap = 200
    for d in docs:
        txt = d.get("textContent", "")
        if not txt:
            continue
        for start in range(0, len(txt), chunk_size - overlap):
            seg = txt[start:start + chunk_size]
            low = seg.lower()
            score = sum(math.log1p(low.count(term)) for term in q_terms) if q_terms else (1.0 / (1.0 + start / 1000.0))
            chunks.append((score, d["filename"], seg))

    chunks.sort(key=lambda item: item[0], reverse=True)
    used = 0
    by_file: dict[str, list[str]] = {}
    for _, fname, seg in chunks:
        if used + len(seg) > char_budget and by_file:
            break
        by_file.setdefault(fname, []).append(seg)
        used += len(seg)

    return [
        {"filename": fname, "excerpt": "\n...\n".join(segs), "truncated": True}
        for fname, segs in by_file.items()
    ]
