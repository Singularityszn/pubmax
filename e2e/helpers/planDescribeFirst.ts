import { expect, type Locator, type Page, type Response } from "@playwright/test";

/**
 * The describe-first field on /plan, addressed by role and name.
 *
 * `getByLabel` matches an accessible name by substring. Since #1402 seated the
 * surface on the `Screen` primitive, the old field label also matched the
 * section itself, whose `aria-labelledby` name was the heading. Two different
 * names, one loose locator, and every caller answered a strict-mode violation.
 * Role plus name keeps the one control the caller means.
 */
export function describeFirstQuery(page: Page): Locator {
  return page.getByRole("textbox", { name: "Where, how many, what budget" });
}

/**
 * "Plan it" submits the suggestion form after "Describe your night" opens it. The
 * create sheet keeps "Describe your night" behind its More door.
 * "Make a plan" belongs to the full composer's concierge field.
 */
export function describeFirstSubmit(page: Page): Locator {
  return page.getByRole("button", { name: "Plan it", exact: true });
}

/** Leaves the "Plan a night" form for the sheet where the reader picks each pub. */
export async function pickOwnPubs(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Pick pubs", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Find a pub" });
  await expect(search).toBeVisible();
  return search;
}

export async function openPlanSuggestions(page: Page): Promise<void> {
  const entry = page.getByRole("button", { name: "Describe your night", exact: true });
  const more = page.locator("details.planMore > summary");
  const query = describeFirstQuery(page);
  await expect(more.or(query).first()).toBeVisible();
  // A native disclosure, so it opens before hydration too. An account switch
  // mounts a new sheet with the door closed, so the open is tried again. On a
  // busy machine a tap can open the field and still time out, so look first.
  await expect(async () => {
    if (await query.isVisible()) return;
    if (!(await entry.isVisible())) await more.click();
    await entry.click({ timeout: 2_000 });
  }).toPass();
}

/**
 * Open suggestions from the create sheet's More door before opening Options.
 * The native details element needs no React state to open.
 */
export async function openDescribeFirstOptions(page: Page): Promise<void> {
  await openPlanSuggestions(page);
  const options = page.locator(".planDescribeFirst__options");
  if (!(await options.evaluate((node) => (node as HTMLDetailsElement).open))) {
    await options.locator("summary").click();
  }
}

/**
 * Choose how many pubs the night visits. A tap that lands before React
 * attaches is dropped, so the tap itself is retried until the control answers,
 * which also makes this the wait for a hydrated composer.
 */
export async function chooseDescribeFirstStopCount(
  page: Page,
  stopCount: number,
  timeout = 20_000,
): Promise<void> {
  const group = page.getByRole("group", { name: "Number of stops" });
  const count = group.locator("output");
  await expect(async () => {
    await openDescribeFirstOptions(page);
    const difference = stopCount - Number(await count.innerText());
    const change = group.getByRole("button", { name: difference > 0 ? "Add a stop" : "Remove a stop" });
    for (let step = 0; step < Math.abs(difference); step++) await change.click();
    await expect(count).toHaveText(String(stopCount));
  }).toPass({ timeout });
}

/**
 * Plan a pub crawl, tap "Plan it", and hand back the planner's answer.
 *
 * PlanDescribeFirst keeps the field read-only and its controls aria-disabled
 * until the composer is ready. Playwright's fill waits for an editable field.
 * Its click waits for an enabled control, so both reach the composer that
 * will keep them, and the route is asked for exactly once.
 */
export async function sortDescribeFirst(
  page: Page,
  query: string,
  { stopCount }: { stopCount?: number } = {},
): Promise<Response> {
  await openPlanSuggestions(page);
  await describeFirstQuery(page).fill(query);
  if (stopCount !== undefined) await chooseDescribeFirstStopCount(page, stopCount);
  const generation = page.waitForResponse((response) =>
    response.request().method() === "POST"
    && new URL(response.url()).pathname === "/api/plans/generate");
  await describeFirstSubmit(page).click();
  return generation;
}
