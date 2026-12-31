import "server-only";

import { z } from "zod";

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { enrichItemsWithAvatarUrls } from "@/lib/avatarResolve";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { isCheckInLimited } from "@/lib/checkInRateLimit";
import { FREE_WHEN, MAX_FREE_FRIENDS, freeDays, freeInvites, stillFree, type AvailabilityBoard, type FreeDates } from "@/lib/friendAvailability";
import { memoryAvailability, type AvailabilityStore, type FreeGrant } from "@/lib/friendAvailabilityMemory";
import { HANDLE_MAX } from "@/lib/handleNormalize";
import { londonDayKey } from "@/lib/londonHour";
import { isNightAreaSlug, type NightAreaSlug } from "@/lib/nightAreaSlugs";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { visibleCheckInsForViewer } from "@/lib/socialFeed";
import { isSocialFriendsLaunchEnabled, SOCIAL_FRIENDS_LAUNCH_ENV } from "@/lib/socialLaunch";
import { unmutedMatesAmong, type MateViewer } from "@/lib/socialMutual.server";
import { selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { summonMutuals } from "@/lib/summonMatesAudience.server";

const area = z.custom<NightAreaSlug>(isNightAreaSlug).nullable();
const handle = z.string().min(1).max(HANDLE_MAX).regex(/^[a-z0-9_]+$/);
const change = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("share"), handle, expected: z.uuid().nullable(), today: z.iso.date(),
    when: z.enum(FREE_WHEN), areaSlug: area, audience: z.array(handle).min(1).max(MAX_FREE_FRIENDS),
  }),
  z.strictObject({ action: z.literal("withdraw"), handle, expected: z.uuid() }),
]);
const grants = z.array(z.object({
  owner: z.uuid(), viewer: z.uuid(), revision: z.uuid(), days: z.array(z.iso.date()).min(1).max(3), areaSlug: area,
}));

const durableAvailability: AvailabilityStore = {
  async read(profileId) {
    const { data, error } = await requireSupabaseAdmin().rpc("friend_availability_for", { p_profile: profileId });
    if (error) throw new Error("Availability unavailable");
    return grants.parse(data);
  },
  async replace(profileId, expected, _today, update) {
    const { data, error } = await requireSupabaseAdmin().rpc("replace_friend_availability", {
      p_profile: profileId, p_expected: expected, p_viewers: update?.viewers ?? null,
      p_days: update?.days ?? null, p_area_slug: update?.areaSlug ?? null,
    });
    if (error || typeof data !== "boolean") throw new Error("Availability unavailable");
    return data;
  },
};

const store = () => selectStore(memoryAvailability, durableAvailability);
const stale = () => publicApiError("Things have changed. Check who’s free again.", "CONFLICT", 409);
const unavailable = () => publicApiError("Couldn’t check who’s free. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });

async function audience(viewer: MateViewer) {
  return unmutedMatesAmong(viewer, await summonMutuals(viewer.handle));
}

function visibleDates(grant: FreeGrant | undefined, today: string): FreeDates | null {
  const days = grant?.days.filter(day => day >= today);
  return grant && days?.length ? { days, areaSlug: grant.areaSlug, revision: grant.revision } : null;
}

async function boardFor(viewer: MateViewer): Promise<AvailabilityBoard> {
  const rows = await store().read(viewer.profileId, londonDayKey(Date.now()));
  const friends = await audience(viewer);
  const today = londonDayKey(Date.now());
  const mine = rows.filter(row => row.owner === viewer.profileId);
  const shared = new Set(mine.map(row => row.viewer));
  const received = new Map(rows.filter(row => row.viewer === viewer.profileId).map(row => [row.owner, row]));
  const own = visibleDates(mine[0], today);
  const names = [...friends.keys()].sort();
  return {
    status: "ready", viewer: viewer.handle, today,
    mine: own && { ...own, audience: names.filter(name => shared.has(friends.get(name)!.id)) },
    friends: names.map(handle => ({ handle, free: visibleDates(received.get(friends.get(handle)!.id), today) })),
  };
}

function verifiedReader(request: Request) {
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  return requireVerifiedSocialActor(new Request(request.url, { method: request.method, headers }));
}

export async function availabilityRequest(request: Request, write: boolean) {
  if (process.env.PUBMAX_FRIEND_AVAILABILITY !== "1") {
    return write ? publicApiError("Availability is off.", "UNAVAILABLE", 503) : jsonNoStore({ status: "off" });
  }
  try {
    const access = await verifiedReader(request);
    if (!access.ok) return publicApiError(access.error, access.code, access.status, { retryable: access.retryable });
    const viewer = access.actor;
    if (!write) {
      const board = await boardFor(viewer);
      return jsonNoStore({ ...board, friends: await enrichItemsWithAvatarUrls(board.friends) },
        { headers: { "Cache-Control": "private, no-store" } });
    }
    let parsed;
    try {
      parsed = change.safeParse(await boundedJson(request));
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
      return publicApiError("Check your choices.", "MALFORMED_REQUEST", 400);
    }
    if (!parsed.success) return publicApiError("Check your choices.", "INVALID_REQUEST", 400);
    const input = parsed.data;
    if (input.handle !== viewer.handle) return publicApiError("Check your account.", "FORBIDDEN", 403);
    // Saving edits must not spend the budget for withdrawing a share.
    const scope = input.action === "withdraw" ? "withdraw:" + viewer.handle : viewer.handle;
    if (await isCheckInLimited(request, scope)) {
      return publicApiError("Too many changes. Try again shortly.", "RATE_LIMITED", 429, { retryable: true });
    }
    const today = londonDayKey(Date.now());
    let update = null;
    if (input.action === "share") {
      const frozen = socialFreezeResponse();
      if (frozen) return frozen;
      if (input.today !== today || new Set(input.audience).size !== input.audience.length) return stale();
      const allowed = await audience(viewer);
      const viewers = input.audience.flatMap(name => allowed.get(name)?.id ?? []);
      if (viewers.length !== input.audience.length) return stale();
      update = { viewers, days: freeDays(input.when, today), areaSlug: input.areaSlug };
    }
    if (!(await store().replace(viewer.profileId, input.expected, today, update))) return stale();
    return jsonNoStore({ ok: true });
  } catch {
    return unavailable();
  }
}

const invite = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("free"), day: z.iso.date(), mine: z.uuid(), theirs: z.uuid() }),
  z.strictObject({ kind: z.literal("out"), day: z.iso.date(), checkInId: z.string().min(1).max(128) }),
]);

/** An existing chat can outlive a friendship. Check the original choices again at the send boundary. */
export async function friendInviteRefusal(request: Request, sender: string, other: string, raw: unknown) {
  const parsed = invite.safeParse(raw);
  if (!parsed.success || !isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) return stale();
  try {
    const access = await verifiedReader(request);
    if (!access.ok || access.actor.handle !== sender) return stale();
    const source = parsed.data;
    if (source.kind === "out") {
      if (source.day !== londonDayKey(Date.now()) || !(await audience(access.actor)).has(other)) return stale();
      const active = await visibleCheckInsForViewer(access.actor);
      return active.find(row => row.handle === other)?.id === source.checkInId ? null : stale();
    }
    if (process.env.PUBMAX_FRIEND_AVAILABILITY !== "1") return stale();
    const current = freeInvites(await boardFor(access.actor), source.day);
    return stillFree({ handle: other, source }, current) ? null : stale();
  } catch {
    return unavailable();
  }
}
