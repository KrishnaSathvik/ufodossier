/** Case files a visitor may see. Flagged rows are duplicate excerpts, or a release still being copied in. */
export function visibleOnly<Q>(query: Q): Q {
  return (query as unknown as { eq(column: string, value: boolean): Q }).eq("flagged", false);
}
