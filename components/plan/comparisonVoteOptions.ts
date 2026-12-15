import type { ShortlistOption } from "@/lib/planShortlist";

export async function comparisonVoteOptions(comparison: string, signal: AbortSignal): Promise<ShortlistOption[]> {
  const response = await fetch(`/api/plans/shortlist?comparison=${encodeURIComponent(comparison)}`, { signal });
  if (!response.ok) throw new Error("Could not check these pubs.");
  const body = await response.json() as { options?: ShortlistOption[] };
  if (!Array.isArray(body.options)) throw new Error("Missing pub options.");
  return body.options;
}
