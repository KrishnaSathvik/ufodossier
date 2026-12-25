"""
Import one or more PURSUE releases, end to end.

This is the R4-R6 process with the release number as an argument, so a new
release no longer needs its own runner. The parts that decide what counts as a
case are the frozen ones: classifier, page router, Haiku extraction, quote
check, evidence check and Linker V1.

  python -m pipeline.release_import prepare --releases 7 8 9
      Download the PDFs, read them, extract and check cases, place them on the
      map, link them, and update the JSON the site reads. This only writes files
      on this computer (.cache and pipeline/reports). It never opens the
      database, so the live site cannot change. Safe to run again: finished downloads, OCR and
      extractions are reused. Commit and push the files, and the Vercel preview
      of the branch shows the new cases.

  python -m pipeline.release_import retry-empty --releases 7 8 9
      Try OCR once more on pages that came back empty. Run prepare afterwards:
      it reads the documents that gained text again and replaces their cases.

  python -m pipeline.release_import fix --releases 7 8 9
      Apply the corrections in pipeline/reviewed_fixes.json to the saved cases
      and rebuild the links and collections. prepare does this too.

  python -m pipeline.release_import publish --releases 7 8 9
      Copy the approved cases to Supabase, make them public and correct the older
      map points and dates listed in corpus_qa/live_*_fixes.json. Run it once,
      after the branch is on main. Rows stay flagged until the last one is in,
      so a stop halfway shows nothing.

Keys come from pipeline/.env, as before.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOTS = ROOT / "pipeline" / "snapshots" / "pursue"
REPORTS = ROOT / "pipeline" / "reports"
CORPUS = REPORTS / "corpus_qa"
COVERAGE = CORPUS / "source_coverage.json"
GRAPH = CORPUS / "linker" / "full_graph.json"

CALL_COST = 0.02  # USD, the conservative per-call figure used for R3-R6
DEFAULT_MAX_USD = 5.0
FIRST_RELEASE = 7  # Releases 1-6 were loaded by their own runners

# Columns the incidents table accepts from an extracted case.
INCIDENT_COLUMNS = (
    "case_id", "slug", "source_page", "occurred_at", "occurred_at_precision",
    "occurred_at_text", "location_text", "country", "region", "branch",
    "reporting_unit", "sensor_types", "duration_seconds", "altitude_feet",
    "shape_description", "size_description", "title", "summary", "raw_excerpt",
    "resolution_status", "resolution_notes", "extracted_at",
    "extraction_model", "extraction_version", "lat", "lon", "geocode_method",
    "geocode_confidence",
)


def loading_reason(release: int) -> str:
    """Marks rows of a release that is still being copied to the database."""
    return f"loading_release_{release:02d}"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _load_env() -> None:
    env_path = Path(__file__).parent / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text().splitlines():
        if "=" in line and not line.strip().startswith("#"):
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def _read(path: Path) -> Any:
    return json.loads(path.read_text())


def _write(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, default=str) + "\n")


def report_dir(release: int) -> Path:
    return REPORTS / f"r{release}_local"


def cache_dir(release: int) -> Path:
    return ROOT / ".cache" / "files" / "pursue" / f"r{release}"


def latest_snapshot() -> Path:
    found = sorted(SNAPSHOTS.glob("*-official/records.json"))
    if not found:
        raise FileNotFoundError(f"no official snapshot under {SNAPSHOTS}")
    return found[-1]


def official_records() -> list[dict[str, Any]]:
    return _read(latest_snapshot())


def release_records(release: int) -> list[dict[str, Any]]:
    rows = [row for row in official_records() if row["release_number"] == release]
    if not rows:
        raise SystemExit(f"Release {release:02d} is not in {latest_snapshot().parent.name}.")
    return rows


def pdf_records(release: int) -> list[dict[str, Any]]:
    return [r for r in release_records(release) if r["source_type"] == "pdf" and r["external_id"]]


# --------------------------------------------------------------------------
# prepare
# --------------------------------------------------------------------------


def fetch(release: int) -> dict[str, Any]:
    from pipeline.cache_local_pdfs import cache_one
    from pipeline.sources.http import OfficialSourceClient

    client = OfficialSourceClient()
    results, errors = [], []
    for rec in pdf_records(release):
        # The official list has spaces in some links.
        url = (rec["original_url"] or "").replace(" ", "%20")
        try:
            results.append(
                cache_one(
                    client,
                    {"external_id": rec["external_id"], "title": rec["title"], "url": url},
                    cache_dir(release),
                )
            )
        except Exception as exc:  # noqa: BLE001
            logger.error("download failed: %s (%s)", rec["external_id"], exc)
            errors.append({"external_id": rec["external_id"], "url": url, "error": str(exc)})
    for row in results:
        row.pop("path", None)
    manifest = {
        "generated_at": _now(),
        "release": release,
        "ok": len(results),
        "err": len(errors),
        "total_bytes": sum(row.get("byte_size") or 0 for row in results),
        "results": results,
        "errors": errors,
    }
    _write(report_dir(release) / "cache_manifest.json", manifest)
    return manifest


# Files the rules did not send to extraction, and a later read of the text found
# sighting reports in.
REVIEWED_AS_CASES = {
    "DOW-UAP-D160": "Air Intelligence Information Report on radar returns seen in French Morocco, 16 December 1953",
    "DOW-UAP-D203": "Air Intelligence Information Report on two sightings near Upland, California, September 1957",
    "DOW-UAP-D213": "Project 10073 record and interviews on sightings at Glendale and La Jolla, 17 June 1949",
    "DOW-UAP-D214": "Air Force flying discs file, 1952, with sighting reports among its letters",
    "DOW-UAP-D265": "Blue Book file on the July 1952 Washington sightings, with signed witness statements",
}

# Files no rule could place ("non-incident until reviewed"). Extraction reads
# them anyway, and finding no case is a normal result. Their class stays as it was.
TRY_FOR_CASES = {
    f"DOW-UAP-D{number}"
    for number in (
        158, 165, 181, 231, 233, 235, 236, 237, 238, 239, 241, 242, 243, 245, 246, 252, 255, 256, 257, 262,
    )
} | {"NARA-UAP-D002"}

LONG_BEFORE_YEARS = 5


def classify(release: int) -> dict[str, Any]:
    from pipeline.local_readiness import run_stage_a

    report = run_stage_a(cache_dir(release), report_dir(release), reuse_ocr=True)
    reviewed = [row for row in report["results"] if row["external_id"] in REVIEWED_AS_CASES]
    for row in reviewed:
        row["extraction_action"] = "extract"
        row["classification"].update(
            document_class="historical_case_file",
            contains_incidents=True,
            confidence="high",
            reason=REVIEWED_AS_CASES[row["external_id"]],
            method="reviewed",
        )
    tried = [row for row in report["results"] if row["external_id"] in TRY_FOR_CASES]
    for row in tried:
        row["extraction_action"] = "extract"
    if reviewed or tried:
        for action in ("extract", "source_only"):
            report[f"{action}_count"] = sum(r["extraction_action"] == action for r in report["results"])
        _write(report_dir(release) / "classifications.json", report)
    return report


def _text_file(row: dict[str, Any]) -> Path | None:
    """The saved text of a document. The recorded path is from the computer that read it."""
    if not row.get("text_path"):
        return None
    path = ROOT / row["text_path"]
    if not path.is_file() and "/pipeline/reports/" in row["text_path"]:
        path = REPORTS / row["text_path"].split("/pipeline/reports/", 1)[1]
    return path if path.is_file() else None


def _text_for(row: dict[str, Any]) -> str:
    path = _text_file(row)
    return path.read_text() if path else ""


def unreadable_pages(doc_dir: Path) -> list[int]:
    """Pages that failed both OCR tries and whose own text layer is garbled or missing."""
    from pipeline.text_quality import score_page_text

    bad = []
    for page in _read(doc_dir / "page_report.json")["pages"]:
        if (page.get("retry") or {}).get("accepted") is not False:
            continue
        number = page["page_number"]
        # A soft hyphen only marks a line break. It does not make a page garbled.
        text = re.sub("\u00ad\\s*", "", (doc_dir / f"page-{number:03d}.txt").read_text())
        if score_page_text(number, text).category != "native_good":
            bad.append(number)
    return bad


def _quotable_text(row: dict[str, Any]) -> str:
    """The document text without its unreadable pages, so no case can quote them."""
    text = _text_for(row)
    if not text:
        return text
    doc_dir = _text_file(row).parent
    if not (doc_dir / "page_report.json").is_file():
        return text
    for number in unreadable_pages(doc_dir):
        text = re.sub(
            rf"(^--- PAGE {number} ---\n).*?(?=^--- PAGE \d+ ---$|\Z)", r"\1\n", text, flags=re.M | re.S
        )
    return text


def _to_extract(release: int) -> list[dict[str, Any]]:
    """Classified documents that hold cases and have not been extracted yet."""
    out = report_dir(release)
    done: set[str] = set()
    if (out / "extractions.json").exists():
        done = set(_read(out / "extractions.json").get("completed") or [])
    rows = _read(out / "classifications.json")["results"]
    return [r for r in rows if r["extraction_action"] == "extract" and r["filename"] not in done]


def estimate(releases: list[int]) -> dict[str, Any]:
    from pipeline.section_router import select_chunks

    documents = sections = 0
    for release in releases:
        for row in _to_extract(release):
            _, chunks = select_chunks(_quotable_text(row), strategy="auto")
            documents += 1
            sections += len(chunks)
    return {
        "documents": documents,
        "haiku_calls": sections,
        "estimated_usd": round(sections * CALL_COST, 2),
    }


def extract(release: int) -> dict[str, Any]:
    from pipeline.extract import JSON_STATS, reset_json_stats
    from pipeline.smoke_r2_extract import extract_local, reset_chunk_plan

    out = report_dir(release)
    path = out / "extractions.json"
    payload = (
        _read(path)
        if path.exists()
        else {
            "release": f"{release:02d}",
            "completed": [],
            "validated_incidents": [],
            "rejected_incidents": [],
            "evidence_insufficient_incidents": [],
            "haiku_calls": 0,
        }
    )
    for row in _to_extract(release):
        reset_json_stats()
        reset_chunk_plan()
        stub = {
            "filename": row["filename"],
            "agency": row.get("agency"),
            "file_type": "pdf",
            "id": f"local:{row['filename']}",
        }
        accepted, rejected, insufficient = extract_local(stub, _quotable_text(row))
        for inc in accepted:
            inc["source_external_id"] = row.get("external_id")
            inc["document_class"] = row["classification"]["document_class"]
            inc["release"] = f"{release:02d}"
        payload["validated_incidents"].extend(accepted)
        payload["rejected_incidents"].extend(rejected)
        payload["evidence_insufficient_incidents"].extend(insufficient)
        payload["completed"].append(row["filename"])
        payload["haiku_calls"] += JSON_STATS.get("haiku_calls") or 0
        payload["generated_at"] = _now()
        # Save after every document so a stop never pays for the same one twice.
        _write(path, payload)
        logger.info(
            "%s: %d cases kept, %d failed the quote check, %d too thin",
            row["filename"], len(accepted), len(rejected), len(insufficient),
        )
    if not path.exists():
        _write(path, payload)
    return payload


def mark_tried(release: int) -> None:
    """Say which of the TRY_FOR_CASES files turned out to hold cases."""
    path = report_dir(release) / "classifications.json"
    report = _read(path)
    found = {
        inc["source_external_id"]
        for inc in _read(report_dir(release) / "extractions.json")["validated_incidents"]
    }
    for row in report["results"]:
        if row["external_id"] in TRY_FOR_CASES:
            row["classification"]["contains_incidents"] = row["external_id"] in found
    _write(path, report)


def _years(text: str | None) -> list[int]:
    """Years written in a date. Clock times such as "2000 hrs" and "1950 MST" do not count."""
    text = text or ""
    full = re.findall(r"(?<!\d)(1[89]\d\d|20[0-2]\d)(?![\d(])(?!\s*(?:hrs?|hours|[A-Z]{1,3})\b)", text)
    short = re.findall(r"\d{1,2}[ -]*[A-Za-z]{3,9}[ .,'-]+(\d\d)(?!\d)", text)
    return [int(year) for year in full] or [1900 + int(year) for year in short if int(year) > 26]


def check_dates(releases: list[int]) -> list[dict[str, Any]]:
    """
    List cases dated later than their document, or long before it. Nothing is changed.

    An old date can be right: a 2009 report may retell a sighting from 1968.
    """
    documents = {r["external_id"]: r for release in releases for r in pdf_records(release)}
    odd = []
    for release in releases:
        for inc in _read(report_dir(release) / "extractions.json")["validated_incidents"]:
            document = documents[inc["source_external_id"]]
            hint = document["incident_date_hint"] or ""
            written = _years(document["title"].replace("_", " ")) + _years(hint)
            short = re.fullmatch(r"\d+/\d+/(\d\d)", hint)
            if short:
                written.append(int(short[1]) + (1900 if int(short[1]) > 26 else 2000))
            day = inc.get("occurred_at")
            years = [int(day[:4])] if day else _years(inc.get("occurred_at_text"))
            if not written or not years:
                continue
            if max(years) > max(written):
                reason = "later than the document"
            elif min(years) <= min(written) - LONG_BEFORE_YEARS:
                reason = "long before the document"
            else:
                continue
            odd.append(
                {
                    "case_id": inc["case_id"],
                    "source_external_id": inc["source_external_id"],
                    "title": inc["title"],
                    "occurred_at": day,
                    "occurred_at_text": inc.get("occurred_at_text"),
                    "document_years": sorted(set(written)),
                    "reason": reason,
                }
            )
    name = "_".join(f"r{release}" for release in releases)
    _write(CORPUS / f"date_review_{name}.json", odd)
    return odd


def reopen(release: int, filenames: set[str]) -> int:
    """
    Forget the saved cases of these documents, so prepare reads them again.

    The old cases go before the new ones arrive, so none can appear twice. The
    call count stays, because those calls were paid for.
    """
    path = report_dir(release) / "extractions.json"
    if not path.exists():
        return 0
    payload = _read(path)
    before = len(payload["validated_incidents"])
    for key in ("validated_incidents", "rejected_incidents", "evidence_insufficient_incidents"):
        payload[key] = [row for row in payload[key] if row["source_filename"] not in filenames]
    payload["completed"] = [name for name in payload["completed"] if name not in filenames]
    _write(path, payload)
    return before - len(payload["validated_incidents"])


def _retry_page(job: tuple[Path, int]) -> dict[str, Any]:
    from pipeline.local_ocr import retry_empty_page

    return retry_empty_page(job[0], job[1] - 1)


def retry_empty(release: int) -> dict[str, Any]:
    """Second OCR try for pages that came back empty. Documents that gain text are reopened."""
    from concurrent.futures import ProcessPoolExecutor

    from pipeline.local_ocr import apply_retries, came_back_empty

    os.environ["OMP_THREAD_LIMIT"] = "1"  # one core per worker
    jobs: list[tuple[Path, int]] = []
    for path in sorted((report_dir(release) / "ocr").glob("*/page_report.json")):
        pdf = cache_dir(release) / f"{path.parent.name}.pdf"
        jobs += [(pdf, page["page_number"]) for page in _read(path)["pages"] if came_back_empty(page)]
    found: dict[str, dict[int, dict[str, Any]]] = {}
    with ProcessPoolExecutor(max(1, min(8, (os.cpu_count() or 2) - 2))) as pool:
        for (pdf, page), result in zip(jobs, pool.map(_retry_page, jobs)):
            found.setdefault(pdf.stem, {})[page] = result
    changed = {f"{name}.pdf" for name, pages in found.items() if any(p["accepted"] for p in pages.values())}
    dropped = reopen(release, changed)
    gained = sum(apply_retries(report_dir(release) / "ocr" / name, pages) for name, pages in found.items())
    return {"tried": len(jobs), "read": gained, "documents": sorted(changed), "old_cases_removed": dropped}


def _event_number(event_id: str) -> int:
    match = re.fullmatch(r"evt-(\d+)", event_id)
    return int(match.group(1)) if match else 0


def _linker_catalog() -> dict[str, dict[str, Any]]:
    """Same shape as linker.run_v1.load_catalog, read from the committed snapshot."""
    catalog: dict[str, dict[str, Any]] = {}
    for rec in official_records():
        if not rec["external_id"] or rec["external_id"] in catalog and rec["source_type"] != "pdf":
            continue
        meta = rec.get("metadata") or {}
        catalog[rec["external_id"]] = {
            "title": rec["title"] or "",
            "type": (rec["source_type"] or "").upper(),
            "pdf_pairing": meta.get("pdf_pairing") or "",
            "incident_location": rec["incident_location_hint"] or "",
            "incident_date": rec["incident_date_hint"] or "",
            "description": rec["description"] or "",
            "agency": rec["agency_raw"] or "",
        }
    return catalog


def _join_reviewed(payload: dict[str, Any]) -> None:
    """Put cases that a person found to be one sighting under one event."""
    for case_ids in _read(FIXES).get("same_sighting", []):
        events = [e for e in payload["canonical_events"] if set(case_ids) & set(e["member_case_ids"])]
        if len(events) < 2:
            continue
        first, others = events[0], {event["event_id"] for event in events[1:]}
        first["member_case_ids"] = [case for event in events for case in event["member_case_ids"]]
        first["notes"] = [*first["notes"], "joined after review: statements about one sighting"]
        payload["canonical_events"] = [e for e in payload["canonical_events"] if e["event_id"] not in others]
        for key in ("event_members", "event_sources"):
            for row in payload[key]:
                if row["event_id"] in others:
                    row["event_id"] = first["event_id"]


def link(releases: list[int]) -> dict[str, Any]:
    """
    Run Linker V1 over the new releases and add the result to the site graph.

    Existing events keep their ids. Places that overlap across files are saved
    for review, never merged, which is the rule R1-R6 followed.
    """
    from pipeline.linker.candidate_generation import generate_candidates
    from pipeline.linker.relationship_rules import apply_rules

    incidents: list[dict[str, Any]] = []
    classifications: list[dict[str, Any]] = []
    for release in releases:
        incidents += _read(report_dir(release) / "extractions.json")["validated_incidents"]
        classifications += _read(report_dir(release) / "classifications.json")["results"]
    texts = {
        row["filename"]: _text_for(row)
        for row in classifications
        if not (row.get("classification") or {}).get("contains_incidents")
    }
    catalog = _linker_catalog()
    candidates = generate_candidates(
        incidents=incidents, classifications=classifications, catalog=catalog, texts=texts
    )
    payload = apply_rules(
        incidents=incidents,
        classifications=classifications,
        catalog=catalog,
        candidates=candidates,
        texts=texts,
    )
    _join_reviewed(payload)

    graph = _read(GRAPH)
    new_files = {row["filename"] for row in classifications}
    replaced = {
        member["event_id"] for member in graph["event_members"] if member["source_filename"] in new_files
    }
    for key in ("canonical_events", "event_members", "event_sources"):
        graph[key] = [row for row in graph[key] if row["event_id"] not in replaced]

    start = max((_event_number(e["event_id"]) for e in graph["canonical_events"]), default=0)
    renamed = {
        event["event_id"]: f"evt-{start + index:04d}"
        for index, event in enumerate(payload["canonical_events"], start=1)
    }
    for key in ("canonical_events", "event_members", "event_sources"):
        for row in payload[key]:
            row["event_id"] = renamed[row["event_id"]]
            graph[key].append(row)
    _write(GRAPH, graph)

    review = [d for d in payload["decisions"] if d["status"] in {"review_supported", "needs_review"}]
    for row in review:
        row["left"] = renamed.get(row["left"], row["left"])
        row["right"] = renamed.get(row["right"], row["right"])
    name = "_".join(f"r{release}" for release in releases)
    _write(CORPUS / "linker" / f"review_{name}.json", review)
    return {"events": len(payload["canonical_events"]), "for_review": len(review)}


def _pairings(rec: dict[str, Any]) -> int:
    meta = rec.get("metadata") or {}
    raw = f"{meta.get('pdf_pairing') or ''}|{meta.get('video_pairing') or ''}"
    return len([part for part in raw.split("|") if part.strip()])


def coverage(releases: list[int]) -> dict[str, Any]:
    """Update the per-file list behind /sources, /releases, /audio and Ask."""
    payload = _read(COVERAGE)
    rows = [row for row in payload["records"] if row["release"] not in releases]
    for release in releases:
        out = report_dir(release)
        classified = {}
        if (out / "classifications.json").exists():
            classified = {r["external_id"]: r for r in _read(out / "classifications.json")["results"]}
        accepted: Counter[str] = Counter()
        if (out / "extractions.json").exists():
            accepted.update(
                i["source_external_id"] for i in _read(out / "extractions.json")["validated_incidents"]
            )
        failed: set[str] = set()
        if (out / "cache_manifest.json").exists():
            failed = {e["external_id"] for e in _read(out / "cache_manifest.json")["errors"]}
        for rec in release_records(release):
            kind, eid = rec["source_type"], rec["external_id"]
            media = kind in {"image", "video", "audio"}
            row = classified.get(eid) if kind == "pdf" else None
            action = (row or {}).get("extraction_action")
            if media:
                bucket = f"{kind}_metadata_only"
            elif action == "extract":
                bucket = "pdf_processed"
            elif action == "source_only":
                bucket = "pdf_source_only"
            elif eid in failed:
                bucket = "unrecoverable"
            else:
                bucket = "pdf_pending"
            rows.append(
                {
                    "provider": rec["provider"],
                    "release": release,
                    "external_id": eid,
                    "identity_key": rec["identity_key"],
                    "agency": rec["agency"],
                    "type": kind,
                    "status": rec["status"],
                    "title": rec["title"],
                    "classification": ((row or {}).get("classification") or {}).get("document_class"),
                    "extract_or_source_only": "metadata_only" if media else action or "unprocessed",
                    "accepted_incident_count": accepted[eid] if kind == "pdf" else 0,
                    "media_only": media,
                    "paired_source_count": _pairings(rec),
                    "qa_bucket": bucket,
                }
            )
    payload["generated_at"] = _now()
    payload["records"] = rows
    _write(COVERAGE, payload)
    return {"files": len(rows), "by_state": dict(Counter(r["qa_bucket"] for r in rows if r["release"] in releases))}


def prepare(releases: list[int], max_usd: float) -> int:
    if not os.environ.get("ANTHROPIC_API_KEY"):
        raise SystemExit("ANTHROPIC_API_KEY is missing from pipeline/.env.")
    failed = 0
    for release in releases:
        got = fetch(release)
        failed += got["err"]
        print(f"Release {release:02d}: {got['ok']} PDFs ready, {got['err']} failed")
        classify(release)
    cost = estimate(releases)
    print(f"To extract: {cost['documents']} documents, about ${cost['estimated_usd']:.2f}")
    if cost["estimated_usd"] > max_usd:
        print(f"Stopped: that is over the ${max_usd:.2f} limit. Nothing was spent.")
        return 2
    for release in releases:
        extract(release)
        print(f"Release {release:02d}: {place(release)}")
        mark_tried(release)
    print("Dates to check:", len(check_dates(releases)))
    print("Collections:", collections())
    print("Linked:", link(releases))
    print("Site list:", coverage(releases))
    if failed:
        print(f"{failed} PDFs did not download. Run the same command again to retry them.")
    return 1 if failed else 0


# Reviewed corrections. "places": points the lookup got wrong (null means no point
# worth showing). "cases": wrong dates, names and labels. "drop": cases whose quote
# describes no sighting. "same_sighting": cases that are one event.
FIXES = Path(__file__).with_name("reviewed_fixes.json")
COUNTRIES = {"USA": "United States", "UNITED STATES": "United States", "U.S.": "United States", "US": "United States"}


def fix(release: int) -> dict[str, int]:
    """Apply the reviewed corrections to the saved cases. Uses no network and no database."""
    path = report_dir(release) / "extractions.json"
    payload = _read(path)
    fixes = _read(FIXES)
    # A correction can change the case id, and it still has to apply on the next run.
    corrections = {**fixes["cases"], **{c["case_id"]: c for c in fixes["cases"].values() if "case_id" in c}}
    dropped = fixes.get("drop", {})
    kept = [inc for inc in payload["validated_incidents"] if inc["case_id"] not in dropped]
    changed = {"cases": 0, "places": 0, "dropped": len(payload["validated_incidents"]) - len(kept)}
    payload["validated_incidents"] = kept
    for inc in payload["validated_incidents"]:
        inc["country"] = COUNTRIES.get(inc.get("country"), inc.get("country"))
        if inc["case_id"] in corrections:
            inc.update(corrections[inc["case_id"]])
            changed["cases"] += 1
        name = (inc.get("location_text") or "").strip()
        if name in fixes["places"]:
            point = fixes["places"][name]
            inc["lat"], inc["lon"] = (point["lat"], point["lon"]) if point else (None, None)
            inc["geocode_method"] = "manual" if point else None
            inc["geocode_confidence"] = "med" if point else None
            inc["place_checked"] = True
            changed["places"] += 1
    _write(path, payload)
    return changed


def _believable(inc: dict[str, Any], hit: dict[str, Any], confidence: str) -> bool:
    """
    False when the lookup found some other place with the same name.

    The result has to be in the state the case names. With no state to check, a
    weak match is not used: "front yard" and "W72" both find a place somewhere.
    """
    region = (inc.get("region") or "").strip()
    if region:
        return region.lower() in hit.get("display_name", "").lower()
    return confidence != "low"


def place(release: int) -> dict[str, int]:
    """Add map points to the new cases. Each place name is looked up once."""
    from pipeline.geocode import MIN_DELAY, confidence_from_importance, geocode_location

    fix(release)
    path = report_dir(release) / "extractions.json"
    payload = _read(path)
    found: dict[str, dict | None] = {}
    for inc in payload["validated_incidents"]:
        name = (inc.get("location_text") or "").strip()
        if inc.get("place_checked") or not name:
            continue
        if name not in found:
            found[name] = geocode_location(name)
            time.sleep(MIN_DELAY)
        hit = found[name]
        confidence = confidence_from_importance(hit["importance"]) if hit else None
        if hit and _believable(inc, hit, confidence):
            inc["lat"], inc["lon"] = hit["lat"], hit["lon"]
            inc["geocode_method"] = "nominatim"
            inc["geocode_confidence"] = confidence
        inc["place_checked"] = True
    _write(path, payload)
    cases = payload["validated_incidents"]
    return {"cases": len(cases), "on_map": sum(1 for inc in cases if inc.get("lat") is not None)}


def _matches(row: dict[str, Any], column: str, op: str, value: Any) -> bool:
    """The few PostgREST filters that seed_collections.COLLECTIONS uses."""
    have = row.get(column)
    if have is None:
        return False
    if op == "eq":
        return str(have) == str(value)
    if op == "ilike":
        pattern = ".*".join(re.escape(part) for part in str(value).split("%"))
        return re.fullmatch(pattern, str(have), re.IGNORECASE | re.DOTALL) is not None
    if op == "gte":
        return str(have) >= value
    if op == "lte":
        return str(have) <= value
    if op == "cs":
        return set(value) <= set(have)
    raise ValueError(f"filter {op} is not supported")


def collections() -> dict[str, int]:
    """
    Say which collections the new cases belong to, by the seeding rules.

    The preview reads this. On publish, seed_collections decides again from
    the database with the same rules.
    """
    from pipeline.seed_collections import COLLECTIONS

    agencies = {row["external_id"]: row["agency"] for row in official_records() if row["source_type"] == "pdf"}
    rows = [
        {**inc, "source_agency": agencies.get(inc["source_external_id"])}
        for path in sorted(REPORTS.glob("r*_local/extractions.json"))
        if int(re.search(r"r(\d+)_local", str(path)).group(1)) >= FIRST_RELEASE
        for inc in _read(path)["validated_incidents"]
    ]
    out = {}
    for spec in COLLECTIONS:
        query = spec["query"]
        if query.get("case_ids"):
            hits = [row for row in rows if row["case_id"] in query["case_ids"]]
        elif "or_filters" in query:
            rules = [rule.split(".", 2) for rule in query["or_filters"].split(",")]
            hits = [row for row in rows if any(_matches(row, *rule) for rule in rules)]
        else:
            hits = [row for row in rows if all(_matches(row, *rule) for rule in query.get("filters", []))]
        out[spec["slug"]] = {
            "case_ids": [row["case_id"] for row in hits],
            "limit": query.get("limit"),
            "newest_first": "order" in query,
        }
    _write(CORPUS / "new_collection_cases.json", out)
    return {slug: len(row["case_ids"]) for slug, row in out.items() if row["case_ids"]}


# --------------------------------------------------------------------------
# publish
# --------------------------------------------------------------------------


def _one(sb: Any, table: str, columns: str = "*", **match: Any) -> dict[str, Any] | None:
    query = sb.table(table).select(columns)
    for column, value in match.items():
        query = query.eq(column, value)
    rows = query.limit(1).execute().data or []
    return rows[0] if rows else None


def _release_row(sb: Any, release: int) -> str:
    row = _one(sb, "releases", "id", tranche_number=release)
    if row:
        return row["id"]
    records = release_records(release)
    row = {
        "tranche_number": release,
        "captured_at": _now(),
        "released_at": records[0]["release_date"],
        "file_count": len(records),
        "provider": "pursue",
        "release_label": f"Release {release:02d}",
        "is_public": False,
    }
    return sb.table("releases").insert(row).execute().data[0]["id"]


def _source_records(sb: Any, release: int, classified: dict[str, dict]) -> dict[str, str]:
    """Insert missing registry rows as pending. Rows that exist are not touched."""
    ids: dict[str, str] = {}
    for rec in release_records(release):
        existing = _one(sb, "source_records", "id", provider="pursue", identity_key=rec["identity_key"])
        if existing:
            ids[rec["identity_key"]] = existing["id"]
            continue
        clf = (classified.get(rec["external_id"]) or {}).get("classification") or {}
        row = {
            **rec,
            "status": "pending",
            "document_class": clf.get("document_class"),
            "contains_incidents": clf.get("contains_incidents"),
        }
        ids[rec["identity_key"]] = sb.table("source_records").insert(row).execute().data[0]["id"]
    return ids


def _embed(texts: list[str]) -> list[list[float]]:
    """Small batches, because a Voyage account without billing takes 10,000 tokens a minute."""
    from pipeline.embed import embed_batch

    vectors: list[list[float]] = []
    batch: list[str] = []
    for text in texts:
        if batch and sum(map(len, batch)) + len(text) > 24_000:
            vectors += embed_batch(batch)
            batch = []
        batch.append(text)
    return vectors + (embed_batch(batch) if batch else [])


def _load(release: int) -> dict[str, int]:
    """Copy one release to Supabase. Everything stays hidden: cases flagged, files pending."""
    from pipeline.db import get_supabase

    out = report_dir(release)
    classified = {r["external_id"]: r for r in _read(out / "classifications.json")["results"]}
    downloads = {r["external_id"]: r for r in _read(out / "cache_manifest.json")["results"]}
    incidents = _read(out / "extractions.json")["validated_incidents"]

    sb = get_supabase()
    release_id = _release_row(sb, release)
    record_ids = _source_records(sb, release, classified)

    files: dict[str, str] = {}
    by_id = {r["external_id"]: r for r in pdf_records(release)}
    for eid, got in downloads.items():
        existing = _one(sb, "source_files", "id", url=got["url"])
        if existing:
            files[eid] = existing["id"]
            continue
        rec = by_id[eid]
        row = {
            "release_id": release_id,
            "url": got["url"],
            "filename": f"{eid}.pdf",
            "file_type": "pdf",
            "agency": rec["agency"],
            "released_at": rec["release_date"],
            "sha256": got["sha256"],
            "byte_size": got["byte_size"],
            "page_count": (classified.get(eid) or {}).get("page_count"),
            "processed_at": _now(),
            "source_record_id": record_ids[rec["identity_key"]],
        }
        files[eid] = sb.table("source_files").insert(row).execute().data[0]["id"]

    pending = [i for i in incidents if not _one(sb, "incidents", "id", case_id=i["case_id"])]
    vectors = _embed([f"{i['title']}\n{i['summary']}\n{i['raw_excerpt']}" for i in pending])
    for inc, vector in zip(pending, vectors):
        eid = inc["source_external_id"]
        row = {key: inc[key] for key in INCIDENT_COLUMNS if inc.get(key) is not None}
        row["source_file_id"] = files[eid]
        row["embedding"] = "[" + ",".join(str(x) for x in vector) + "]"
        row["flagged"] = True
        row["flag_reason"] = loading_reason(release)
        saved = sb.table("incidents").insert(row).execute().data[0]
        sb.table("incident_sources").insert(
            {
                "incident_id": saved["id"],
                "source_record_id": record_ids[by_id[eid]["identity_key"]],
                "source_file_id": files[eid],
                "role": "primary",
            }
        ).execute()
    return {"files": len(files), "cases_copied": len(pending), "already_there": len(incidents) - len(pending)}


def publish(release: int) -> dict[str, int]:
    from pipeline.db import get_supabase

    print(f"Release {release:02d}: {_load(release)}")
    sb = get_supabase()
    shown = (
        sb.table("incidents")
        .update({"flagged": False, "flag_reason": None})
        .eq("flag_reason", loading_reason(release))
        .execute()
    )
    sb.table("source_records").update({"status": "active"}).eq("release_number", release).eq(
        "status", "pending"
    ).execute()
    sb.table("releases").update({"is_public": True, "incident_count": len(shown.data or [])}).eq(
        "tranche_number", release
    ).execute()
    return {"cases_now_public": len(shown.data or [])}


def fix_live_pins() -> int:
    """Correct the map points of older cases that landed on a wrong place of the same name."""
    from pipeline.db import get_supabase

    sb = get_supabase()
    done = 0
    for case_id, point in _read(CORPUS / "live_pin_fixes.json").items():
        change = {
            "lat": point["lat"],
            "lon": point["lon"],
            "geocode_method": None if point["lat"] is None else "manual",
            "geocode_confidence": None if point["lat"] is None else "med",
        }
        done += len(sb.table("incidents").update(change).eq("case_id", case_id).execute().data or [])
    return done


def fix_live_dates() -> int:
    """Correct the title and date of older cases that were given the wrong year."""
    from pipeline.db import get_supabase

    sb = get_supabase()
    done = 0
    for case_id, fix in _read(CORPUS / "live_text_fixes.json").items():
        change = {key: value for key, value in fix.items() if key != "why"}
        done += len(sb.table("incidents").update(change).eq("case_id", case_id).execute().data or [])
    return done


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Import PURSUE releases")
    parser.add_argument("command", choices=["prepare", "retry-empty", "fix", "coverage", "publish"])
    parser.add_argument("--releases", type=int, nargs="+", required=True)
    parser.add_argument("--max-usd", type=float, default=DEFAULT_MAX_USD)
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    _load_env()

    releases = sorted(set(args.releases))
    if releases[0] < FIRST_RELEASE:
        raise SystemExit(f"Releases before {FIRST_RELEASE:02d} are already loaded.")

    if args.command == "prepare":
        return prepare(releases, args.max_usd)
    if args.command == "retry-empty":
        for release in releases:
            print(f"Release {release:02d}: {retry_empty(release)}")
        return 0
    if args.command == "fix":
        for release in releases:
            print(f"Release {release:02d}: {fix(release)}")
            mark_tried(release)
        print("Collections:", collections())
        print("Linked:", link(releases))
        print("Site list:", coverage(releases))
        return 0
    if args.command == "coverage":
        print(coverage(releases))
        return 0
    for release in releases:
        print(f"Release {release:02d}: {publish(release)}")
    print("Older map points corrected:", fix_live_pins())
    print("Older dates corrected:", fix_live_dates())
    from pipeline.seed_collections import seed

    seed()
    return 0


if __name__ == "__main__":
    sys.exit(main())
