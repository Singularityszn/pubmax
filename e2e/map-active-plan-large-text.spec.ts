import { isNonPublicVenueName } from "@/lib/venueKindFilters";
import { expect, test } from "@playwright/test";

import { openMobileMapLayers } from "@/e2e/helpers/mobileMapShell";
import { installNativeShell } from "@/e2e/helpers/nativeShell";

// Chromium models iOS typography with a fixed root and Android with a larger
// root. Native text scaling and WebView painting require separate native proof.
test.use({
  viewport: { width: 390, height: 844 },
  serviceWorkers: "block",
  isMobile: true,
  hasTouch: true,
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
});
test.setTimeout(90_000);

for (const platform of ["ios", "android"] as const) {
  for (const theme of ["light", "dark"] as const) {
    for (const state of ["active", "picked"] as const) {
      test(`${platform} text layout model contains the ${state} plan in ${theme}`, async ({ page, request }, testInfo) => {
        await installNativeShell(page, platform);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        const response = await request.get("/data/venues_slim.json");
        expect(response.ok()).toBe(true);
        const { rows } = await response.json() as { rows: Array<{ id: string; name: string }> };
        const venues = rows.filter((venue) => !isNonPublicVenueName(venue.name)).slice(0, 3);
        const id = "00000000-0000-4000-8000-000000000085";
        const startTime = new Date().toISOString();
        await page.route(`**/api/plans/${id}`, (route) => route.fulfill({
          json: {
            plan: { id, startTime, title: "Geometry proof" },
            stops: venues.map((venue, order) => ({
              id: `stop-${order}`, venueId: venue.id, venueName: venue.name, order,
            })),
            members: [],
          },
        }));
        await page.addInitScript(({ theme, state, id, startTime }) => {
          localStorage.setItem("pubmax-theme", theme);
          localStorage.setItem("pubmax-tour-v1-done", "1");
          localStorage.setItem("pubmax-tour-v2-done", "1");
          localStorage.setItem("pubmax_onboarding_dismissed", "1");
          sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
          localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
          localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
          localStorage.setItem("pubmax:e2e-defer-shell:v1", "now");
          if (state === "active") {
            localStorage.setItem("pubmax_active_plan", JSON.stringify({
              version: 1, id, startTime, stopIndex: 0, role: "host",
              endingPreview: null, palContext: null,
            }));
          }
        }, { theme, state, id, startTime });
        await page.goto(state === "picked" ? `/map?mode=build&pubs=${venues[0]!.id}` : "/map");
        const layers = await openMobileMapLayers(page);
        const launch = layers.locator(".mobilePlannerLaunch");
        await expect(launch).toHaveText(state === "active" ? "3-stop plan" : "1 stop picked", { timeout: 60_000 });
        await page.evaluate(() => document.fonts.ready);
        await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; }" });

        for (const width of [320, 390]) {
          await page.setViewportSize({ width, height: 844 });
          for (const scale of [1, 1.3, 1.5, 2]) {
            const geometry = await launch.evaluate(async (node, { scale, platform }) => {
              const root = document.documentElement;
              root.setAttribute("data-text-scale", scale >= 1.3 ? "large" : "");
              root.style.fontSize = platform === "android" ? `${scale * 100}%` : "100%";
              if (platform === "ios") root.style.setProperty("--native-text-layout-scale", String(scale));
              else root.style.removeProperty("--native-text-layout-scale");
              const elements = [node as HTMLElement, ...node.querySelectorAll<HTMLElement>("*")];
              for (const element of elements) {
                element.style.removeProperty("font-size");
                element.style.removeProperty("line-height");
              }
              const baseFont = parseFloat(getComputedStyle(node).fontSize);
              if (platform === "ios") {
                const typography = elements.map((element) => {
                  const style = getComputedStyle(element);
                  return { element, font: parseFloat(style.fontSize), line: parseFloat(style.lineHeight) };
                });
                for (const { element, font, line } of typography) {
                  element.style.fontSize = `${font * scale}px`;
                  if (Number.isFinite(line)) element.style.lineHeight = `${line * scale}px`;
                }
              }
              await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
              node.scrollIntoView({ block: "nearest" });
              const box = node.getBoundingClientRect();
              const labels = document.createRange();
              labels.selectNodeContents(node);
              const text = labels.getBoundingClientRect();
              return {
                rootFont: parseFloat(getComputedStyle(root).fontSize),
                font: parseFloat(getComputedStyle(node).fontSize),
                baseFont,
                door: { top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height },
                labels: { top: text.top, bottom: text.bottom, left: text.left, right: text.right },
                clipped: node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1,
                viewport: innerWidth,
                hit: node.contains(document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2)),
              };
            }, { scale, platform });
            expect(geometry.rootFont).toBe(16 * (platform === "android" ? scale : 1));
            expect(geometry.font).toBeCloseTo(geometry.baseFont * (platform === "ios" ? scale : 1));
            expect(geometry.labels.top).toBeGreaterThanOrEqual(geometry.door.top - 0.5);
            expect(geometry.labels.bottom).toBeLessThanOrEqual(geometry.door.bottom + 0.5);
            expect(geometry.labels.left).toBeGreaterThanOrEqual(geometry.door.left - 0.5);
            expect(geometry.labels.right).toBeLessThanOrEqual(geometry.door.right + 0.5);
            expect(geometry.clipped).toBe(false);
            expect(geometry.door.left).toBeGreaterThanOrEqual(0);
            expect(geometry.door.right).toBeLessThanOrEqual(geometry.viewport);
            expect(geometry.door.height).toBeGreaterThanOrEqual(44);
            expect(geometry.hit).toBe(true);
            if (scale === 2) {
              const name = `${platform}-${theme}-${state}-${width}-2x`;
              await testInfo.attach(`${name}-geometry`, {body: JSON.stringify(geometry), contentType: "application/json"});
              await testInfo.attach(name, {body: await page.screenshot(), contentType: "image/png"});
            }
          }
        }
        if (state === "picked") {
          await launch.click();
          await expect(page.locator('.mobileSheetPortal[data-sheet-kind="planner"]')).toBeVisible();
        }
      });
    }
  }
}
