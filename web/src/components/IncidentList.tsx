"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { IncidentRow } from "./IncidentRow";

const PAGE_SIZE = 30;

interface IncidentListProps {
  incidents: any[];
  showSearch?: boolean;
  paginated?: boolean;
}

export function IncidentList({ incidents, showSearch = false, paginated = false }: IncidentListProps) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const top = useRef<HTMLDivElement>(null);

  // The address keeps the reader's place, so coming back from a case lands on the same list.
  useEffect(() => {
    const saved = new URLSearchParams(window.location.search);
    const number = (key: string) => Math.max(1, Math.floor(Number(saved.get(key))) || 1);
    setQuery(saved.get("q") ?? "");
    setPage(number("page"));
    setVisible(Math.max(PAGE_SIZE, number("show")));
  }, []);

  function keepPlace(place: { q?: string; page?: number; show?: number }) {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(place)) {
      if (!value || (key === "page" && value === 1)) url.searchParams.delete(key);
      else url.searchParams.set(key, String(value));
    }
    window.history.replaceState(null, "", url);
  }

  function goToPage(next: number) {
    setPage(next);
    keepPlace({ page: next });
    top.current?.scrollIntoView({ block: "start" });
  }

  const filtered = useMemo(() => {
    // Every word has to appear, in any order and any field: "levelland texas 1957".
    const words = query.toLowerCase().split(/[\s,]+/).filter(Boolean);
    if (words.length === 0) return incidents;
    return incidents.filter((inc) => {
      const text = [
        inc.title, inc.location_text, inc.country, inc.branch, inc.source_agency,
        inc.case_id, inc.occurred_at, inc.occurred_at_text, inc.summary,
      ].join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [incidents, query]);

  if (incidents.length === 0) {
    return (
      <p className="py-12 text-center text-ink-faint">
        No incidents are listed yet.
      </p>
    );
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, totalPages);
  const shown = paginated
    ? filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)
    : filtered.slice(0, visible);
  const hasMore = !paginated && visible < filtered.length;

  return (
    <div ref={top} className="scroll-mt-32">
      {showSearch && (
        <div className="mb-6">
          <input
            type="text"
            placeholder="Search incidents by title, location, branch, agency..."
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); keepPlace({ q: e.target.value, page: 1 }); }}
            className="w-full px-4 py-2.5 bg-bg-elev border border-rule text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent transition-colors"
          />
        </div>
      )}

      {filtered.length === 0 ? (
        <p className="py-12 text-center text-ink-faint">
          No incidents match &ldquo;{query}&rdquo;
        </p>
      ) : (
        <>
          {shown.map((inc) => (
            <IncidentRow key={inc.id} incident={inc} />
          ))}

          {paginated ? (
            <div className="flex items-center justify-between pt-6">
              <span className="text-sm text-ink-faint">
                Page {current} of {totalPages} &middot; {filtered.length} incidents
              </span>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => goToPage(current - 1)}
                  disabled={current <= 1}
                  className="px-3 py-1.5 border border-rule text-sm font-medium hover:border-ink-faint transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  &larr; Prev
                </button>
                <button
                  onClick={() => goToPage(current + 1)}
                  disabled={current >= totalPages}
                  className="px-3 py-1.5 border border-rule text-sm font-medium hover:border-ink-faint transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  Next &rarr;
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between pt-6">
              <span className="text-sm text-ink-faint">
                Showing {shown.length} of {filtered.length}
              </span>
              {hasMore && (
                <button
                  onClick={() => { setVisible(visible + PAGE_SIZE); keepPlace({ show: visible + PAGE_SIZE }); }}
                  className="text-sm font-medium text-accent hover:text-accent-dim transition-colors"
                >
                  Show more &darr;
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
