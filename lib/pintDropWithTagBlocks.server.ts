import "server-only";

import { groupsOf } from "@/lib/groupsOf";
import { socialMemoryBlocked } from "@/lib/socialBlockMemory";
import { readSocialBlocksBetween, socialRelationshipBetweenProfiles } from "@/lib/socialRelationships.server";
import { isSupabaseConfigured } from "@/lib/supabase";

export async function blockedPair(first: string, second: string): Promise<boolean> {
  if (socialMemoryBlocked(first, second)) return true;
  if (!isSupabaseConfigured()) return false;
  const relationship = await socialRelationshipBetweenProfiles(first, second);
  return relationship === "blocked" || relationship === "unavailable";
}

/** One diary tag read waits no longer than one request's retries did: 7 s of backoff and the tries. */
export const DIARY_TAG_READ_MS = 8_000;
// The request names every target twice. One tagger and 50 targets can match at most 100 rows.
const TARGETS_PER_READ = 50;
const READS_AT_ONCE = 4;

export async function readDiaryTagBlocks(pairs: ReadonlyArray<readonly [string, string]>) {
  const byTagger = new Map<string, Set<string>>();
  for (const [tagger, target] of pairs) {
    const targets = byTagger.get(tagger) ?? new Set<string>();
    targets.add(target);
    byTagger.set(tagger, targets);
  }

  const batches = [...byTagger].flatMap(([tagger, targets]) =>
    groupsOf([...targets], TARGETS_PER_READ).map((group) => ({ tagger, group })),
  );
  const clear = new Set<string>();
  const signal = AbortSignal.timeout(DIARY_TAG_READ_MS);
  let next = 0;
  const worker = async () => {
    while (!signal.aborted && next < batches.length) {
      const { tagger, group } = batches[next++]!;
      const blocked = await readSocialBlocksBetween([tagger], group, signal);
      for (const target of group) {
        if (!blocked(tagger, target)) clear.add(`${tagger}:${target}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, batches.length) }, worker));
  return (tagger: string, target: string) => !clear.has(`${tagger}:${target}`);
}
