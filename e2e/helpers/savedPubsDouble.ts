import type { Page } from "@playwright/test";
import { ACCOUNTS, accountForBearer } from "./authDoubles";
import { COMMUNITY_SHEET_FIXTURE_VENUE_NAME } from "./communitySheetFixture";

type SavedRow = {
  venueId: string;
  venueName: string;
  venueMapUrl: string;
  listType: string;
  savedAt: string;
};

/**
 * The durable store, answering only for the owner's handle. A GET is counted
 * per bearer so the test can say the profile read went out signed in.
 */
export async function installSavedPubsDouble(
  page: Page,
  rows: SavedRow[] = [],
  venueName = COMMUNITY_SHEET_FIXTURE_VENUE_NAME,
): Promise<{ signedReads: () => number }> {
  let signedReads = 0;
  await page.route("**/api/saved-pubs**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/saved-pubs/list-follows") return route.fulfill({ json: { followedLists: [] } });
    if (request.method() === "POST") {
      const body = request.postDataJSON() as { handle?: string; action?: string; venueId?: string; listType?: string; wanted?: boolean };
      if (body.handle !== ACCOUNTS.A.handle || accountForBearer(request.headers().authorization)?.id !== ACCOUNTS.A.id) {
        return route.fulfill({ status: 403, json: { error: "Account does not own this list." } });
      }
      if (body.action === "createList") return route.fulfill({ json: { lists: [] } });
      const visit = body.action === "wantToVisit";
      if (visit) body.listType = "Want to Visit";
      const at = rows.findIndex(
        (row) => row.venueId === body.venueId && row.listType === body.listType,
      );
      const wanted = visit || body.action === "ensureSaved" || (body.wanted ?? (at < 0));
      if (at >= 0 && !wanted) rows.splice(at, 1);
      else if (at < 0 && wanted && body.venueId && body.listType) {
        rows.push({
          venueId: body.venueId,
          venueName,
          venueMapUrl: `/map?sel=${body.venueId}`,
          listType: body.listType,
          savedAt: new Date().toISOString(),
        });
      }
      if (visit) return route.fulfill({ json: { outcome: at < 0 ? "saved" : "already_saved" } });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ saved: rows }) });
      return;
    }
    if (url.searchParams.get("lists")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ lists: [] }) });
      return;
    }
    const owner = url.searchParams.get("handle") === ACCOUNTS.A.handle;
    if (owner && accountForBearer(request.headers().authorization)?.id === ACCOUNTS.A.id) signedReads += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ saved: owner ? rows : [] }),
    });
  });
  return { signedReads: () => signedReads };
}
