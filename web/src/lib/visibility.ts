/**
 * Case files a visitor may see.
 *
 * Flagged rows stay out: duplicate excerpts, and new releases that are loaded
 * but not approved yet (flag_reason "staged_release_07" and so on). Only a
 * Vercel preview also shows the unapproved ones, so they can be checked first.
 */
type Filterable = {
  eq(column: string, value: unknown): unknown;
  or(filters: string): unknown;
};

export function visibleOnly<Q>(query: Q): Q {
  const filterable = query as unknown as Filterable;
  return (
    process.env.VERCEL_ENV === "preview"
      ? filterable.or("flagged.eq.false,flag_reason.like.staged_release_*")
      : filterable.eq("flagged", false)
  ) as Q;
}
