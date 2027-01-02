import "server-only";

import { profileStore, type ProfileRecord } from "@/lib/profileStore";
import { selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";

/** Letters, numbers and the marks a name carries. PostgREST reads `*` as a wildcard, so it stays out. */
const NAME_QUERY = /^[\p{L}\p{M}\p{N} ._'’-]{2,100}$/u;

export function isProfileNameQuery(query: string): boolean {
  return NAME_QUERY.test(query) && /[\p{L}\p{N}]/u.test(query);
}

const PAGE = 24;
/** Hidden accounts cannot make one search read more than this many pages of each kind. */
const MAX_PAGES = 4;

/** One page, by handle, of claimed live accounts whose name starts with the query, or has a later word that does. */
type NamePage = (query: string, word: "first" | "later", after: string) => Promise<string[]>;

const supabasePage: NamePage = async (query, word, after) => {
  const start = `${query.replace(/[\\%_]/g, "\\$&")}%`;
  let read = requireSupabaseAdmin()
    .from("profiles")
    .select("handle")
    .not("user_id", "is", null)
    .is("tombstoned_at", null)
    .ilike("display_name", word === "first" ? start : `% ${start}`)
    .order("handle", { ascending: true })
    .limit(PAGE);
  if (after) read = read.gt("handle", after);
  const { data, error } = await read;
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => row.handle);
};

const memoryPage: NamePage = async (query, word, after) => {
  const handles: string[] = [];
  for (let afterHandle = after; handles.length < PAGE;) {
    const profiles = await profileStore().listClaimedProfiles({ limit: 48, afterHandle });
    for (const { handle, displayName } of profiles) {
      const name = displayName?.toLowerCase() ?? "";
      if (word === "first" ? name.startsWith(query) : name.includes(` ${query}`)) handles.push(handle);
    }
    const last = profiles.at(-1);
    if (!last || profiles.length < 48) break;
    afterHandle = last.handle;
  }
  return handles.slice(0, PAGE);
};

/**
 * People by name, a page at a time, names that start with the query first. Who
 * may be shown is the caller's rule (`readProfileSearch`), so it stops reading
 * when it has enough.
 */
export async function* profilesByName(query: string): AsyncGenerator<ProfileRecord[]> {
  const read = selectStore(memoryPage, supabasePage);
  for (const word of ["first", "later"] as const) {
    let after = "";
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const handles = await read(query, word, after);
      const last = handles.at(-1);
      if (!last) break;
      const found = await profileStore().getDiscoveryProfilesByHandles(handles);
      yield handles.flatMap((handle) => found.get(handle) ?? []);
      if (handles.length < PAGE) break;
      after = last;
    }
  }
}
