import { getCollectionMatches, getSource, listFragments } from "@/lib/corpus/catalog";
import { getSupabaseServer } from "@/lib/supabase";

/**
 * New cases that are in the repository but not in the database yet.
 *
 * Only a Vercel preview shows them, so a release can be checked on every page
 * before anything reaches the live database. The live site always gets an
 * empty list here, and so does a preview once the cases are published.
 */
export async function unpublishedCases() {
  if (process.env.VERCEL_ENV !== "preview") return [];
  const fragments = listFragments().filter((fragment) => Number(fragment.release) >= 7);
  if (fragments.length === 0) return [];
  const published = new Set<string>();
  const sb = getSupabaseServer();
  for (let start = 0; start < fragments.length; start += 100) {
    const ids = fragments.slice(start, start + 100).map((fragment) => fragment.caseId);
    const { data } = await sb.from("incidents").select("case_id").in("case_id", ids);
    for (const row of data ?? []) published.add(row.case_id);
  }
  return fragments
    .filter((fragment) => !published.has(fragment.caseId))
    .map((fragment) => {
      const source = fragment.sourceExternalId ? getSource(fragment.sourceExternalId) : null;
      return {
        id: fragment.caseId,
        slug: fragment.slug,
        case_id: fragment.caseId,
        title: fragment.title,
        summary: fragment.summary,
        raw_excerpt: fragment.rawExcerpt,
        occurred_at: fragment.occurredAt,
        occurred_at_text: fragment.occurredAtText,
        location_text: fragment.locationText,
        country: fragment.country,
        region: fragment.region,
        branch: fragment.branch,
        source_agency: source?.agency ?? null,
        resolution_status: fragment.resolutionStatus,
        sensor_types: fragment.sensorTypes,
        tranche_number: Number(fragment.release),
        lat: fragment.lat,
        lon: fragment.lon,
        image_url: null,
        video_url: null,
        cover_image_url: null,
        source_cover_image_url: source?.thumbnailUrl ?? null,
      };
    });
}

export type UnpublishedCase = Awaited<ReturnType<typeof unpublishedCases>>[number];

/** Dated cases first, newest at the top, the order the case lists use. */
export function byNewest(a: { occurred_at: string | null }, b: { occurred_at: string | null }): number {
  if (!a.occurred_at || !b.occurred_at) return a.occurred_at ? -1 : b.occurred_at ? 1 : 0;
  return b.occurred_at.localeCompare(a.occurred_at);
}

/** A collection as it will look once the new cases are published. */
export function withNewCases<T extends { occurred_at: string | null }>(
  slug: string,
  current: T[],
  unpublished: UnpublishedCase[],
): (T | UnpublishedCase)[] {
  const match = getCollectionMatches()[slug];
  if (!match || unpublished.length === 0) return current;
  // Collection rows show no release label, so the new cases go without one too.
  const added = unpublished
    .filter((row) => match.case_ids.includes(row.case_id))
    .map((row) => ({ ...row, tranche_number: 0 }));
  const merged: (T | UnpublishedCase)[] = [...current, ...added];
  if (match.newest_first) merged.sort(byNewest);
  return match.limit ? merged.slice(0, Math.max(match.limit, current.length)) : merged;
}
