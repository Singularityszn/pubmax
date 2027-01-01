// Everything a pub holds with us, for its verified operator to take away.
//   GET ?venueId=            -> 200 { sheets: [{ name, title }] }   the lists it can download
//   GET ?venueId=&sheet=     -> 200 text/csv                        one list, as a file Excel opens

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { exportSheetCsv, exportSheets } from "@/lib/businessExport.server";
import { log } from "@/lib/log";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-export", 30, { read: true });
  if (!caller.ok) return caller.response;
  const asked = new URL(request.url).searchParams;
  const pub = await operatedPub(caller.accountId, asked.get("venueId"));
  if (!pub.ok) return pub.response;
  const name = asked.get("sheet");
  if (name === null) return jsonNoStore({ sheets: exportSheets() });
  try {
    const csv = await exportSheetCsv(pub.venueId, name);
    if (csv === null) return publicApiError("Choose a list to download.", "INVALID_REQUEST", 400);
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="pubmaxx-${name}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    log("error", "business.export_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("We couldn't get your list. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
