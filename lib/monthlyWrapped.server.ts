import "server-only";

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { getCity } from "@/lib/cities";
import { diaryStore } from "@/lib/diaryStore";
import { isClosedWrappedMonth, monthlyWrapped, wrappedBenchmark, wrappedLines } from "@/lib/monthlyWrapped";
import { londonMonthWindow } from "@/lib/londonMonthWindow";
import type { PintDropWithSummary } from "@/lib/pintDropWithTags";
import { nearbyVisitStore } from "@/lib/nearbyVisitStore";
import { ogCardRateLimitedResponse } from "@/lib/ogCardRateLimit";
import { pintDropsStore } from "@/lib/pintDropsStore";
import { pintDropWithTagsStore } from "@/lib/pintDropWithTagsStore";
import { loadArchivedPintIndexMonth } from "@/lib/pintIndexSnapshot.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPubVenueKind } from "@/lib/venueKindFilters";

type Owner = { accountId: string; handle: string };

async function readWrap(owner: Owner, month: string) {
  const window = londonMonthWindow(month);
  const [diary, checkIns, drops, aliases, edition] = await Promise.all([
    diaryStore().listForOwner(owner.accountId, window.days), nearbyVisitStore().list(owner.accountId, window.instants),
    pintDropsStore().listOwnContributions(owner.handle, window.instants), loadVenueAliasResolver(), loadArchivedPintIndexMonth(month),
  ]);
  if (diary.status !== "ready" || aliases.status !== "ready") throw new Error("Monthly visits unavailable");
  const visits = diary.entries.filter((entry) => entry.visitedOn.slice(0, 7) === month);
  const benchmark = wrappedBenchmark(month, edition);
  const [london, tags] = await Promise.all([
    benchmark ? readCityVenueIndex(getCity("london")) : null,
    visits.length ? pintDropWithTagsStore().diarySummaries(owner.accountId, visits.map((entry) => entry.id)) : new Map<string, PintDropWithSummary>(),
  ]);
  const companyDays = visits.filter((entry) => entry.withNames?.trim() || tags.get(entry.id)?.approved.length)
    .map((entry) => entry.visitedOn);
  return monthlyWrapped({
    month, visits, checkIns, drops, companyDays, benchmark, canonical: aliases.canonical,
    isLondonPub: (id) => {
      const place = london?.get(id);
      return Boolean(place && isPubVenueKind(place.venue.kind));
    },
  });
}

export async function monthlyWrappedResponse(request: Request, owner: Owner, month: string): Promise<Response> {
  if (!isClosedWrappedMonth(month, new Date())) return publicApiError("Choose a completed month.", "INVALID_MONTH", 400);
  const limited = await ogCardRateLimitedResponse(request, "monthly-wrapped");
  if (limited) return publicApiError("Too many requests. Try again shortly.", "RATE_LIMITED", 429);
  const wrap = await readWrap(owner, month);
  if (request.headers.get("accept") !== "image/png") return jsonNoStore(wrap);
  const crewDay = request.headers.get("x-pubmax-crew-day") ?? "";
  if (crewDay && !wrap.crewDays.includes(crewDay)) {
    return publicApiError("That crew night is no longer in your Diary.", "INVALID_CREW_NIGHT", 409);
  }
  if (!wrappedLines(wrap, crewDay).length) return publicApiError("No card for this month.", "NO_ACTIVITY", 404);
  const { monthlyWrappedImage } = await import("@/lib/monthlyWrappedImage.server");
  return monthlyWrappedImage(wrap, crewDay);
}
