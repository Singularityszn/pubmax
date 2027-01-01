import "server-only";

import { profileStore, type ProfileRecord } from "@/lib/profileStore";
import { selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";

/** Letters, numbers and the marks a name carries. PostgREST reads `*` as a wildcard, so it stays out. */
const NAME_QUERY = /^[\p{L}\p{M}\p{N} ._'’-]{2,100}$/u;

export function isProfileNameQuery(query: string): boolean {
  return NAME_QUERY.test(query) && /[\p{L}\p{N}]/u.test(query);
}

/** Handles of claimed, live accounts whose display name has a word that starts with the query. */
async function supabaseHandles(query: string, limit: number): Promise<string[]> {
  const start = `${query.replace(/[\\%_]/g, "\\$&")}%`;
  const read = async (pattern: string) => {
    const { data, error } = await requireSupabaseAdmin()
      .from("profiles")
      .select("handle")
      .not("user_id", "is", null)
      .is("tombstoned_at", null)
      .ilike("display_name", pattern)
      .order("handle", { ascending: true })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => row.handle);
  };
  const [first, later] = await Promise.all([read(start), read(`% ${start}`)]);
  return [...new Set([...first, ...later])].slice(0, limit);
}

async function memoryHandles(query: string, limit: number): Promise<string[]> {
  const profiles = await profileStore().listClaimedProfiles({ limit: 48 });
  return profiles
    .filter((profile) => ` ${profile.displayName?.toLowerCase() ?? ""}`.includes(` ${query}`))
    .map((profile) => profile.handle)
    .slice(0, limit);
}

/** Who may be shown is the caller's rule (`readProfileSearch`). This only finds them. */
export async function searchProfilesByName(query: string, limit: number): Promise<ProfileRecord[]> {
  const handles = await selectStore(memoryHandles, supabaseHandles)(query, limit);
  const store = profileStore();
  const profiles = await Promise.all(handles.map((handle) => store.getByHandle(handle)));
  return profiles.filter((profile) => profile !== null);
}
