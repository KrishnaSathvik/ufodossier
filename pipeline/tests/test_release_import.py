"""Release importer: no network, no keys, no production writes."""

from __future__ import annotations

import json
import sys
import types
from pathlib import Path

import pytest

from pipeline import release_import as ri
from pipeline.sources.base import clean_incident_date, release_number_for_date
from pipeline.sources.pursue import normalize_agency


@pytest.mark.parametrize(
    "raw, title, expected",
    [
        ("7/15/05", "Unresolved Radar Detection, North America, 2023", "2023"),
        ("5/10/05", "Air Intelligence Information Report, Iran, 1957", "1957"),
        ("7/12/05", "A real 1905 event", "7/12/05"),
        ("7/20/52", "Washington, D.C., 1952", "7/20/52"),
        ("June, 2026", "FD-302, 2026", "June, 2026"),
        ("", "Untitled", None),
    ],
)
def test_year_only_dates_are_restored(raw, title, expected):
    assert clean_incident_date(raw, title) == expected


def test_new_releases_and_agencies_are_known():
    assert [release_number_for_date(d) for d in ("10/23/26", "11/20/26", "12/11/26")] == [7, 8, 9]
    assert normalize_agency("Federal Aviation Administration")[0] == "FAA"
    assert normalize_agency("National Archives and Records Administration")[0] == "NARA"


def test_official_counts_match_war_gov():
    counts = {n: len(ri.release_records(n)) for n in range(1, 10)}
    assert counts == {1: 158, 2: 64, 3: 72, 4: 40, 5: 41, 6: 75, 7: 28, 8: 43, 9: 81}


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    """Copy the site files so the test never edits the committed ones."""
    graph = tmp_path / "corpus" / "linker" / "full_graph.json"
    graph.parent.mkdir(parents=True)
    graph.write_text(ri.GRAPH.read_text())
    cover = tmp_path / "corpus" / "source_coverage.json"
    cover.write_text(ri.COVERAGE.read_text())
    monkeypatch.setattr(ri, "GRAPH", graph)
    monkeypatch.setattr(ri, "COVERAGE", cover)
    monkeypatch.setattr(ri, "CORPUS", tmp_path / "corpus")
    monkeypatch.setattr(ri, "REPORTS", tmp_path)

    out = tmp_path / "r7_local"
    out.mkdir()

    def doc(eid, action, doc_class):
        return {
            "filename": f"{eid}.pdf",
            "external_id": eid,
            "extraction_action": action,
            "page_count": 3,
            "classification": {"document_class": doc_class, "contains_incidents": action == "extract"},
        }

    def case(eid, case_id, place, day):
        return {
            "case_id": case_id,
            "slug": case_id.lower(),
            "title": f"Light over {place}",
            "summary": "A light was reported.",
            "raw_excerpt": f"observer reported a stationary light over {place}",
            "occurred_at": day,
            "location_text": place,
            "resolution_status": "unresolved",
            "sensor_types": [],
            "source_filename": f"{eid}.pdf",
            "source_external_id": eid,
            "source_file_id": f"local:{eid}.pdf",
            "release": "07",
        }

    (out / "classifications.json").write_text(json.dumps({"results": [
        doc("DOW-UAP-D162", "extract", "incident_report"),
        doc("DOW-UAP-D163", "extract", "incident_report"),
        doc("DOW-UAP-D168", "source_only", "contract"),
    ]}))
    (out / "extractions.json").write_text(json.dumps({"completed": [], "validated_incidents": [
        case("DOW-UAP-D162", "1953-USAF-AAAAAA", "Gambell, Alaska", "1953-12-01"),
        case("DOW-UAP-D163", "1953-USAF-BBBBBB", "Hassleholm, Sweden", "1953-12-17"),
    ]}))
    (out / "cache_manifest.json").write_text(json.dumps({"errors": [], "results": [
        {"external_id": eid, "url": f"https://example.test/{eid}.pdf", "sha256": eid, "byte_size": 10}
        for eid in ("DOW-UAP-D162", "DOW-UAP-D163", "DOW-UAP-D168")
    ]}))
    return tmp_path


def test_link_appends_and_keeps_existing_ids(workspace):
    before = json.loads(ri.GRAPH.read_text())["canonical_events"]
    assert ri.link([7])["events"] == 2
    after = json.loads(ri.GRAPH.read_text())["canonical_events"]
    assert after[: len(before)] == before
    assert [e["event_id"] for e in after[len(before):]] == ["evt-0599", "evt-0600"]
    # A second run replaces its own rows instead of adding them twice.
    ri.link([7])
    assert len(json.loads(ri.GRAPH.read_text())["canonical_events"]) == len(after)


def test_coverage_only_changes_the_requested_release(workspace):
    before = [r for r in json.loads(ri.COVERAGE.read_text())["records"] if r["release"] != 7]
    states = ri.coverage([7])["by_state"]
    rows = json.loads(ri.COVERAGE.read_text())["records"]
    assert [r for r in rows if r["release"] != 7] == before
    assert states == {"pdf_processed": 2, "pdf_source_only": 1, "pdf_pending": 25}
    assert sum(r["accepted_incident_count"] for r in rows if r["release"] == 7) == 2


class FakeTable:
    def __init__(self, db, name):
        self.db, self.name, self.match, self.op, self.body = db, name, {}, "select", None

    def select(self, *_a, **_k):
        return self

    def insert(self, body):
        self.op, self.body = "insert", body
        return self

    def update(self, body):
        self.op, self.body = "update", body
        return self

    def eq(self, column, value):
        self.match[column] = value
        return self

    def limit(self, _n):
        return self

    def execute(self):
        rows = self.db.setdefault(self.name, [])
        if self.op == "insert":
            row = {"id": f"{self.name}-{len(rows)}", **self.body}
            rows.append(row)
            return types.SimpleNamespace(data=[row])
        hits = [r for r in rows if all(r.get(k) == v for k, v in self.match.items())]
        if self.op == "update":
            for row in hits:
                row.update(self.body)
        return types.SimpleNamespace(data=hits)


@pytest.fixture
def database(monkeypatch):
    db: dict[str, list[dict]] = {}
    fake = types.SimpleNamespace(table=lambda name: FakeTable(db, name))
    modules = {
        "pipeline.db": types.SimpleNamespace(get_supabase=lambda: fake),
        "pipeline.embed": types.SimpleNamespace(embed_batch=lambda texts: [[0.0, 1.0] for _ in texts]),
        "pipeline.geocode": types.SimpleNamespace(
            MIN_DELAY=0,
            confidence_from_importance=lambda _i: "med",
            geocode_location=lambda _t: {"lat": 1.0, "lon": 2.0, "importance": 0.4},
        ),
    }
    for name, module in modules.items():
        monkeypatch.setitem(sys.modules, name, module)
    return db


def test_loaded_cases_stay_hidden_until_published(workspace, database):
    first = ri.load(7)
    assert first == {"files": 3, "cases_added_hidden": 2, "already_there": 0}
    assert all(r["flagged"] and r["flag_reason"] == "staged_release_07" for r in database["incidents"])
    assert {r["status"] for r in database["source_records"]} == {"pending"}
    assert len(database["source_records"]) == 28
    assert not database["releases"][0]["is_public"]

    # Running it again adds nothing.
    assert ri.load(7)["cases_added_hidden"] == 0
    assert (len(database["incidents"]), len(database["source_files"])) == (2, 3)

    # An older duplicate that is flagged for another reason stays flagged.
    database["incidents"].append({"id": "old", "flagged": True, "flag_reason": "duplicate_excerpt"})
    assert ri.publish(7) == {"cases_now_public": 2}
    assert [r["flagged"] for r in database["incidents"]] == [False, False, True]
    assert {r["status"] for r in database["source_records"]} == {"active"}
