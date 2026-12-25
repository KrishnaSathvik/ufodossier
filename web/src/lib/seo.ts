import { listSources, type SourceRecord } from "@/lib/corpus/catalog";
import { releaseLabel } from "@/lib/labels";

/** Shortens text for a search result: whole sentences when they fit, otherwise whole words. */
export function searchText(text: string | null | undefined, max = 160): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const sentences = clean.slice(0, max + 1).match(/^.*(?<![A-Z]\.?)[.!?]["”’)]?(?=\s)/)?.[0] ?? "";
  if (sentences.length >= 80) return sentences;
  return `${clean.slice(0, max).replace(/\s+\S*$/, "").replace(/[\s,;:([{-]+$/, "")}…`;
}

// "U.S. Central Command submitted a report ... consisting of ten seconds of video" is mostly preamble.
const REPORT_PREAMBLE = /^The (.{5,80}?) submitted a report of an unidentified anomalous phenomenon(?: \(UAP\))? to the All-domain Anomaly Resolution Office \(AARO\) consisting of /;

// A capital before the period is an abbreviation (U.S., D.C.), not the end of a sentence.
const splitSentences = (text: string) => text.replace(/\s+/g, " ").split(/(?<=(?<!\b[A-Z])[.!?]["”’)]?)\s+(?=[A-Z“"])/);

let shared: Set<string> | null = null;

/** Sentences the government repeats across files, such as what a mission report is. */
function sharedSentences(): Set<string> {
  if (shared) return shared;
  const seen = new Map<string, number>();
  for (const source of listSources()) {
    for (const sentence of new Set(splitSentences(source.description ?? ""))) seen.set(sentence, (seen.get(sentence) ?? 0) + 1);
  }
  shared = new Set([...seen].filter(([, count]) => count > 2).map(([sentence]) => sentence));
  return shared;
}

/** What this file is about, without the wording it shares with other files. */
export function sourceSearchText(source: SourceRecord): string {
  const repeated = sharedSentences();
  const own = splitSentences(source.description ?? "").filter((sentence) => !repeated.has(sentence)).join(" ").replace(REPORT_PREAMBLE, "$1 report: ");
  if (own.length >= 60) return searchText(own);
  const kind = source.type === "pdf" ? "PDF" : source.type;
  return searchText(`${source.title}. Official ${kind} from ${source.agency} in PURSUE ${releaseLabel(source.release)}, with a link to the original.`, 200);
}
