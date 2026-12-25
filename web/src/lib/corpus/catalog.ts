import { readdirSync, readFileSync } from "fs";
import path from "path";
import type { CanonicalContext } from "@/lib/rag/types";

export type SourceRecord = {
  externalId: string | null;
  slug: string;
  identityKey: string;
  release: number;
  agency: string;
  type: string;
  title: string;
  description: string | null;
  originalUrl: string | null;
  sha256: string | null;
  byteSize: number | null;
  pageCount: number | null;
  classification: string | null;
  containsIncidents: boolean;
  acceptedFragmentCount: number;
  processingState: string;
  pairedSourceCount: number;
  catalogGeneratedAt: string | null;
  releaseDate: string | null;
  dvidsId: string | null;
  thumbnailUrl: string | null;
};

export type FragmentRecord = {
  caseId: string;
  slug: string;
  title: string;
  summary: string;
  rawExcerpt: string;
  occurredAt: string | null;
  occurredAtText: string | null;
  locationText: string | null;
  country: string | null;
  region: string | null;
  branch: string | null;
  resolutionStatus: string | null;
  resolutionNotes: string | null;
  sourceExternalId: string | null;
  sourceFilename: string | null;
  release: string | null;
  documentClass: string | null;
  reportingUnit: string | null;
  sensorTypes: string[];
  shapeDescription: string | null;
  sizeDescription: string | null;
  occurredAtPrecision: string | null;
  altitudeFeet: number | null;
  durationSeconds: number | null;
  lat: number | null;
  lon: number | null;
};

type CoverageRow = {
  external_id: string | null;
  identity_key: string;
  release: number;
  agency: string;
  type: string;
  title: string;
  classification: string | null;
  extract_or_source_only: string | null;
  accepted_incident_count: number;
  qa_bucket: string;
  paired_source_count: number;
};

type OfficialRow = {
  identity_key: string;
  external_id: string | null;
  title?: string;
  description?: string;
  original_url?: string;
  sha256?: string | null;
  byte_size?: number | null;
  release_date?: string;
  source_type?: string;
  agency?: string;
  thumbnail_url?: string | null;
  metadata?: { dvids_video_id?: string | number };
};

type Graph = {
  canonical_events: {
    event_id: string;
    label: string;
    member_case_ids: string[];
    source_roles: { filename: string; role: string }[];
  }[];
  event_series: { series_id: string; label: string; event_ids: string[] }[];
};

type Catalog = {
  generatedAt: string | null;
  sources: SourceRecord[];
  fragments: FragmentRecord[];
  events: Graph["canonical_events"];
  series: Graph["event_series"];
  caseToEvent: Map<string, Graph["canonical_events"][number]>;
  eventToSeries: Map<string, Graph["event_series"][number]>;
  sourceOnlyIds: Set<string>;
};

let cached: Catalog | null = null;

function repoRoot(): string {
  const cwd = process.cwd();
  if (cwd.endsWith(`${path.sep}web`)) return path.resolve(cwd, "..");
  return cwd;
}

function readJson<T>(rel: string): T {
  return JSON.parse(readFileSync(path.join(repoRoot(), rel), "utf8")) as T;
}

function readJsonOptional<T>(rel: string, fallback: T): T {
  try {
    return readJson<T>(rel);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return fallback;
    throw error;
  }
}

function listDirs(rel: string): string[] {
  try {
    return readdirSync(path.join(repoRoot(), rel));
  } catch {
    return [];
  }
}

/** A few links on the official list contain spaces. */
function webUrl(url: string | null | undefined): string | null {
  return url ? url.replace(/ /g, "%20") : null;
}

/** The newest official file list. Snapshot folders start with their date. */
function officialSnapshot(): string {
  const root = "pipeline/snapshots/pursue";
  const latest = listDirs(root).filter((name) => /^\d{4}-\d{2}-\d{2}-official$/.test(name)).sort().at(-1);
  return `${root}/${latest}/records.json`;
}

/** Releases 04 and later share one report layout: pipeline/reports/r4_local, r5_local, and so on. */
function localReleases(): number[] {
  return listDirs("pipeline/reports")
    .map((name) => Number(name.match(/^r(\d+)_local$/)?.[1] ?? 0))
    .filter((release) => release >= 4)
    .sort((a, b) => a - b);
}

const EXCLUDED_R3_SOURCES = new Set(["DOW-UAP-D088.pdf", "FBI-UAP-D013.pdf"]);

function externalIdFromFilename(filename: string | null): string | null {
  const match = (filename ?? "").match(/^([A-Z0-9]+-UAP-[A-Z0-9]+)/i);
  return match ? match[1].toUpperCase() : null;
}

function toFragment(row: Record<string, unknown>, release: string): FragmentRecord | null {
  const caseId = String(row.case_id ?? "");
  if (!caseId) return null;
  const sourceFilename = (row.source_filename as string | null) ?? null;
  const sourceExternalId =
    (row.source_external_id as string | null) ?? externalIdFromFilename(sourceFilename);
  return {
    caseId,
    slug: String(row.slug ?? caseId.toLowerCase()),
    title: String(row.title ?? caseId),
    summary: String(row.summary ?? ""),
    rawExcerpt: String(row.raw_excerpt ?? ""),
    occurredAt: (row.occurred_at as string | null) ?? null,
    occurredAtText: (row.occurred_at_text as string | null) ?? null,
    locationText: (row.location_text as string | null) ?? null,
    country: (row.country as string | null) ?? null,
    region: (row.region as string | null) ?? null,
    branch: (row.branch as string | null) ?? null,
    resolutionStatus: (row.resolution_status as string | null) ?? null,
    resolutionNotes: (row.resolution_notes as string | null) ?? null,
    sourceExternalId,
    sourceFilename,
    release: row.release != null ? String(row.release) : release,
    documentClass: (row.document_class as string | null) ?? null,
    reportingUnit: (row.reporting_unit as string | null) ?? null,
    sensorTypes: Array.isArray(row.sensor_types) ? row.sensor_types.map(String) : [],
    shapeDescription: (row.shape_description as string | null) ?? null,
    sizeDescription: (row.size_description as string | null) ?? null,
    occurredAtPrecision: (row.occurred_at_precision as string | null) ?? null,
    altitudeFeet: typeof row.altitude_feet === "number" ? row.altitude_feet : null,
    durationSeconds: typeof row.duration_seconds === "number" ? row.duration_seconds : null,
    lat: typeof row.lat === "number" ? row.lat : null,
    lon: typeof row.lon === "number" ? row.lon : null,
  };
}

function addFragments(
  byCase: Map<string, FragmentRecord>,
  rows: Record<string, unknown>[] | undefined,
  release: string,
  skip?: (row: Record<string, unknown>) => boolean,
) {
  for (const row of rows ?? []) {
    if (skip?.(row)) continue;
    const fragment = toFragment(row, release);
    if (!fragment || byCase.has(fragment.caseId)) continue;
    byCase.set(fragment.caseId, fragment);
  }
}

function loadFragments(): FragmentRecord[] {
  const byCase = new Map<string, FragmentRecord>();
  const smoke = readJsonOptional<{ validated_incidents?: Record<string, unknown>[] }>(
    "pipeline/reports/r2_smoke/extractions.json",
    {},
  );
  addFragments(byCase, smoke.validated_incidents, "02");

  const odni = readJsonOptional<{ validated?: Record<string, unknown>[]; filename?: string }>(
    "pipeline/reports/r2_complete/odni_extraction.json",
    {},
  );
  addFragments(
    byCase,
    (odni.validated ?? []).map((row) => ({
      ...row,
      source_filename: row.source_filename ?? odni.filename ?? "ODNI-UAP-D001.pdf",
    })),
    "02",
  );

  const r3 = readJsonOptional<{ validated_incidents?: Record<string, unknown>[] }>(
    "pipeline/reports/r3_full/extractions.json",
    {},
  );
  addFragments(byCase, r3.validated_incidents, "03", (row) =>
    EXCLUDED_R3_SOURCES.has(String(row.source_filename ?? "")),
  );

  const truncation = readJsonOptional<{ results?: { validated_incidents?: Record<string, unknown>[] }[] }>(
    "pipeline/reports/r3_truncation_fix/results.json",
    {},
  );
  for (const result of truncation.results ?? []) {
    addFragments(byCase, result.validated_incidents, "03");
  }

  for (const release of localReleases()) {
    const payload = readJsonOptional<{ validated_incidents?: Record<string, unknown>[] }>(
      `pipeline/reports/r${release}_local/extractions.json`,
      {},
    );
    addFragments(byCase, payload.validated_incidents, String(release).padStart(2, "0"));
  }
  return [...byCase.values()];
}

function loadChecksums(): Map<string, { sha256: string | null; byteSize: number | null }> {
  const files = [
    "pipeline/reports/r3_full/cache_manifest.json",
    ...localReleases().map((release) => `pipeline/reports/r${release}_local/cache_manifest.json`),
  ];
  const map = new Map<string, { sha256: string | null; byteSize: number | null }>();
  for (const file of files) {
    try {
      const payload = readJson<{ results?: { external_id?: string; sha256?: string; byte_size?: number }[] }>(file);
      for (const row of payload.results ?? []) {
        if (!row.external_id) continue;
        map.set(row.external_id, {
          sha256: row.sha256 ?? null,
          byteSize: row.byte_size ?? null,
        });
      }
    } catch {
      // A missing local cache manifest leaves checksums blank.
    }
  }
  return map;
}

function loadCatalog(): Catalog {
  if (cached) return cached;
  const coverage = readJsonOptional<{ generated_at?: string; records: CoverageRow[] }>(
    "pipeline/reports/corpus_qa/source_coverage.json",
    { records: [] },
  );
  const official = readJsonOptional<OfficialRow[]>(officialSnapshot(), []);
  const graph = readJsonOptional<Graph>("pipeline/reports/corpus_qa/linker/full_graph.json", {
    canonical_events: [],
    event_series: [],
  });
  // The official snapshot reuses an ID for the FBI PDF and image; type
  // distinguishes their metadata. Coverage gives the image a suffixed identity.
  const officialByIdentity = new Map(official.map((row) => [`${row.identity_key}:${row.source_type}`, row]));
  const checksums = loadChecksums();
  const fragments = loadFragments();

  const sources: SourceRecord[] = coverage.records.map((row) => {
    const meta = officialByIdentity.get(`${row.identity_key}:${row.type}`)
      ?? (row.external_id ? officialByIdentity.get(`pursue:${row.external_id}:${row.type}`) : undefined);
    const sum = row.external_id ? checksums.get(row.external_id) : undefined;
    return {
      externalId: row.external_id,
      // Preserve existing external-ID URLs and give anonymous files stable URLs.
      slug: row.identity_key.replace(/^pursue:/, "").replace(/:/g, "-"),
      identityKey: row.identity_key,
      release: row.release,
      agency: row.agency,
      type: row.type,
      title: row.title || meta?.title || row.identity_key,
      description: meta?.description ?? null,
      originalUrl: webUrl(meta?.original_url),
      sha256: sum?.sha256 ?? meta?.sha256 ?? null,
      byteSize: sum?.byteSize ?? meta?.byte_size ?? null,
      pageCount: null,
      classification: row.classification,
      containsIncidents: (row.accepted_incident_count ?? 0) > 0,
      acceptedFragmentCount: row.accepted_incident_count ?? 0,
      processingState: row.qa_bucket,
      pairedSourceCount: row.paired_source_count ?? 0,
      catalogGeneratedAt: coverage.generated_at ?? null,
      releaseDate: meta?.release_date ?? null,
      dvidsId: meta?.metadata?.dvids_video_id != null ? String(meta.metadata.dvids_video_id) : null,
      thumbnailUrl: webUrl(meta?.thumbnail_url),
    };
  });

  const caseToEvent = new Map<string, Graph["canonical_events"][number]>();
  for (const event of graph.canonical_events) {
    for (const caseId of event.member_case_ids ?? []) {
      caseToEvent.set(caseId.toUpperCase(), event);
    }
  }
  const eventToSeries = new Map<string, Graph["event_series"][number]>();
  for (const series of graph.event_series) {
    for (const eventId of series.event_ids ?? []) eventToSeries.set(eventId, series);
  }

  const sourceOnlyIds = new Set(
    sources
      .filter((source) => source.externalId && !source.containsIncidents)
      .map((source) => source.externalId!.toUpperCase()),
  );

  cached = {
    generatedAt: coverage.generated_at ?? null,
    sources,
    fragments,
    events: graph.canonical_events,
    series: graph.event_series,
    caseToEvent,
    eventToSeries,
    sourceOnlyIds,
  };
  return cached;
}

export function getCorpusStats() {
  const catalog = loadCatalog();
  const releases = new Set(catalog.sources.map((source) => source.release));
  const fragmentIds = new Set<string>();
  for (const event of catalog.events) {
    for (const caseId of event.member_case_ids ?? []) fragmentIds.add(caseId.toUpperCase());
  }
  return {
    officialRecords: catalog.sources.length,
    fragments: fragmentIds.size,
    canonicalEvents: catalog.events.length,
    releases: releases.size,
    eventSeries: catalog.series.length,
    seriesEventCounts: catalog.series.map((series) => ({
      seriesId: series.series_id,
      label: series.label,
      events: series.event_ids.length,
    })),
    audioRecords: catalog.sources.filter((source) => source.type === "audio").length,
    catalogGeneratedAt: catalog.generatedAt,
  };
}

export function listReleases() {
  const catalog = loadCatalog();
  const grouped = new Map<number, SourceRecord[]>();
  for (const source of catalog.sources) {
    const rows = grouped.get(source.release) ?? [];
    rows.push(source);
    grouped.set(source.release, rows);
  }
  return [...grouped.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([release, rows]) => ({
      release,
      label: `Release ${String(release).padStart(2, "0")}`,
      releasedOn: rows.find((row) => row.releaseDate)?.releaseDate ?? null,
      records: rows.length,
      pdfs: rows.filter((row) => row.type === "pdf").length,
      media: rows.filter((row) => row.type !== "pdf").length,
      agencies: [...new Set(rows.map((row) => row.agency))].sort(),
      states: [...new Set(rows.map((row) => row.processingState))].sort(),
      acceptedFragments: rows.reduce((sum, row) => sum + row.acceptedFragmentCount, 0),
    }));
}

export function getRelease(releaseNumber: number) {
  return listReleases().find((release) => release.release === releaseNumber) ?? null;
}

export function listSources(filters?: {
  release?: number;
  agency?: string;
  type?: string;
  documentClass?: string;
  state?: string;
}) {
  return loadCatalog().sources.filter((source) => {
    if (filters?.release && source.release !== filters.release) return false;
    if (filters?.agency && source.agency !== filters.agency) return false;
    if (filters?.type && source.type !== filters.type) return false;
    if (filters?.documentClass && source.classification !== filters.documentClass) return false;
    if (filters?.state && source.processingState !== filters.state) return false;
    return true;
  });
}

export function sourceFacets() {
  const sources = loadCatalog().sources;
  const uniq = (values: (string | null)[]) =>
    [...new Set(values.filter((value): value is string => Boolean(value)))].sort();
  return {
    agencies: uniq(sources.map((source) => source.agency)),
    types: uniq(sources.map((source) => source.type)),
    classes: uniq(sources.map((source) => source.classification)),
    states: uniq(sources.map((source) => source.processingState)),
    releases: [...new Set(sources.map((source) => source.release))].sort((a, b) => a - b),
  };
}

export function getSource(externalId: string): SourceRecord | null {
  const decoded = decodeURIComponent(externalId);
  return loadCatalog().sources.find((source) => source.slug === decoded) ?? null;
}

export function fragmentsForSource(slug: string): FragmentRecord[] {
  const source = getSource(slug);
  if (!source?.externalId || !source.containsIncidents) return [];
  return loadCatalog().fragments.filter((fragment) => fragment.sourceExternalId === source.externalId);
}

export function eventsForSource(slug: string) {
  const catalog = loadCatalog();
  const source = getSource(slug);
  if (!source?.externalId || !source.containsIncidents) return [];
  const needle = source.externalId.toLowerCase();
  return catalog.events
    .filter((event) =>
      (event.source_roles ?? []).some((role) => role.filename.toLowerCase().includes(needle)),
    )
    .map((event) => ({
      eventId: event.event_id,
      label: event.label,
      memberCaseIds: event.member_case_ids,
      roles: event.source_roles.filter((role) => role.filename.toLowerCase().includes(needle)),
      series: catalog.eventToSeries.get(event.event_id) ?? null,
    }));
}

export function getFragmentBySlug(slug: string): FragmentRecord | null {
  const catalog = loadCatalog();
  return (
    catalog.fragments.find((fragment) => fragment.slug === slug || fragment.caseId.toLowerCase() === slug.toLowerCase()) ??
    null
  );
}

/** Newest release first, like the video tab. */
export function listAudio(): SourceRecord[] {
  return loadCatalog()
    .sources.filter((source) => source.type === "audio")
    .sort((a, b) => b.release - a.release);
}

export function identityForCase(caseId: string): CanonicalContext | null {
  const catalog = loadCatalog();
  const event = catalog.caseToEvent.get(caseId.toUpperCase());
  if (!event) return null;
  const series = catalog.eventToSeries.get(event.event_id);
  return {
    eventId: event.event_id,
    eventLabel: event.label,
    memberCaseIds: event.member_case_ids,
    sourceRoles: event.source_roles ?? [],
    seriesId: series?.series_id,
    seriesLabel: series?.label,
    seriesEventCount: series?.event_ids.length,
  };
}

/** Corrected map points for older cases, by case id. Publishing writes them to the database. */
export function getPinFixes(): Record<string, { lat: number | null; lon: number | null }> {
  return readJsonOptional("pipeline/reports/corpus_qa/live_pin_fixes.json", {});
}

/** Which collections the newest cases fall into. Written by pipeline/release_import.py. */
export function getCollectionMatches(): Record<string, { case_ids: string[]; limit: number | null; newest_first: boolean }> {
  return readJsonOptional("pipeline/reports/corpus_qa/new_collection_cases.json", {});
}

export function sourceOnlyIds(): string[] {
  return [...loadCatalog().sourceOnlyIds];
}

export function listFragments(): FragmentRecord[] {
  return loadCatalog().fragments;
}

export function allCaseIds(): string[] {
  return loadCatalog().fragments.map((fragment) => fragment.caseId).filter(Boolean);
}

export function searchSources(question: string, limit = 6): SourceRecord[] {
  return rankByQuestion(question, loadCatalog().sources, (source) => [
    [source.title, 4],
    [source.externalId ?? "", 4],
    [source.agency, 2],
    [source.type, 1],
    [source.description ?? "", 2],
  ])
    .slice(0, limit)
    .map((row) => row.item);
}

/**
 * Order items by how well they match the words of a question.
 *
 * A word that few items contain counts for more, so "Tremonton" beats "film".
 * Items far behind the best match are dropped.
 */
export function rankByQuestion<T>(
  question: string,
  items: T[],
  fieldsOf: (item: T) => [text: string, weight: number][],
): { item: T; score: number }[] {
  const patterns = questionTokens(question).map((token) => new RegExp(`(?:^|[^a-z0-9])${token}`));
  if (patterns.length === 0 || items.length === 0) return [];
  const prepared = items.map((item) =>
    fieldsOf(item).map(([text, weight]) => [text.toLowerCase(), weight] as const),
  );
  const rarity = patterns.map((pattern) => {
    const found = prepared.filter((fields) => fields.some(([text]) => pattern.test(text))).length;
    return Math.log((items.length + 1) / (found + 1));
  });
  const scored = items
    .map((item, index) => {
      let score = 0;
      patterns.forEach((pattern, position) => {
        for (const [text, weight] of prepared[index]) {
          if (pattern.test(text)) score += weight * rarity[position];
        }
      });
      return { item, score };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score);
  const floor = (scored[0]?.score ?? 0) * 0.3;
  return scored.filter((row) => row.score >= floor);
}

/** Known Air Force investigation programs that live mainly in released files, not case titles. */
export function matchedPrograms(question: string): { phrase: string; short: string; label: string }[] {
  const hits: { phrase: string; short: string; label: string }[] = [];
  const text = question.toLowerCase();
  if (/\bproject\s+sign\b/.test(text) || (/\bsign\b/.test(text) && /\b(blue\s*book|grudge|before|after|project)\b/.test(text))) {
    hits.push({ phrase: "project sign", short: "sign", label: "Project Sign" });
  }
  if (/\bproject\s+grudge\b/.test(text) || /\bgrudge\b/.test(text)) {
    hits.push({ phrase: "project grudge", short: "grudge", label: "Project Grudge" });
  }
  if (/\bproject\s+blue\s*book\b/.test(text) || /\bblue\s*books?\b/.test(text) || /\bbluebook\b/.test(text)) {
    hits.push({ phrase: "project blue book", short: "blue book", label: "Project Blue Book" });
  }
  return hits;
}

export function searchProgramSources(question: string, limit = 8): SourceRecord[] {
  const programs = matchedPrograms(question);
  if (programs.length === 0) return [];
  const scored = loadCatalog().sources.map((source) => {
    const hay = [source.title, source.description ?? "", source.externalId].join(" ").toLowerCase();
    let score = 0;
    for (const program of programs) {
      if (hay.includes(program.phrase)) score += 20;
      else if (source.title.toLowerCase().includes(program.short)) score += 8;
    }
    return { source, score };
  });
  return scored
    .filter((row) => row.score > 0 && row.source.externalId)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((row) => row.source);
}

/** Place, year, agency, and case id outweigh a passing mention inside a quote. */
export function scoreLocalFragments(question: string): { fragment: FragmentRecord; score: number }[] {
  const catalog = loadCatalog();
  return rankByQuestion(question, catalog.fragments, (fragment) => [
    [fragment.locationText ?? "", 6],
    [fragment.occurredAt ?? "", 6],
    [fragment.caseId, 4],
    [fragment.branch ?? "", 4],
    [fragment.title, 4],
    [catalog.caseToEvent.get(fragment.caseId.toUpperCase())?.label ?? "", 3],
    [fragment.summary, 2],
    [fragment.rawExcerpt, 1],
  ]).map((row) => ({ fragment: row.item, score: row.score }));
}

const MONTHS = [
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
  "november", "december",
];

/** Search words. "July 1952" also becomes 1952-07, the way case dates are written. */
function questionTokens(question: string): string[] {
  const tokens = tokenize(question).map((token) =>
    token.length > 4 && token.endsWith("s") && !token.endsWith("ss") ? token.slice(0, -1) : token,
  );
  const dated = question.toLowerCase().match(new RegExp(`\\b(${MONTHS.join("|")})\\b[^0-9]*(?:\\d{1,2},?\\s+)?((?:19|20)\\d{2})\\b`));
  if (dated) tokens.push(`${dated[2]}-${String(MONTHS.indexOf(dated[1]) + 1).padStart(2, "0")}`);
  return [...new Set(tokens)];
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2 && !STOP.has(token));
}

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "what", "which", "about", "does", "did",
  "are", "was", "were", "have", "has", "into", "over", "under", "archive", "records", "record",
  "government", "contain", "contains", "any", "there", "they", "related", "sighting", "sightings",
  "incident", "incidents", "file", "files", "some", "when", "where", "who", "how", "why", "not",
  "but", "all", "can", "you", "near", "around", "happened", "happen", "investigate", "investigated",
  "investigation", "during", "after", "before", "tell", "more", "other", "others", "been", "has",
  "had", "his", "her", "its", "their", "them", "then", "than", "also", "say", "says", "said",
]);
