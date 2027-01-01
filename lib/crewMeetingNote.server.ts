import "server-only";

import { parseCrewMeetingNote, type CrewMeetingNote } from "@/lib/crewMeetingNote";
import { SocialCrewStoreError } from "@/lib/socialCrewStoreError";
import type { SocialPostActor } from "@/lib/socialPostStore";
import { requireSupabaseAdmin } from "@/lib/supabase";

/** Null when the reader is not in the crew, or the note could not be read. */
export async function readCrewMeetingNote(crewId: string, actor: SocialPostActor): Promise<CrewMeetingNote | null> {
  const { data, error } = await requireSupabaseAdmin().rpc("read_social_crew_meeting_note", {
    p_crew_id: crewId,
    p_viewer_account_id: actor.accountId,
    p_viewer_profile_id: actor.profileId,
  });
  return error ? null : parseCrewMeetingNote(data) ?? null;
}

export async function saveCrewMeetingNote(
  crewId: string,
  actor: SocialPostActor,
  note: string | null,
  revision: number,
): Promise<CrewMeetingNote> {
  const { data, error } = await requireSupabaseAdmin().rpc("set_social_crew_meeting_note", {
    p_crew_id: crewId,
    p_actor_account_id: actor.accountId,
    p_actor_profile_id: actor.profileId,
    p_note: note,
    p_expected_revision: revision,
  });
  if (!error) {
    const saved = parseCrewMeetingNote(data);
    if (saved) return saved;
    if (data && typeof data === "object" && "code" in data) {
      if (data.code === "not_found") throw new SocialCrewStoreError("NOT_FOUND", 404, "Crawl not found.");
      if (data.code === "invalid") throw new SocialCrewStoreError("INVALID", 422, "Meeting note is not valid.");
      if (data.code === "conflict") throw new SocialCrewStoreError("CONFLICT", 409, "Meeting note changed before this request.");
    }
  }
  throw new SocialCrewStoreError("UNAVAILABLE", 503, "The meeting note isn't working right now. Try again.");
}
