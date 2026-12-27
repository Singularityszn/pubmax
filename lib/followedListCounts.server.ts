import "server-only";

import { admin } from "@/lib/storeBackend";

type List = { ownerId: string; listType: string };
type Counts = { savedCount: number; followerCount: number };

const PARALLEL_READS = 5;

function batches(lists: readonly List[]): List[][] {
  const result: List[][] = [];
  let batch: List[] = [];
  let bytes = 0;
  for (const list of lists) {
    // The name appears in two filters. Reserve space for the UUIDs, aliases
    // and filter syntax too, including when every list needs its own alias.
    const size = 350 + 2 * new URLSearchParams({ name: JSON.stringify(list.listType) }).toString().length;
    if (bytes + size > 6_000) {
      result.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(list);
    bytes += size;
  }
  if (batch.length) result.push(batch);
  return result;
}

function count(value: unknown): number {
  const n = Array.isArray(value) && value.length === 1 ? value[0]?.count : undefined;
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Missing followed list count");
  return n;
}

async function readBatch(lists: List[], counts: Map<List, Counts>): Promise<void> {
  // Each embedded count is per profile. A second list from the same owner
  // needs its own pair of aliases, even when other owners share its name.
  const owners = Map.groupBy(lists, (list) => list.ownerId);
  const slots: List[][] = [];
  for (const group of owners.values()) {
    group.forEach((list, i) => (slots[i] ??= []).push(list));
  }
  const columns = slots.map((_, i) =>
    `s${i}:saved_pubs(count),f${i}:saved_list_follows!list_owner_profile_id(count)`,
  );
  const query = admin().from("profiles").select(["id", ...columns].join(",")).in("id", [...owners.keys()]);
  slots.forEach((slot, i) => {
    // PostgREST's or() takes raw filter syntax. Quote free text, including
    // embedded quotes and backslashes, and match only exact owner/name pairs.
    const pairs = (id: string, name: string) => slot.map(({ ownerId, listType }) =>
      `and(${id}.eq.${ownerId},${name}.eq.${JSON.stringify(listType)})`,
    ).join(",");
    query.or(pairs("profile_id", "list_type"), { referencedTable: `s${i}` })
      .or(pairs("list_owner_profile_id", "list_name"), { referencedTable: `f${i}` });
  });
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = new Map((data ?? []).map((value) => {
    const row = value as unknown as Record<string, unknown>;
    return [row.id, row] as const;
  }));
  for (const [id, group] of owners) {
    const row = rows.get(id);
    group.forEach((list, i) => counts.set(list, {
      savedCount: count(row?.[`s${i}`]),
      followerCount: count(row?.[`f${i}`]),
    }));
  }
}

export async function followedListCounts(lists: readonly List[]): Promise<Counts[]> {
  const groups = batches(lists);
  const counts = new Map<List, Counts>();
  for (let at = 0; at < groups.length; at += PARALLEL_READS) {
    await Promise.all(groups.slice(at, at + PARALLEL_READS).map((batch) => readBatch(batch, counts)));
  }
  return lists.map((list) => counts.get(list)!);
}
