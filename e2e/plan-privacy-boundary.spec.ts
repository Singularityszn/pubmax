import { isNonPublicVenueName } from "@/lib/venueKindFilters";
import { test, expect } from "./helpers/ownClientIp";
import { completeRealPlanHostOnboarding, seedRealPlanHost } from "./helpers/realPlanAuth";
import { randomUUID } from "node:crypto";
import { assertPrivateResponses } from "./helpers/privacyResponse";

// The anonymous contexts must never inherit the host account or member cookie.

const SECRET_TITLE = "Karan private stag blowout 12345";

test("anonymous plan surfaces never leak the route, venues, or title", async ({ page, playwright, ownClientIp }, info) => {
  const host = await seedRealPlanHost(page);
  try {
    await completeRealPlanHostOnboarding(page);
    const request = page.context().request;
    // Real venues so the created Plan has a genuine three-stop route to hide.
    const venues = ((await (await request.get("/data/venues_slim.json")).json() as { rows: Array<{ id: string; name: string }> }).rows).filter((venue) => !isNonPublicVenueName(venue.name)).slice(0, 3);
    expect(venues.length).toBe(3);

    // The creating context holds the HttpOnly member cookie; we never read the
    // anonymous surfaces through it.
    const created = await request.post("/api/plans", {
      headers: { authorization: `Bearer ${host.accessToken}`, "x-real-ip": ownClientIp, "idempotency-key": randomUUID() },
      data: {
        title: SECRET_TITLE,
        startTime: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
        creatorName: "Karan",
        stops: venues.map((v) => ({ venueId: v.id, venueName: v.name })),
      },
    });
    expect(created.status()).toBe(201);
    const creation = await created.json() as { memberToken: string; plan: { plan: { id: string } } };
    const id = creation.plan.plan.id;
    expect(creation.memberToken).toEqual(expect.any(String));

    const forbidden = [SECRET_TITLE, host.userId, creation.memberToken, ...venues.map((v) => v.name), ...venues.map((v) => v.id)];
    const assertClean = (body: string, where: string) => {
      for (const token of forbidden) {
        expect(body, `${where} must not contain "${token}"`).not.toContain(token);
      }
    };

    // A genuinely anonymous context - no member cookie, exactly like an uninvited
    // link recipient or a crawler.
    const anon = await playwright.request.newContext({ baseURL: info.project.use.baseURL });
    try {
      // 1. Anonymous page HTML: preview only, no route serialized into the RSC.
      const pageHtml = await (await anon.get(`/plan/${id}`)).text();
      assertClean(pageHtml, "page HTML");
      expect(pageHtml).not.toContain('"stops"');

      // 2. Anonymous plan API → preview projection.
      const apiBody = await (await anon.get(`/api/plans/${id}`)).text();
      assertClean(apiBody, "plan API");
      expect(apiBody).toContain('"visibility":"preview"');

      // 3. Anonymous recap API → preview projection, no venue/pint detail.
      const recapBody = await (await anon.get(`/api/plans/${id}/recap`)).text();
      assertClean(recapBody, "recap API");
      expect(recapBody).toContain('"visibility":"preview"');

      // 4. Anonymous get-in API → no venue/route detail leaks through the
      //    per-stop estimate surface (§4.10 boundary list).
      const getin = await anon.get(`/api/plans/${id}/getin`);
      const getinBody = await getin.text();
      assertClean(getinBody, "get-in API");
      await assertPrivateResponses(info.outputPath("privacy"), [pageHtml, apiBody, recapBody, getinBody], forbidden);

      // 5. OG card still renders (image); preview-safe by construction.
      const card = await anon.get(`/api/plan-card?id=${id}`);
      expect(card.ok()).toBe(true);
    } finally {
      await anon.dispose();
    }
  } finally {
    await host.cleanup();
  }
});
