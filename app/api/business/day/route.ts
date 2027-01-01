// A pub's day book, for its verified operator only.
//   GET ?venueId=[&day=YYYY-MM-DD] -> 200 { book }   one trading day, 05:00 to 05:00 on the London clock
// `day` is the London date the trading day starts on. Without it the answer is the day that is on now.
// A date that is not one, or a day that has not begun, answers 400.
//   Add &profit=1 to read drinks profit and stock differences instead.
// TOTALS ONLY. The answer names no person: no drinker, no member of staff, no account and no tab label.
// Each part (`tabs`, `stock`, `tables`, `nights`) answers by itself. A part whose table is not there yet, or whose
// read failed, says `ready: false`, and the others still answer. This route writes nothing.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { businessCaller, operatedPub, operatorResponse, teamChanged } from "@/lib/businessAccess.server";
import { readDrinksProfit } from "@/lib/businessTill.server";
import { askedTradingDay } from "@/lib/dayBook";
import { readDayBook } from "@/lib/dayBook.server";
import { log } from "@/lib/log";
import { pubRows, withReportReaders } from "@/lib/pubRows.server";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-day", 60, { read: true });
  if (!caller.ok) return caller.response;
  const asked = new URL(request.url).searchParams;
  const pub = await operatedPub(caller.accountId, asked.get("venueId"));
  if (!pub.ok) return pub.response;
  const now = new Date();
  const day = askedTradingDay(asked.get("day"), now);
  if (!day) return publicApiError("Choose today or an earlier day.", "INVALID_REQUEST", 400);
  try {
    if (asked.get("profit") !== "1") {
      const book = await readDayBook(pub.venueId, day, now);
      return await operatorResponse(caller.accountId, pub.venueId, jsonNoStore({ book }));
    }
    const before = await pubRows(pub.venueId);
    const profit = await withReportReaders(pub.venueId, before, () => readDrinksProfit(pub.venueId, day));
    return await operatorResponse(caller.accountId, pub.venueId, profit ? jsonNoStore({ profit }) : teamChanged(), before);
  } catch (error) {
    log("error", "business.day_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("We couldn't load your day. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
