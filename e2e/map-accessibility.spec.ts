import { expect, test, type Locator, type Page } from "@playwright/test";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

const DESKTOP = { width: 1440, height: 900 };
// The widest screen the floating List view still opens on. From 1024px the
// venue list is the column beside the map (components/map/MapSplitList.tsx),
// which re-reads the view once the camera settles; the floating list follows
// the camera frame by frame, and these width-specific cases pin that.
const NARROW_DESKTOP = { width: 1000, height: 900 };

async function dismissFirstRunChrome(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
}

async function tabTo(page: Page, target: Locator, maxTabs = 80): Promise<void> {
  for (let index = 0; index < maxTabs; index += 1) {
    if (await target.evaluate((node) => node === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

async function openVenueListFromLayers(page: Page): Promise<void> {
  const layers = page.getByRole("button", { name: /Map layers:/ });
  await expect(layers).toBeVisible({ timeout: 30_000 });
  const list = page.getByRole("button", { name: "List view" });
  const firstVenue = page.locator(".mapVenueListItem").first();
  // Layers opens from the toolbar; pointer taps can race hydration (e2e/AGENTS.md).
  await expect(async () => {
    await layers.focus();
    await page.keyboard.press("Enter");
    await expect(list).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  // List view lives in that popover; same hydration idiom as the control above.
  await list.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('.mapVenueList--open, .mobileSheetPortal[data-sheet-kind="venue-list"]')).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => firstVenue.count(), { timeout: 90_000 }).toBeGreaterThan(0);
  await expect(firstVenue).toBeVisible();
}

/**
 * From 1024px the list beside the map is the venue list, and Layers' List view
 * hands keyboard focus to its current row.
 */
async function focusSplitListWithKeyboard(page: Page): Promise<Locator> {
  const layers = page.getByRole("button", { name: /Map layers:/ });
  await expect(layers).toBeVisible({ timeout: 30_000 });
  // The rows land once the map has projected its first view.
  await expect
    .poll(() => page.locator(".mapSplitListRow").count(), { timeout: 90_000 })
    .toBeGreaterThan(0);
  await tabTo(page, layers);
  await page.keyboard.press("Enter");
  const list = page.getByRole("button", { name: "List view" });
  await expect(list).toBeVisible();
  await tabTo(page, list);
  await page.keyboard.press("Enter");

  const focusedVenue = page.locator(".mapSplitList .mapSplitListRow:focus");
  await expect(focusedVenue).toHaveCount(1);
  const venueId = await focusedVenue.getAttribute("data-venue-id");
  expect(venueId).toBeTruthy();
  const venue = page.locator(`.mapSplitListRow[data-venue-id=${JSON.stringify(venueId)}]`);
  await expect(venue).toBeFocused();
  return venue;
}

async function openVenueListWithKeyboard(page: Page): Promise<Locator> {
  const layers = page.getByRole("button", { name: /Map layers:/ });
  await expect(layers).toBeVisible({ timeout: 30_000 });
  await tabTo(page, layers);
  await page.keyboard.press("Enter");
  const list = page.getByRole("button", { name: "List view" });
  await expect(list).toBeVisible();
  await tabTo(page, list);
  await page.keyboard.press("Enter");

  // The pub stream can reorder the first row while focus correctly stays on
  // the venue the keyboard reader reached. Follow that venue, not its index.
  const focusedVenue = page.locator(".mapVenueListItem:focus");
  await expect(focusedVenue).toHaveCount(1);
  const venueId = await focusedVenue.getAttribute("data-venue-id");
  expect(venueId).toBeTruthy();
  const venue = page.locator(`.mapVenueListItem[data-venue-id=${JSON.stringify(venueId)}]`);
  await expect(venue).toBeFocused();
  return venue;
}

test.describe("map keyboard and screen-reader venue path", () => {
  test.use({ serviceWorkers: "block" });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dismissFirstRunChrome(page);
  });

  test("tabs into venue list and opens a named venue without canvas hit-testing", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto("/map");

    const firstVenue = await focusSplitListWithKeyboard(page);
    const venueName = (await firstVenue.locator(".mapSplitListRowName").innerText()).trim();
    const venueId = await firstVenue.getAttribute("data-venue-id");
    const accessibleName = await firstVenue.getAttribute("aria-label");

    expect(venueName.length).toBeGreaterThan(0);
    expect(venueId).toBeTruthy();
    expect(accessibleName).toBeNull();
    // A screen reader hears the row's price in its name.
    await expect(firstVenue).toHaveAccessibleName(/£\d+\.\d{2}/);

    await page.keyboard.press("Enter");

    const drawer = page.locator(".mapDrawer.right.open");
    await expect(drawer).toBeVisible();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("sel"))
      .toBe(venueId);
  });

  test("updates open venue list after map movement and a venue-kind filter", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize(NARROW_DESKTOP);
    await page.goto("/map");
    await openVenueListWithKeyboard(page);

    const wrap = page.locator(".mapCanvasWrap");
    // The first focused row precedes completion of the viewport's pub stream.
    await expect(wrap).toHaveAttribute("data-uk-base-status", "ready", {
      timeout: 20_000,
    });
    const beforeBaseCount = Number(await wrap.getAttribute("data-uk-base-count"));
    expect(beforeBaseCount).toBeGreaterThan(0);
    const rows = page.locator(".mapVenueListItem");
    // The list counts the unlisted pubs only once their rows have joined it.
    await expect(rows.and(page.locator('[data-venue-id^="venue-uk-"]')).first()).toBeAttached();
    const venuesInView = page.getByRole("group", { name: /venues on the map$/ }).getByRole("status");
    const inViewCount = async () => Number((await venuesInView.innerText()).match(/^(\d+) venues?$/)?.[1] ?? NaN);
    const beforeInView = await inViewCount();
    expect(beforeInView).toBeGreaterThan(0);
    const beforeMoveIds = await rows.evaluateAll((items) =>
      items.map((item) => item.getAttribute("data-venue-id")),
    );
    const beforeMove = beforeMoveIds.length;
    expect(beforeMove).toBeGreaterThan(0);
    expect(beforeMoveIds.every(Boolean)).toBe(true);

    const zoomIn = page.getByRole("button", { name: "Zoom in", exact: true });
    await zoomIn.click();
    await zoomIn.click();
    await zoomIn.click();

    await expect
      .poll(
        () => wrap.evaluate((node, initialCount) => ({
          ready: node.getAttribute("data-uk-base-status") === "ready",
          narrowed: Number(node.getAttribute("data-uk-base-count")) < initialCount,
        }), beforeBaseCount),
        { timeout: 20_000 },
      )
      .toEqual({ ready: true, narrowed: true });
    await expect.poll(inViewCount, { timeout: 20_000 }).toBeLessThan(beforeInView);

    const barRows = rows.filter({
      has: page.locator(".mapVenueListItemMeta > span", { hasText: /^Bar$/ }),
    });
    await expect.poll(() => barRows.count()).toBeGreaterThan(0);
    const beforeFilter = await inViewCount();
    // The venue-type chips live in the toolbar's Filters panel (#1631).
    await page.getByRole("button", { name: /^Filters:/ }).click();
    const bars = page
      .getByRole("dialog", { name: "Filters" })
      .getByRole("button", { name: "Bars", exact: true });
    await expect(bars).toHaveAttribute("aria-pressed", "true");
    await bars.click();
    await expect(bars).toHaveAttribute("aria-pressed", "false");
    await expect.poll(inViewCount).toBeLessThan(beforeFilter);
    await expect(barRows).toHaveCount(0);

    // Nearest first from the same centre keeps the same top rows, so a pan proves the rows follow.
    await page.getByRole("button", { name: /^Filters:/ }).click();
    await expect(page.getByRole("dialog", { name: "Filters" })).toBeHidden();
    const rowIds = () => rows.evaluateAll((items) => items.map((item) => item.getAttribute("data-venue-id")));
    const beforePanIds = await rowIds();
    await page.locator(".maplibregl-canvas").first().focus();
    for (let press = 0; press < 3; press += 1) await page.keyboard.press("ArrowLeft");
    await expect.poll(rowIds, { timeout: 20_000 }).not.toEqual(beforePanIds);
  });

  test("drops old base-pub rows during a disjoint pan before the next shard fetch", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(NARROW_DESKTOP);
    await page.goto("/map");

    const canvas = page.locator(".maplibregl-canvas").first();
    const wrap = page.locator(".mapCanvasWrap");
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    await canvas.focus();
    for (let press = 0; press < 3; press += 1) {
      await page.keyboard.press("Equal");
      await page.waitForTimeout(1_400);
    }
    await expect
      .poll(
        async () => Number(await wrap.getAttribute("data-uk-base-count")),
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0);

    await openVenueListFromLayers(page);
    const baseRows = page.locator(
      '.mapVenueListItem[data-venue-id^="venue-uk-"]',
    );
    await expect.poll(() => baseRows.count(), { timeout: 20_000 }).toBeGreaterThan(0);
    const oldIds = new Set(
      await baseRows.evaluateAll((items) =>
        items.map((item) => item.getAttribute("data-venue-id") ?? ""),
      ),
    );

    // One quick multi-screen drag leaves the next 180 ms shard request
    // pending. DOM membership must still follow camera projection immediately.
    // Right of the open list's panel, which reaches about 352px in.
    for (let drag = 0; drag < 3; drag += 1) {
      await page.mouse.move(980, 500);
      await page.mouse.down();
      await page.mouse.move(370, 500);
      await page.mouse.up();
    }
    await page.waitForTimeout(50);

    const overlappingOldIds = await baseRows.evaluateAll(
      (items, ids) =>
        items
          .map((item) => item.getAttribute("data-venue-id") ?? "")
          .filter((id) => ids.includes(id)),
      [...oldIds],
    );
    expect(overlappingOldIds).toEqual([]);

    await expect.poll(() => baseRows.count(), { timeout: 20_000 }).toBeGreaterThan(0);
    await canvas.focus();
    // London opens already past UK_BASE_MIN_ZOOM (12). Three Minus presses
    // from a zoomed-in view often land back on that street-level camera, which
    // is still above the gate, so keep zooming until the wrap reports the
    // floor rather than assuming a fixed key count crossed it.
    await expect
      .poll(
        async () => {
          await page.keyboard.press("Minus");
          return wrap.getAttribute("data-uk-base-status");
        },
        { timeout: 20_000 },
      )
      .toBe("zoom_required");
    // MapLibre has settled below the layer floor, but the base stream's 180 ms
    // clear may still be pending on a loaded runner. Poll rather than a tight
    // fixed-timeout assertion so runner variance can't race the clear.
    await expect.poll(() => baseRows.count(), { timeout: 5_000 }).toBe(0);
  });

  test("keeps the desktop toolbar reachable and restores chosen venue on Escape", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await installDeterministicMapBasemap(page);
    await page.goto("/map");
    const canvas = page.locator(".maplibregl-canvas").first();
    await expect(canvas).toBeVisible({ timeout: 30_000 });

    // From 1024px the venue list is the column beside the map; keyboard Tab
    // into it is covered by the sibling spec. This case pins Escape on the
    // venue drawer with the list still beside it. The non-modal drawer also
    // keeps the toolbar live.
    await expect
      .poll(() => page.locator(".mapSplitListRow").count(), { timeout: 90_000 })
      .toBeGreaterThan(0);
    await expect(page.locator(".mapSplitList")).toHaveAttribute("aria-busy", "false");
    const chosenVenueId = await page.locator(".mapSplitListRow").first().getAttribute("data-venue-id");
    expect(chosenVenueId).toBeTruthy();
    const chosenVenue = page.locator(
      `.mapSplitListRow[data-venue-id="${chosenVenueId}"]`,
    );
    await chosenVenue.focus();
    await expect(chosenVenue).toBeFocused();
    await page.keyboard.press("Enter");

    const drawer = page.locator(".mapDrawer.right.open");
    const closeButton = drawer.getByRole("button", { name: /Close/ });
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("role", "dialog");
    await expect(drawer).toHaveAccessibleName("Pub detail");
    await expect(drawer).not.toHaveAttribute("aria-modal");
    await expect
      .poll(
        async () => closeButton.evaluate((node) => node === document.activeElement),
        { timeout: 30_000 },
      )
      .toBe(true);

    // A fold's <summary> takes Tab like a button, and the Overview's folds
    // now close the sheet under its board link, so they are counted too.
    const focusableSelector =
      'a[href]:visible, button:not([disabled]):visible, summary:visible, input:not([disabled]):visible, select:not([disabled]):visible, textarea:not([disabled]):visible, [tabindex]:not([tabindex="-1"]):visible';
    const focusables = drawer.locator(focusableSelector);
    const focusEdge = async (edge: "first" | "last") => {
      await focusables.evaluateAll((elements, edge) => {
        const shown = elements.filter((element) => element.checkVisibility());
        const target = edge === "first" ? shown[0] : shown.at(-1);
        (target as HTMLElement | undefined)?.focus();
      }, edge);
    };
    const expectEdgeFocused = async (edge: "first" | "last") => {
      await expect.poll(() => focusables.evaluateAll((elements, edge) => {
        const shown = elements.filter((element) => element.checkVisibility());
        const target = edge === "first" ? shown[0] : shown.at(-1);
        return target !== undefined && target === document.activeElement;
      }, edge)).toBe(true);
    };
    const toolbar = page.locator(".mapToolbar");
    const toolbarFocusables = toolbar.locator(focusableSelector);
    const firstExemptFocusable = page.getByRole("link", { name: "Open PUBMAXX landing page", exact: true });
    const lastToolbarFocusable = toolbarFocusables.last();
    await expect(toolbar).toBeVisible();

    await focusEdge("last");
    await page.keyboard.press("Tab");
    await expect(firstExemptFocusable).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expectEdgeFocused("last");

    await focusEdge("first");
    await page.keyboard.press("Shift+Tab");
    await expect(lastToolbarFocusable).toBeFocused();
    await page.keyboard.press("Tab");
    await expectEdgeFocused("first");

    // Traverse the exempt header and toolbar, then use Filters with keys.
    await focusEdge("last");
    await page.keyboard.press("Tab");
    await expect(firstExemptFocusable).toBeFocused();
    const filters = toolbar.locator(".mapVenueKindFilterBtn");
    await tabTo(page, filters);
    await page.keyboard.press("Enter");
    await expect(filters).toHaveAttribute("aria-expanded", "true");
    await expect(drawer).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(filters).toHaveAttribute("aria-expanded", "false");

    await closeButton.focus();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(chosenVenue).toBeFocused({ timeout: 15_000 });
  });

  test("returns Escape focus to a keyboard-selected search result", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto("/map");

    const search = page.locator("#mapSearchInput");
    await expect(search).toBeVisible({ timeout: 30_000 });
    await search.fill("Dolphin");
    const listbox = page.getByRole("listbox", { name: "Search suggestions" });
    // Wait for the cross-city result. A positional pick can select a London
    // pub before the national index loads and miss the full-navigation path.
    const highlightedVenue = listbox.locator(
      '[role="option"][data-venue-id="venue-glw-q7pz7s"]',
    );
    await expect(highlightedVenue).toBeVisible({ timeout: 30_000 });
    await expect(search).toHaveAttribute("aria-busy", "false");
    await expect(listbox.getByRole("group", { name: "Venues", exact: true })
      .getByRole("option")).toHaveCount(3);
    const highlightedVenueId = await highlightedVenue.getAttribute("data-venue-id");
    expect(highlightedVenueId).toBeTruthy();
    await search.focus();
    for (let index = 0; index < 80; index += 1) {
      if (await highlightedVenue.getAttribute("aria-selected") === "true") break;
      await page.keyboard.press("ArrowDown");
    }
    await expect(highlightedVenue).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("sel"))
      .toBe(highlightedVenueId);
    await expect.poll(() => new URL(page.url()).pathname).toBe("/map/glasgow");

    const drawer = page.locator(".mapDrawer.right.open");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("tab", { name: "Overview", exact: true })).toBeVisible();
    await expect(search).toBeVisible();
    await expect(
      drawer.getByRole("button", { name: /Close/ }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("sel"))
      .toBeNull();
    await expect(search).toBeFocused();
  });

  test("keyboard search selects a pub before a matching area", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto("/map");

    const search = page.locator("#mapSearchInput");
    await expect(search).toBeVisible({ timeout: 30_000 });
    await search.fill("Blackfriar");

    const listbox = page.getByRole("listbox", { name: "Search suggestions" });
    const venue = listbox
      .getByRole("group", { name: "Venues", exact: true })
      .getByRole("option", { name: /The Blackfriar/i });
    const area = listbox
      .getByRole("group", { name: "Areas", exact: true })
      // The Areas group also lists Blackfriars station.
      .getByRole("option", { name: /^Blackfriars City of London\b/i });
    await expect(venue).toBeVisible();
    await expect(area).toBeVisible();
    const venueId = await venue.getAttribute("data-venue-id");
    expect(venueId).toBeTruthy();
    const venueOptionIndex = await listbox
      .getByRole("option")
      .evaluateAll(
        (options, id) =>
          options.findIndex(
            (option) => option.getAttribute("data-venue-id") === id,
          ),
        venueId,
      );
    const areaOptionIndex = await listbox
      .getByRole("option")
      .evaluateAll((options) =>
        options.findIndex(
          (option) =>
            option.textContent?.includes("Blackfriars") &&
            !option.hasAttribute("data-venue-id"),
        ),
      );
    expect(venueOptionIndex).toBeGreaterThanOrEqual(0);
    expect(areaOptionIndex).toBeGreaterThan(venueOptionIndex);

    await search.focus();
    for (let index = 0; index <= venueOptionIndex; index += 1) {
      await page.keyboard.press("ArrowDown");
    }
    await expect(search).toHaveAttribute(
      "aria-activedescendant",
      (await venue.getAttribute("id")) ?? "",
    );
    await page.keyboard.press("Enter");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("sel"))
      .toBe(venueId);
  });

  test("keeps a rapid reselection open after close history settles", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    // The floating List view's own row ids are what focus returns to, and it
    // opens below 1024px only.
    await page.setViewportSize(NARROW_DESKTOP);
    await page.goto("/map");
    // Let one frame elapse between requesting Back and the browser traversal.
    await page.evaluate(() => {
      const back = window.history.back.bind(window.history);
      window.history.back = () => { window.requestAnimationFrame(back); };
    });

    const firstVenue = await openVenueListWithKeyboard(page);
    const firstVenueId = await firstVenue.getAttribute("data-venue-id");
    expect(firstVenueId).toBeTruthy();
    await page.keyboard.press("Enter");
    const drawer = page.locator(".mapDrawer.right.open");
    await expect(drawer).toBeVisible();
    await expect(page).toHaveURL((url) => url.searchParams.get("sel") === firstVenueId);
    const closed = page.waitForURL((url) => !url.searchParams.has("sel"));
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(firstVenue).toBeFocused();
    await expect(firstVenue).toBeInViewport({ ratio: 1 });
    // Closing the drawer restores the camera and can replace the first page.
    const nextRow = page.locator(
      `.mapVenueListItem:not([data-venue-id=${JSON.stringify(firstVenueId)}])`,
    ).first();
    await nextRow.focus();
    const secondVenueId = await page.locator(".mapVenueListItem:focus").getAttribute("data-venue-id");
    expect(secondVenueId).toBeTruthy();
    expect(secondVenueId).not.toBe(firstVenueId);
    await page.keyboard.press("Enter");

    // Reselect as soon as focus returns, then check the result after Back.
    await closed;
    await expect(drawer).toBeVisible();
    await expect(page).toHaveURL((url) => url.searchParams.get("sel") === secondVenueId);

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id ?? ""))
      .toBe(`map-venue-list-item-${secondVenueId}`);
    await expect(page.locator(".mapVenueListItem:focus")).toBeInViewport({ ratio: 1 });
  });

});
