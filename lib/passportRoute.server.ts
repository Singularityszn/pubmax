import "server-only";

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import type { BeenCardMintResult } from "@/lib/beenCardMint.server";
import type { BoroughBingoMintResult } from "@/lib/boroughBingoMint.server";
import { isLimited } from "@/lib/pintDrops";
import type { PassportResult } from "@/lib/profilePassport.server";
import { isSocialFriendsLaunchEnabled, SOCIAL_FRIENDS_LAUNCH_ENV, SOCIAL_ROLLBACK_CODE, SOCIAL_ROLLBACK_ERROR } from "@/lib/socialLaunch";
import { clientIp, hashIp } from "@/lib/supabase";

const limits = {
  "passport-been": [60, 60_000],
  "passport-overlap": [30, 60_000],
  "passport-taste": [30, 60_000],
  "profile-points": [30, 60_000],
  "been-card-share": [20, 3_600_000],
  "borough-bingo-share": [20, 3_600_000],
} as const;

type Result = PassportResult<object> | BeenCardMintResult | BoroughBingoMintResult;

export function passportRoute(scope: keyof typeof limits, read: (request: Request, handle: string) => Promise<Result>) {
  return async (request: Request, { params }: { params: Promise<{ handle: string }> }) => {
    if (scope === "passport-overlap" && !isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
      return publicApiError(SOCIAL_ROLLBACK_ERROR, SOCIAL_ROLLBACK_CODE, 503);
    }
    const key = `${scope}:${hashIp(clientIp(request))}`;
    const [limit, windowMs] = limits[scope];
    if (await isLimited(key, key, limit, windowMs, { read: true })) {
      return publicApiError(windowMs > 60_000 ? "Too many tries. Try again later." : "Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
    }
    const result = await read(request, (await params).handle);
    if (!result.ok) return publicApiError(result.error, result.code, result.status, { retryable: result.status === 503 });
    if ("body" in result) return jsonNoStore(result.body);
    const { path } = result;
    return jsonNoStore("pubs" in result ? { path, pubs: result.pubs } : { path, mark: result.mark });
  };
}
