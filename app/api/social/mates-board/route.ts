import { assertServerEnv } from "@/lib/serverEnv";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { log } from "@/lib/log";
import { readCrewMatesBoard, readMateNames, readMatesBoard } from "@/lib/matesBoard.server";
import { isLimited } from "@/lib/pintDrops";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { isSocialCrewId, socialCrewNotFoundResponse } from "@/lib/socialCrewHttp";
import { SocialCrewStoreError } from "@/lib/socialCrewStoreError";
import { hashActor } from "@/lib/supabase";

assertServerEnv();

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const READ_LIMIT = 10;
const READ_WINDOW_MS = 60_000;

export async function GET(request: Request): Promise<Response> {
  const access = await requireVerifiedSocialActor(request);
  if (!access.ok) {
    return publicApiError(access.error, access.code, access.status, {
      retryable: access.retryable === true,
      headers: NO_STORE,
    });
  }
  const key = `mates-board:${hashActor(access.actor.profileId)}`;
  if (await isLimited(key, key, READ_LIMIT, READ_WINDOW_MS, { read: true })) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, {
      retryable: true,
      headers: NO_STORE,
    });
  }
  try {
    const { searchParams } = new URL(request.url);
    const crewIds = searchParams.getAll("crew");
    const [crewId] = crewIds;
    if (crewIds.length > 1 || (crewId !== undefined && !isSocialCrewId(crewId))) return socialCrewNotFoundResponse();
    if (!crewId && searchParams.get("view") === "names") {
      return jsonNoStore(await readMateNames(access.actor), { headers: NO_STORE });
    }
    const answer = crewId ? await readCrewMatesBoard(access.actor, crewId) : await readMatesBoard(access.actor);
    if (!answer) return socialCrewNotFoundResponse();
    return jsonNoStore(answer, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof SocialCrewStoreError && err.code === "NOT_FOUND") return socialCrewNotFoundResponse();
    log("error", "mates_board.read_failed", {
      route: "GET /api/social/mates-board",
      error: err instanceof Error ? err.message : String(err),
    });
    return publicApiError("We couldn't load the leaderboard. Try again.", "MATES_BOARD_UNAVAILABLE", 503, {
      retryable: true,
      headers: NO_STORE,
    });
  }
}
