import { isNonPublicVenueName } from "@/lib/venueKindFilters";
import { randomUUID } from "node:crypto";

import { test, expect } from "./helpers/ownClientIp";
import { assertPrivateResponses } from "./helpers/privacyResponse";
import { completeRealPlanHostOnboarding, seedRealPlanHost } from "./helpers/realPlanAuth";

// Both the claimed seat and its account read credential are required.
// The anonymous half stays in plan-privacy-boundary.spec.ts.

test("host and joined guest both see the route; a stranger sees the preview", async ({ page, browser, playwright, ownClientIp }, info) => {
  const hostAccount = await seedRealPlanHost(page);
  try {
    const hostHandle = await completeRealPlanHostOnboarding(page);
    await expect.poll(async () => (await page.context().cookies()).some((cookie) => cookie.name === "pubmax_session_read")).toBe(true);
    const request = page.context().request;
    const headers = { "x-real-ip": ownClientIp };
    const venues = ((await (await request.get("/data/venues_slim.json")).json() as { rows: Array<{ id: string; name: string }> }).rows).filter((venue) => !isNonPublicVenueName(venue.name)).slice(0, 3);
    expect(venues.length).toBe(3);

    const created = await request.post("/api/plans", {
      headers: { ...headers, authorization: `Bearer ${hostAccount.accessToken}`, "idempotency-key": randomUUID() },
      data: {
        title: "Members see the route",
        startTime: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
        creatorName: "Host",
        stops: venues.map((v) => ({ venueId: v.id, venueName: v.name })),
      },
    });
    expect(created.status()).toBe(201);
    const creation = await created.json() as { memberToken: string; plan: { plan: { id: string } } };
    const id = creation.plan.plan.id;

    // The host reads through the server-issued account and member cookies.
    const hostBody = await (await request.get(`/api/plans/${id}`)).text();
    const host = JSON.parse(hostBody);
    expect(host.visibility).toBeUndefined();
    expect(Array.isArray(host.stops)).toBe(true);
    expect(host.stops.length).toBe(3);
    expect(hostBody).toContain(venues[0].name);
    expect(typeof host.inviteToken).toBe("string");
    expect(host.crew.map((member: { name: string }) => member.name)).toContain(`@${hostHandle}`);
    const forbidden = ["Members see the route", hostAccount.userId, creation.memberToken, host.inviteToken,
      ...venues.flatMap((venue) => [venue.id, venue.name])];
    const assertPreview = async (api: typeof request, label: string) => {
      const response = await api.get(`/api/plans/${id}`);
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toContain("no-store");
      const body = await response.text();
      expect(JSON.parse(body)).toMatchObject({ visibility: "preview", stopCount: 3 });
      for (const key of ["stops", "crew", "inviteToken", "hostUserId"]) expect(JSON.parse(body)).not.toHaveProperty(key);
      await assertPrivateResponses(info.outputPath(label), [body], forbidden);
    };

    const stranger = await playwright.request.newContext({ baseURL: info.project.use.baseURL });
    try {
      await assertPreview(stranger, "stranger");
      // A leftover claimed seat alone cannot expose its former account's Plan.
      const memberCookies = (await page.context().cookies()).filter((cookie) => cookie.name === `pubmax_plan_member_${id}`);
      expect(memberCookies).toHaveLength(1);
      const cookieOnly = await playwright.request.newContext({
        baseURL: info.project.use.baseURL, storageState: { cookies: memberCookies, origins: [] },
      });
      try {
        await assertPreview(cookieOnly, "signed-out-seat");
      } finally {
        await cookieOnly.dispose();
      }

      const guestContext = await browser.newContext({
        ...info.project.use, extraHTTPHeaders: { ...info.project.use.extraHTTPHeaders, ...headers },
      });
      try {
        const guestPage = await guestContext.newPage();
        const guestAccount = await seedRealPlanHost(guestPage);
        try {
          const guestHandle = await completeRealPlanHostOnboarding(guestPage);
          await expect.poll(async () => (await guestContext.cookies()).some((cookie) => cookie.name === "pubmax_session_read")).toBe(true);
          const guest = guestContext.request;
          await guestContext.addCookies(memberCookies);
          await assertPreview(guest, "other-account-seat");
          await guestContext.clearCookies({ name: `pubmax_plan_member_${id}` });

          const joined = await guest.post(`/api/plans/${id}/join`, {
            headers: { ...headers, authorization: `Bearer ${guestAccount.accessToken}`, "idempotency-key": randomUUID() },
            data: { name: "Guest", inviteToken: host.inviteToken },
          });
          expect(joined.status()).toBe(200);
          expect((await guestContext.cookies()).some((cookie) => cookie.name === `pubmax_plan_member_${id}`)).toBe(true);

          const guestBody = await (await guest.get(`/api/plans/${id}`)).text();
          const guestState = JSON.parse(guestBody);
          expect(guestState.visibility).toBeUndefined();
          expect(guestState.stops.length).toBe(3);
          expect(guestBody).toContain(venues[0].name);
          const afterJoin = await (await request.get(`/api/plans/${id}`)).json();
          expect(afterJoin.crew.map((member: { name: string }) => member.name)).toContain(`@${guestHandle}`);
          forbidden.push(guestAccount.userId, `@${guestHandle}`);
          await assertPreview(stranger, "stranger-after-join");
        } finally {
          await guestAccount.cleanup();
        }
      } finally {
        await guestContext.close();
      }
    } finally {
      await stranger.dispose();
    }
  } finally {
    await hostAccount.cleanup();
  }
});
