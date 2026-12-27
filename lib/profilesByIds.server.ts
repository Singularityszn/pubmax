import "server-only";

import { fromRow, memoryProfileStore, profileStore, type ProfileRecord } from "@/lib/profileStore";
import { admin, readInChunks } from "@/lib/storeBackend";

/** The profiles with these ids, in no order. An unknown id is left out. */
export async function profilesByIds(ids: readonly string[]): Promise<ProfileRecord[]> {
  const keys = [...new Set(ids)].filter(Boolean);
  if (profileStore() === memoryProfileStore) {
    const found = await Promise.all(keys.map((id) => memoryProfileStore.getById(id)));
    return found.filter((profile) => profile !== null);
  }
  return readInChunks(keys, async (chunk) => {
    const { data, error } = await admin().from("profiles").select("*").in("id", chunk);
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => fromRow(row as Record<string, unknown>));
  });
}
