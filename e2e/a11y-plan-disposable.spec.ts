import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";

import { runAccessibilityGate } from "./accessibilityGate";
import { readFocus, type FocusReport } from "./helpers/keyboardFocus";
import { expect, test } from "./helpers/ownClientIp";
import { completeRealPlanHostOnboarding, seedRealPlanHost } from "./helpers/realPlanAuth";
import { storeThemeChoice } from "./helpers/themeClock";

const VIEWPORTS = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];
const THEMES = ["light", "dark"] as const;

async function createPlan(page: Page, accessToken: string, ownClientIp: string): Promise<string> {
  // This request context puts the host's HttpOnly member cookie in the browser.
  const api = page.context().request;
  const headers = { authorization: `Bearer ${accessToken}`, "x-real-ip": ownClientIp };
  const created = await api.post("/api/plans", {
    headers: { ...headers, "idempotency-key": randomUUID() },
    data: {
      title: "Accessibility gate crawl",
      startTime: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
      creatorName: "Gate host",
      stops: [
        { venueId: "venue-xjf3n0", venueName: "Arnos Arms" },
        { venueId: "venue-1f5ygjb", venueName: "The Bohemia" },
        { venueId: "venue-3h52h", venueName: "The Elephant Inn" },
      ],
    },
  });
  expect(created.status()).toBe(201);
  const body = await created.json() as { memberToken: string; plan: { plan: { id: string } } };
  const planId = body.plan.plan.id;
  const ready = await api.patch(`/api/plans/${planId}`, {
    headers: { "x-real-ip": ownClientIp },
    data: {
      memberToken: body.memberToken,
      status: "ready",
      context: {
        nightArea: "clapham", daypart: "evening", partyType: "friends", groupSize: 3, budget: "value",
      },
    },
  });
  expect(ready.status()).toBe(200);
  return planId;
}

test.describe("axe: a shared Plan reads for its host and for a guest", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      test.describe(`${viewport.width} ${theme}`, () => {
        test.use({ viewport, colorScheme: theme, reducedMotion: "reduce" });

        for (const role of ["host", "guest with no seat"] as const) {
          test(`as the ${role}`, async ({ page, browser, ownClientIp }, testInfo) => {
            await storeThemeChoice(page, theme);
            const host = await seedRealPlanHost(page);
            try {
              await completeRealPlanHostOnboarding(page);
              const planId = await createPlan(page, host.accessToken, ownClientIp);
              const guestContext = role === "host" ? null : await browser.newContext({
                ...testInfo.project.use,
                viewport,
                colorScheme: theme,
                reducedMotion: "reduce",
                extraHTTPHeaders: { "x-real-ip": ownClientIp },
              });
              try {
                const target = guestContext ? await guestContext.newPage() : page;
                if (guestContext) await storeThemeChoice(target, theme);
                // The first restore can be cancelled when Supabase answers, so read one that completed.
                const session = target.waitForResponse(async (response) => response.request().method() === "GET"
                  && new URL(response.url()).pathname === `/api/plans/${planId}/session`
                  && await response.finished() === null);
                await target.goto(`/plan/${planId}`);
                expect(await (await session).json()).toMatchObject(
                  role === "host" ? { active: true, role: "host" } : { active: false },
                );
                const heading = role === "host"
                  ? target.getByRole("heading", { level: 1, name: "Accessibility gate crawl", exact: true })
                  : target.getByRole("heading", { level: 1, name: /^Your night out/ });
                await expect(heading).toBeVisible();
                const hostControl = target.getByRole("button", { name: "Copy invite link", exact: true });
                if (role === "host") await expect(hostControl).toBeVisible();
                else await expect(hostControl).toHaveCount(0);
                await expect(target.locator("html")).toHaveAttribute("data-theme", theme);
                await runAccessibilityGate({ page: target, testInfo, label: `${role} at ${viewport.width} ${theme}` });
              } finally {
                await guestContext?.close();
              }
            } finally {
              await host.cleanup();
            }
          });
        }
      });
    }
  }
});

test("share and join: a Plan's own page is operable from the keyboard", async ({
  page,
  ownClientIp,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await storeThemeChoice(page, "light");
  const host = await seedRealPlanHost(page);
  try {
    await completeRealPlanHostOnboarding(page);
    const planId = await createPlan(page, host.accessToken, ownClientIp);
    const session = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).pathname === `/api/plans/${planId}/session`,
    );
    await page.goto(`/plan/${planId}`);
    expect(await (await session).json()).toMatchObject({
      active: true,
      role: "host",
    });
    await expect(
      page.getByRole("button", { name: "Copy invite link", exact: true }),
    ).toBeVisible();

    // Every control on the shared surface has to be reachable AND show focus.
    const reports: FocusReport[] = [];
    for (let step = 0; step < 40; step += 1) {
      await page.keyboard.press("Tab");
      const focus = await readFocus(page);
      if (focus) reports.push(focus);
    }
    expect(
      reports.length,
      "the Plan page has reachable controls",
    ).toBeGreaterThan(3);
    expect(
      reports
        .filter((report) => !report.hasFocusIndicator)
        .map((report) => `${report.tag}.${report.className} "${report.name}"`),
      "every focused control paints a focus indicator",
    ).toEqual([]);
  } finally {
    await host.cleanup();
  }
});
