import "server-only";

import { buildOutResponse, type BuildOutResponseOpts } from "@/lib/out/loadOut";
import type { OutDay } from "@/lib/out/types";
import { loadOutVenueMatchIndex } from "@/lib/out/venueMatch.server";
import type { TonightOutAnswer } from "@/lib/tonightOutListings";
import {
  loadWhatsOn,
  type LoadWhatsOnParams,
  type LoadWhatsOnResult,
} from "@/lib/whatsOnStore";

/** Bundled plus live What's-On for tonight — same spine as /api/whats-on. */
export async function loadTodayWhatsOnAnswer(
  now: number,
  options: { pubOnly?: boolean; limit?: number } = {},
): Promise<LoadWhatsOnResult | null> {
  try {
    const params: LoadWhatsOnParams = { window: "tonight", ...options };
    if (options.pubOnly) {
      const venueMatchIndex = await loadOutVenueMatchIndex("london");
      if (!venueMatchIndex) return null;
      params.venueMatchIndex = venueMatchIndex;
    }
    return await loadWhatsOn(params, { now });
  } catch (err) {
    console.warn(
      "[today] whats-on read failed; picks degraded:",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}

/** Out events for tonight, or for a coming day, fail-soft like the /api/out route. */
export async function loadTodayOutAnswer(
  now: number,
  day: OutDay = "today",
  options: Pick<BuildOutResponseOpts, "liveDeadline"> = {},
): Promise<TonightOutAnswer> {
  try {
    const body = await buildOutResponse(
      { city: "london", day, audience: "vibes" },
      { now, ...options },
    );
    return { body, failed: false, pending: false };
  } catch (err) {
    console.warn(
      "[today] out read failed; picks degraded:",
      err instanceof Error ? err.message : String(err),
    );
    return { body: null, failed: true, pending: false };
  }
}
