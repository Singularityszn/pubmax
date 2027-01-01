import "server-only";

import { parseCrewChat, type CrewChat } from "@/lib/crewChatLink";
import { SocialCrewStoreError } from "@/lib/socialCrewStoreError";
import type { SocialPostActor } from "@/lib/socialPostStore";
import { requireSupabaseAdmin } from "@/lib/supabase";

export async function readCrewChat(crewId: string, actor: SocialPostActor): Promise<CrewChat | null> {
  const { data, error } = await requireSupabaseAdmin().rpc("read_social_crew_chat_link", {
    p_crew_id: crewId,
    p_viewer_account_id: actor.accountId,
    p_viewer_profile_id: actor.profileId,
  });
  return error ? null : parseCrewChat(data) ?? null;
}

export async function saveCrewChat(
  crewId: string,
  actor: SocialPostActor,
  url: string | null,
  revision: number,
): Promise<CrewChat> {
  const { data, error } = await requireSupabaseAdmin().rpc("set_social_crew_chat_link", {
    p_crew_id: crewId,
    p_actor_account_id: actor.accountId,
    p_actor_profile_id: actor.profileId,
    p_link: url,
    p_expected_revision: revision,
  });
  if (!error) {
    const chat = parseCrewChat(data);
    if (chat) return chat;
    if (data && typeof data === "object" && "code" in data) {
      if (data.code === "not_found") throw new SocialCrewStoreError("NOT_FOUND", 404, "Crawl not found.");
      if (data.code === "invalid") throw new SocialCrewStoreError("INVALID", 422, "Chat link is not valid.");
      if (data.code === "conflict") throw new SocialCrewStoreError("CONFLICT", 409, "Chat link changed before this request.");
    }
  }
  throw new SocialCrewStoreError("UNAVAILABLE", 503, "The group chat link isn't working right now. Try again.");
}
