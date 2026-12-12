import "server-only";

import { requireSupabaseAdmin } from "@/lib/supabase";

/** PostgREST's undefined-column answer for the one column 0151 adds. */
function isMissingSenderProfileColumn(error: { code?: unknown; message?: unknown }): boolean {
  if (error.code === "42703") return true;
  return (
    typeof error.message === "string"
    && /sender_profile_id/.test(error.message)
    && /does not exist|schema cache/i.test(error.message)
  );
}

const OWN_MESSAGE_CONVERSATION_CHUNK = 100;
const OWN_MESSAGE_PAGE = 1000;

export async function supabaseHandlesForProfile(profileId: string): Promise<string[]> {
  const { data, error } = await requireSupabaseAdmin()
    .from("profile_handle_aliases")
    .select("handle")
    .eq("profile_id", profileId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => row.handle).filter((handle): handle is string => typeof handle === "string");
}

export async function supabaseOwnMessageIds(
  profileId: string,
  conversationIds: readonly string[],
): Promise<Set<string> | null> {
  const ids = new Set<string>();
  for (let start = 0; start < conversationIds.length; start += OWN_MESSAGE_CONVERSATION_CHUNK) {
    const chunk = conversationIds.slice(start, start + OWN_MESSAGE_CONVERSATION_CHUNK);
    for (let from = 0; ; from += OWN_MESSAGE_PAGE) {
      const { data, error } = await requireSupabaseAdmin()
        .from("messages")
        .select("id")
        .eq("sender_profile_id", profileId)
        .in("conversation_id", chunk)
        .order("id")
        .range(from, from + OWN_MESSAGE_PAGE - 1);
      if (error) {
        if (isMissingSenderProfileColumn(error)) return null;
        throw new Error(error.message);
      }
      const rows = data ?? [];
      for (const row of rows) ids.add(row.id);
      if (rows.length < OWN_MESSAGE_PAGE) break;
    }
  }
  return ids;
}
