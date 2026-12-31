import type { ShortlistOption } from "@/lib/planShortlist";

export async function comparisonVoteOptions(comparison: string, signal: AbortSignal): Promise<ShortlistOption[]> {
  const response = await fetch(`/api/plans/shortlist?comparison=${encodeURIComponent(comparison)}`, { signal });
  const body = await response.json() as { options?: ShortlistOption[] };
  if (!response.ok || !Array.isArray(body?.options)) throw new Error("Couldn't check these pubs. Try again.");
  return body.options;
}
