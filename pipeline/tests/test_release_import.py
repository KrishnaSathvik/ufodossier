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
    # Start from the graph as Releases 1-6 left it, whatever has been imported since.
    site = json.loads(ri.GRAPH.read_text())
    for key in ("canonical_events", "event_members", "event_sources"):
        site[key] = [row for row in site[key] if ri._event_number(row["event_id"]) <= 598]
    graph.write_text(json.dumps(site))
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


@pytest.mark.parametrize(
    "text, expected",
    [("1987", [1987]), ("3 Jun, 62", [1962]), ("2000 hrs", []), ("1600 MST", []), ("Jan. 29", []), (None, [])],
)
def test_years_ignore_clock_times(text, expected):
    assert ri._years(text) == expected


def test_check_dates_lists_late_and_very_old_dates(workspace):
    path = workspace / "r7_local" / "extractions.json"
    payload = json.loads(path.read_text())
    first, second = payload["validated_incidents"]
    first.update(occurred_at="1962-06-03")
    second.update(occurred_at="1940-06-03")
    path.write_text(json.dumps(payload))
    assert [row["reason"] for row in ri.check_dates([7])] == [
        "later than the document", "long before the document",
    ]


def test_tried_file_counts_as_a_case_file_only_when_a_case_is_found(workspace):
    out = workspace / "r7_local"
    rows = json.loads((out / "classifications.json").read_text())
    for row, eid in zip(rows["results"], ("DOW-UAP-D158", "DOW-UAP-D181")):
        row["external_id"] = eid
    (out / "classifications.json").write_text(json.dumps(rows))
    payload = json.loads((out / "extractions.json").read_text())
    payload["validated_incidents"][0]["source_external_id"] = "DOW-UAP-D158"
    (out / "extractions.json").write_text(json.dumps(payload))
    ri.mark_tried(7)
    found = [r["classification"]["contains_incidents"] for r in json.loads((out / "classifications.json").read_text())["results"]]
    assert found[:2] == [True, False]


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


def test_nothing_is_public_until_the_last_row_is_in(workspace, database, monkeypatch):
    database["incidents"] = [{"id": "old", "flagged": True, "flag_reason": "duplicate_excerpt"}]
    ri._load(7)
    new = [r for r in database["incidents"] if r["id"] != "old"]
    assert len(new) == 2 and all(r["flagged"] and r["flag_reason"] == "loading_release_07" for r in new)
    assert {r["status"] for r in database["source_records"]} == {"pending"}
    assert not database["releases"][0]["is_public"]

    # Publishing finishes the job, and leaves nothing of the loading state behind.
    assert ri.publish(7) == {"cases_now_public": 2}
    assert [(r["flagged"], r["flag_reason"]) for r in new] == [(False, None)] * 2
    assert {r["status"] for r in database["source_records"]} == {"active"}
    assert database["releases"][0]["is_public"]
    # An older duplicate that is flagged for another reason stays flagged.
    assert database["incidents"][0]["flagged"]

    # Running it again adds nothing.
    counts = {name: len(rows) for name, rows in database.items()}
    ri.publish(7)
    assert {name: len(rows) for name, rows in database.items()} == counts


def test_prepare_never_opens_the_database(workspace, monkeypatch):
    def refuse():
        raise AssertionError("prepare opened the database")

    monkeypatch.setitem(sys.modules, "pipeline.db", types.SimpleNamespace(get_supabase=refuse))
    monkeypatch.setitem(sys.modules, "pipeline.geocode", types.SimpleNamespace(
        MIN_DELAY=0,
        confidence_from_importance=lambda _i: "med",
        geocode_location=lambda name: {"lat": 63.8, "lon": -171.7, "importance": 0.4} if "Alaska" in name else None,
    ))
    monkeypatch.setitem(sys.modules, "pipeline.section_router", types.SimpleNamespace(select_chunks=lambda *_a, **_k: ([], [])))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(ri, "fetch", lambda _r: {"ok": 3, "err": 0})
    monkeypatch.setattr(ri, "classify", lambda _r: {})
    monkeypatch.setattr(ri, "_to_extract", lambda _r: [])
    monkeypatch.setattr(ri, "extract", lambda _r: {})
    assert ri.prepare([7], 5) == 0

    cases = json.loads((workspace / "r7_local" / "extractions.json").read_text())["validated_incidents"]
    assert [c.get("lat") for c in cases] == [63.8, None]
    groups = json.loads((workspace / "corpus" / "new_collection_cases.json").read_text())
    assert groups["unresolved"]["case_ids"] == ["1953-USAF-AAAAAA", "1953-USAF-BBBBBB"]
    assert groups["unresolved"]["limit"] == 25
    assert groups["cases-resolved"]["case_ids"] == []


def test_collection_rules_match_like_the_database():
    row = {"branch": "NASA", "source_filename": "x/Apollo_11.pdf", "sensor_types": ["radar", "visual"], "occurred_at": "1952-07-20"}
    assert ri._matches(row, "source_filename", "ilike", "%apollo%")
    assert not ri._matches(row, "source_filename", "ilike", "apollo%")
    assert ri._matches(row, "sensor_types", "cs", ["radar"])
    assert not ri._matches(row, "sensor_types", "cs", ["infrared"])
    assert ri._matches(row, "occurred_at", "gte", "1947-01-01")
    assert not ri._matches(row, "country", "eq", "US")


def test_reviewed_fixes_correct_places_and_dates(workspace, monkeypatch, tmp_path):
    fixes = tmp_path / "fixes.json"
    fixes.write_text(json.dumps({
        "places": {"Washington area": {"lat": 38.9, "lon": -77.0, "why": "D.C."}, "front yard": None},
        "cases": {"1962-USAF-1": {"case_id": "1952-USAF-1", "occurred_at": "1952-06-03"}},
    }))
    monkeypatch.setattr(ri, "FIXES", fixes)
    path = workspace / "r7_local" / "extractions.json"
    payload = json.loads(path.read_text())
    payload["validated_incidents"] = [
        {"case_id": "1962-USAF-1", "location_text": "Washington area", "country": "USA", "lat": 8.6, "lon": -13.2, "place_checked": True},
        {"case_id": "B", "location_text": "front yard", "lat": -8.0, "lon": 112.6, "place_checked": True},
    ]
    path.write_text(json.dumps(payload))
    ri.fix(7)
    ri.fix(7)  # a second run changes nothing
    first, second = json.loads(path.read_text())["validated_incidents"]
    assert (first["case_id"], first["occurred_at"], first["country"]) == ("1952-USAF-1", "1952-06-03", "United States")
    assert (first["lat"], first["lon"]) == (38.9, -77.0)
    assert second["lat"] is None


def test_a_place_with_the_same_name_somewhere_else_is_not_used():
    hit = {"display_name": "Manassas, Virginia, United States"}
    assert ri._believable({"region": "Virginia"}, hit, "low")
    assert not ri._believable({"region": "California"}, hit, "high")
    assert not ri._believable({"region": None}, hit, "low")


def test_reviewed_fixes_drop_and_join_cases(workspace, monkeypatch, tmp_path):
    fixes = tmp_path / "fixes.json"
    fixes.write_text(json.dumps({
        "places": {},
        "cases": {"UNDATED-1": {"case_id": "1952-1", "resolution_status": "unresolved"}},
        "drop": {"LETTER": "no sighting in the quote"},
        "same_sighting": [["1952-1", "1952-2"]],
    }))
    monkeypatch.setattr(ri, "FIXES", fixes)
    path = workspace / "r7_local" / "extractions.json"
    payload = json.loads(path.read_text())
    payload["validated_incidents"] = [
        {"case_id": "1952-1", "resolution_status": "identified"},  # renamed by an earlier run
        {"case_id": "LETTER"},
    ]
    path.write_text(json.dumps(payload))
    assert ri.fix(7)["dropped"] == 1
    assert json.loads(path.read_text())["validated_incidents"] == [
        {"case_id": "1952-1", "resolution_status": "unresolved", "country": None}
    ]

    events = {
        "canonical_events": [
            {"event_id": "a", "member_case_ids": ["1952-1"], "notes": []},
            {"event_id": "b", "member_case_ids": ["1952-2"], "notes": []},
        ],
        "event_members": [{"event_id": "a", "case_id": "1952-1"}, {"event_id": "b", "case_id": "1952-2"}],
        "event_sources": [],
    }
    ri._join_reviewed(events)
    assert [e["member_case_ids"] for e in events["canonical_events"]] == [["1952-1", "1952-2"]]
    assert {m["event_id"] for m in events["event_members"]} == {"a"}


def test_older_map_points_are_corrected(workspace, database):
    (workspace / "corpus" / "live_pin_fixes.json").write_text(json.dumps({
        "A": {"lat": 1.5, "lon": 2.5, "why": ""}, "B": {"lat": None, "lon": None, "why": ""},
    }))
    database["incidents"] = [{"case_id": c, "lat": 9.0, "lon": 9.0} for c in ("A", "B", "C")]
    assert ri.fix_live_pins() == 2
    assert [r["lat"] for r in database["incidents"]] == [1.5, None, 9.0]


def test_older_dates_are_corrected(workspace, database):
    (workspace / "corpus" / "live_text_fixes.json").write_text(json.dumps({
        "A": {"title": "July 20, 1952", "occurred_at": "1952-07-20", "why": ""},
    }))
    database["incidents"] = [{"case_id": c, "title": "old", "occurred_at": None} for c in ("A", "B")]
    assert ri.fix_live_dates() == 1
    assert database["incidents"][0] == {"case_id": "A", "title": "July 20, 1952", "occurred_at": "1952-07-20"}
    assert database["incidents"][1]["title"] == "old"
