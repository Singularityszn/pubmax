import {
  crawlAccessFromUrl,
  crawlAdmissionPreview,
  isSocialCrewId,
  socialCrewActor,
  socialCrewBody,
  socialCrewErrorResponse,
  socialCrewExactKeys,
  socialCrewHouseError,
  socialCrewIdempotencyKey,
  socialCrewInvalidResponse,
  socialCrewMutation,
  socialCrewNotFoundResponse,
  socialCrewPrivateJson,
  socialCrewUnavailableResponse,
} from "@/lib/socialCrewHttp";
import { isSocialCrewVisibility, parseCrawlAdmissionSettings } from "@/lib/socialCrew";
import { cleanCrewChatLink, isCrewChatRevision } from "@/lib/crewChatLink";
import { readCrewChat, saveCrewChat } from "@/lib/crewChatLink.server";
import { cleanCrewMeetingNote } from "@/lib/crewMeetingNote";
import { readCrewMeetingNote, saveCrewMeetingNote } from "@/lib/crewMeetingNote.server";
import { readCrewInvitationInbox } from "@/lib/crewInvitationInbox.server";
import { OPEN_PLAN_PLACE_REFUSED_LINE } from "@/lib/openSocialCrew";
import { resolveOpenMeetingFromStops } from "@/lib/openSocialCrew.server";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { createSocialCrewStore, SocialCrewStoreError } from "@/lib/socialCrewStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ crewId: string }> };

const store = createSocialCrewStore();

export async function GET(request: Request, context: Context): Promise<Response> {
  const access = await requireVerifiedSocialActor(request);
  const authority = await socialCrewActor(access);
  if (!authority.ok) return authority.response;
  const { crewId } = await context.params;
  if (!isSocialCrewId(crewId)) return socialCrewNotFoundResponse();
  try {
    const invite = crawlAccessFromUrl(request);
    const [admission, invitation] = await Promise.all([
      store.readAdmission(crewId, authority.actor, invite),
      invite.invitationId && access.ok
        ? readCrewInvitationInbox(access.authUserId, { crewId, invitationId: invite.invitationId }).catch(() => null)
        : null,
    ]);
    if (admission === null) return socialCrewNotFoundResponse();
    const crew = await store.read(crewId, authority.actor).catch((error: unknown) => {
      if (admission && error instanceof SocialCrewStoreError && error.code === "NOT_FOUND") {
        return crawlAdmissionPreview(admission);
      }
      throw error;
    });
    if (crew.kind !== "member") {
      return socialCrewPrivateJson({
        ...crew,
        ...(admission ? { acceptsRequests: admission.acceptsRequests } : {}),
        ...(invitation ? { canDecideInvitation: invitation.length > 0 } : {}),
      });
    }
    const [chat, meetingNote] = await Promise.all([
      readCrewChat(crewId, authority.actor).catch(() => null),
      readCrewMeetingNote(crewId, authority.actor).catch(() => null),
    ]);
    return socialCrewPrivateJson({
      ...crew,
      ...(chat ? { chat } : {}),
      ...(meetingNote ? { meetingNote } : {}),
      ...(admission && crew.viewer.role === "owner" ? { admission: parseCrawlAdmissionSettings(admission) } : {}),
    });
  } catch (error) {
    return socialCrewErrorResponse(error);
  }
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  const access = await requireVerifiedSocialActor(request);
  const authority = await socialCrewActor(access, true);
  if (!authority.ok) return authority.response;

  const idempotencyKey = socialCrewIdempotencyKey(request);
  if (!idempotencyKey) return socialCrewInvalidResponse();
  const { crewId } = await context.params;
  if (!isSocialCrewId(crewId)) return socialCrewNotFoundResponse();
  const input = await socialCrewBody(request);
  if (!input.ok) return input.response;
  if (socialCrewExactKeys(input.body, ["acceptsRequests", "capacity", "expectedAuthorityRevision"])) {
    const settings = parseCrawlAdmissionSettings(input.body);
    const revision = input.body.expectedAuthorityRevision;
    if (!settings || typeof revision !== "number" || !Number.isInteger(revision) || revision < 1 || revision > 2_147_483_647) {
      return socialCrewInvalidResponse();
    }
    return socialCrewMutation(() => store.updateAdmission(authority.actor, {
      ...settings, crewId, idempotencyKey, expectedAuthorityRevision: revision,
    }));
  }
  if (socialCrewExactKeys(input.body, ["chatLink", "expectedChatRevision"])) {
    const { chatLink, expectedChatRevision } = input.body;
    const url = cleanCrewChatLink(chatLink);
    if ((chatLink !== null && !url) || !isCrewChatRevision(expectedChatRevision)) {
      return socialCrewInvalidResponse();
    }
    return socialCrewMutation(() => saveCrewChat(crewId, authority.actor, url, expectedChatRevision));
  }
  if (socialCrewExactKeys(input.body, ["meetingNote", "expectedNoteRevision"])) {
    const note = cleanCrewMeetingNote(input.body.meetingNote);
    const { expectedNoteRevision } = input.body;
    if (note === undefined || !isCrewChatRevision(expectedNoteRevision)) return socialCrewInvalidResponse();
    return socialCrewMutation(() => saveCrewMeetingNote(crewId, authority.actor, note, expectedNoteRevision));
  }
  if (!socialCrewExactKeys(input.body, ["visibility", "expectedAuthorityRevision"])) {
    return socialCrewInvalidResponse();
  }
  const { visibility, expectedAuthorityRevision } = input.body;
  if (
    !isSocialCrewVisibility(visibility) ||
    !Number.isSafeInteger(expectedAuthorityRevision) ||
    Number(expectedAuthorityRevision) < 0 ||
    Number(expectedAuthorityRevision) > 2_147_483_647
  ) {
    return socialCrewInvalidResponse();
  }
  if (visibility === "open") {
    try {
      const crew = await store.read(crewId, authority.actor);
      if (crew.kind !== "member") return socialCrewInvalidResponse();
      const meeting = await resolveOpenMeetingFromStops(crew.plan.stops);
      if (meeting.ok === false && meeting.reason === "unavailable") {
        return socialCrewUnavailableResponse();
      }
      if (!meeting.ok) {
        return socialCrewHouseError(
          OPEN_PLAN_PLACE_REFUSED_LINE,
          "OPEN_PLAN_PLACE_REFUSED",
          422,
        );
      }
    } catch (error) {
      return socialCrewErrorResponse(error);
    }
  }

  return socialCrewMutation(() => store.updateVisibility(authority.actor, {
    crewId,
    visibility,
    expectedAuthorityRevision: Number(expectedAuthorityRevision),
    idempotencyKey,
  }));
}
