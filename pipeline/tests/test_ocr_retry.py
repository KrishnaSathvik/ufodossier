"""Second OCR try for empty pages: no network, no keys, no Tesseract."""

from __future__ import annotations

import json

import pytest

from pipeline import release_import as ri
from pipeline.extract import _parse_incident_json
from pipeline.local_ocr import apply_retries, came_back_empty, retry_is_readable
from pipeline.text_quality import score_page_text

REPORT = (
    "The object that I sighted appeared to be oval viewed from an edgewise position and otherwise round. "
    "Its color was a bright white with a bluish hue at times. No exhaust or vapor trail was apparent to me. "
    "It hovered in one spot and then slowly turned and displayed a reddish brown color. "
    "I sighted the object visually from the ground while on the flight line at the air base in California."
)


def page(number, category, reason):
    return {
        "page_number": number,
        "final_category": category,
        "native_quality": {"category": category, "reason": reason},
        "text_method": "native",
        "char_count": 0,
    }


@pytest.fixture
def doc(tmp_path):
    out = tmp_path / "DOC"
    out.mkdir()
    (out / "page-001.txt").write_text("Page one reads fine.\n")
    (out / "page-002.txt").write_text("")
    (out / "page-003.txt").write_text("")
    (out / "combined.txt").write_text("--- PAGE 1 ---\nPage one reads fine.\n\n--- PAGE 2 ---\n\n\n--- PAGE 3 ---\n\n")
    (out / "page_report.json").write_text(json.dumps({
        "stats": {"ocr_failed": 2, "ocr_succeeded": 0},
        "usable_text_chars": 0,
        "pages": [
            page(1, "native_good", "sufficient clean native text"),
            page(2, "ocr_failed", "ocr returned empty; keeping native"),
            page(3, "ocr_failed", "ocr returned empty; keeping native"),
        ],
    }))
    return out


def result(text, accepted):
    return {"accepted": accepted, "text": text, "confidence": 80.0, "words": 70, "category": "native_good"}


def test_only_empty_pages_change_and_garbled_text_is_not_kept(doc):
    gained = apply_retries(
        doc, {1: result("MUST NOT APPEAR", True), 2: result(REPORT, True), 3: result("GARBLED TEXT", False)}
    )
    assert gained == 1
    assert (doc / "page-001.txt").read_text() == "Page one reads fine.\n"
    everything = "".join(path.read_text() for path in doc.iterdir())
    assert "MUST NOT APPEAR" not in everything
    assert "GARBLED TEXT" not in everything
    assert (doc / "combined.txt").read_text() == (
        f"--- PAGE 1 ---\nPage one reads fine.\n\n--- PAGE 2 ---\n{REPORT}\n\n--- PAGE 3 ---\n\n"
    )
    pages = json.loads((doc / "page_report.json").read_text())["pages"]
    assert not any(came_back_empty(p) for p in pages), "a second run would try them again"
    assert [p["final_category"] for p in pages] == ["native_good", "native_good", "ocr_failed"]


def test_rejected_pages_leave_the_text_file_alone(doc):
    before = (doc / "combined.txt").read_bytes()
    assert apply_retries(doc, {2: result("GARBLED", False), 3: result("GARBLED", False)}) == 0
    assert (doc / "combined.txt").read_bytes() == before


def test_readable_needs_confidence_words_and_clean_text():
    good = score_page_text(1, REPORT)
    assert retry_is_readable(good, 80)
    assert not retry_is_readable(good, 74)
    assert not retry_is_readable(score_page_text(1, " ".join(REPORT.split()[:40])), 90)
    assert not retry_is_readable(score_page_text(1, "ee ~ | a oe .. >" * 60), 90)


def test_reopen_replaces_only_the_named_documents(tmp_path, monkeypatch):
    monkeypatch.setattr(ri, "REPORTS", tmp_path)
    path = tmp_path / "r9_local" / "extractions.json"
    path.parent.mkdir()
    rows = [{"source_filename": "A.pdf", "case_id": "1"}, {"source_filename": "B.pdf", "case_id": "2"}]
    path.write_text(json.dumps({
        "completed": ["A.pdf", "B.pdf"], "validated_incidents": rows,
        "rejected_incidents": rows, "evidence_insufficient_incidents": rows, "haiku_calls": 5,
    }))
    assert ri.reopen(9, {"A.pdf"}) == 1
    saved = json.loads(path.read_text())
    assert saved["completed"] == ["B.pdf"]
    assert all([r["case_id"] for r in saved[k]] == ["2"] for k in saved if k.endswith("incidents"))
    assert saved["haiku_calls"] == 5


def test_unreadable_pages_are_hidden_from_extraction(doc, monkeypatch):
    garbled = "o ob:;e;:rv.,. 'ion - roun ,.:...,u1 l. ' ,lllu tim0- 1 i;., :.rou.) cd, >in;! - r"
    (doc / "page-003.txt").write_text(garbled + "\n")
    (doc / "combined.txt").write_text(
        f"--- PAGE 1 ---\nPage one reads fine.\n\n--- PAGE 2 ---\n{REPORT}\n\n--- PAGE 3 ---\n{garbled}\n"
    )
    (doc / "page-002.txt").write_text(REPORT + "\n")  # rejected by OCR, but its own text layer is clear
    apply_retries(doc, {2: result("GARBLED", False), 3: result("GARBLED", False)})
    monkeypatch.setattr(ri, "ROOT", doc.parent)
    assert ri.unreadable_pages(doc) == [3]
    text = ri._quotable_text({"text_path": "DOC/combined.txt"})
    assert garbled not in text
    assert REPORT in text and "Page one reads fine." in text and "--- PAGE 3 ---" in text


def test_stray_backslashes_from_scans_do_not_lose_a_section():
    raw = r'[{"raw_excerpt": "Bl\ake saw a \"disc\"\nat 5\\6 \u00b0 \. C:\x"}]'
    parsed = _parse_incident_json(raw, "x.pdf")
    assert parsed == [{"raw_excerpt": 'Bl\\ake saw a "disc"\nat 5\\6 \u00b0 \\. C:\\x'}]
    assert _parse_incident_json('[{"a": 1 "b": 2}]', "x.pdf") is None
