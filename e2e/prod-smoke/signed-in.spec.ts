import { expect, test, type Page } from "@playwright/test";

import { openOverviewFold } from "../helpers/overviewFolds";
import { describeFirstQuery, describeFirstSubmit, openPlanSuggestions } from "../helpers/planDescribeFirst";
import { untilNoFirewallDeny, untilNot429 } from "./firewall";
import { asReturningVisitor, evidence, watchFirewall, watchPageErrors } from "./smokeSession";

// The signed-in half of the production smoke suite: one session for the
// dedicated smoke account, walked through sign in, Pub Pal, a Plan, a saved
// list and sign out. e2e/prod-smoke/README.md says how the account is made.
// Every write here is undone before the run ends, and the account holds no
// one else's data, so nothing a real person owns is ever touched.
const SIGNED_IN = Boolean(process.env.SMOKE_USER_HANDLE && process.env.SMOKE_USER_PASSWORD);
const HANDLE = process.env.SMOKE_USER_HANDLE ?? "";
const PASSWORD = process.env.SMOKE_USER_PASSWORD ?? "";

const SAVE_VENUE = { id: "venue-xjf3n0", name: "Arnos Arms" };
const SAVE_LIST = "Want to Visit";

test.describe.configure({ mode: "serial" });

test.describe("signed-in journeys", () => {
  test.skip(!SIGNED_IN, "Read-only run: SMOKE_USER_HANDLE and SMOKE_USER_PASSWORD are not set.");

  let page: Page;
  let assertNoPageErrors: () => void;
  let firewall: ReturnType<typeof watchFirewall>;
  // What this run created, so afterAll can undo it even when a journey fails.
  const created: { plan?: { id: string; memberToken: string }; saved?: boolean } = {};

  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    await asReturningVisitor(context);
    firewall = watchFirewall(context);
    page = await context.newPage();
    assertNoPageErrors = watchPageErrors(page);
  });

  test.afterAll(async () => {
    // Each undo runs on its own, so one that fails still leaves the other to run.
    const failures: unknown[] = [];
    const undos = [
      async () => {
        if (created.plan) await abandonPlan(page, created.plan);
      },
      async () => {
        if (created.saved) await setSave(page, false);
      },
    ];
    for (const undo of undos) {
      try {
        await undo();
      } catch (error) {
        failures.push(error);
      }
    }
    await page.context().close();
    if (failures.length) throw failures[0];
  });

  test("signs in with the smoke account", async () => {
    await page.goto("/login");
    await page.getByTestId("e2e-login-toggle").click();
    await page.getByTestId("e2e-login-handle").fill(HANDLE);
    await page.getByTestId("e2e-login-password").fill(PASSWORD);
    await page.getByTestId("e2e-login-submit").click();
    await expect(page.getByRole("heading", { name: "You are signed in" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Signed-in account" })).toBeVisible();
    await evidence(page, "signed-in");
  });

  test("Pub Pal answers a text request with a plan and venue cards", async () => {
    await page.goto("/pal/chat");
    const input = page.getByRole("textbox", { name: "Where, how many, what budget" });
    const ask = page.getByRole("button", { name: "Ask" });
    const request = "A pub crawl in Soho tonight at 7pm for three, not pricey";
    await expect(input).toBeEditable();
    await input.fill(request);
    await ask.click();
    await expect(page.locator(".palChatRow--user").last()).toHaveText(request);
    const reply = page.locator(".palChatRow--pal").last();
    await expect(page.locator(".palChatBubble--pending")).toHaveCount(0, { timeout: 90_000 });
    await expect(page.locator(".palChatBubble--error")).toHaveCount(0);
    await expect(reply.locator(".palChatBubble")).not.toBeEmpty();
    await expect(reply.locator(".palChatCard").first()).toBeVisible();
    await expect(
      reply.getByRole("list", { name: "Suggested actions" }).getByRole("link", { name: "Open in Plan" }),
    ).toBeVisible();
    await evidence(page, "pub-pal");
  });

  test("Pub Pal answers a message typed on its home page", async () => {
    // The welcome paints before the account's Pal is read, so only the read's
    // answer says whether this account has a Pal yet.
    const [palRead] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === "GET" && new URL(response.url()).pathname === "/api/pub-pal",
      ),
      page.goto("/pal"),
    ]);
    expect(palRead.ok(), "read the account's Pal").toBe(true);
    const { pal } = (await palRead.json()) as { pal: unknown };
    // A new account meets the five-step setup first. That is the journey a new
    // user takes, so the smoke account walks it on its first run and keeps the
    // Pal it made for every run after.
    if (!pal) await createPal(page);
    const message = page.getByRole("textbox", { name: "Message your Pub Pal" });
    // With no live voice session, the box hands the message to the written Pal.
    await message.fill("Two quiet pubs near Borough Market");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page).toHaveURL(/\/pal\/chat\?ask=/);
    await expect(page.locator(".palChatRow--user").last()).toHaveText("Two quiet pubs near Borough Market");
    const reply = page.locator(".palChatRow--pal").last();
    await expect(page.locator(".palChatBubble--pending")).toHaveCount(0, { timeout: 90_000 });
    await expect(page.locator(".palChatBubble--error")).toHaveCount(0);
    await expect(reply.locator(".palChatBubble")).not.toBeEmpty();
    await evidence(page, "pub-pal-home");
  });

  test("creates a Plan and locks it in", async () => {
    await page.goto("/plan");
    await openPlanSuggestions(page);
    await expect(describeFirstQuery(page)).toBeEditable();
    // Retry the tap only until it sends the request: once it lands, "Plan it"
    // gives way to the route, so a slow answer must be waited for, not re-tapped.
    await expect(async () => {
      await describeFirstQuery(page).fill("Quiet in Clapham for 4, not pricey");
      await Promise.all([
        page.waitForRequest(
          (request) =>
            request.method() === "POST" && new URL(request.url()).pathname === "/api/plans/generate",
          { timeout: 2_000 },
        ),
        describeFirstSubmit(page).click({ timeout: 2_000 }),
      ]);
    }).toPass({ timeout: 60_000 });
    await expect(
      page.getByText("3 stops we can stand behind, shaped by the outing you set."),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(`Shown on the invite as @${HANDLE}`, { exact: true })).toBeVisible();
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === "POST" && new URL(response.url()).pathname === "/api/plans",
        { timeout: 60_000 },
      ),
      page.getByRole("button", { name: "Lock it in" }).click(),
    ]);
    expect(response.status()).toBe(201);
    const body = (await response.json()) as { plan: { plan: { id: string } }; memberToken: string };
    created.plan = { id: body.plan.plan.id, memberToken: body.memberToken };
    await expect(page).toHaveURL(new RegExp(`/plan/${created.plan.id}(?:#share)?$`));
    await expect(page.getByRole("heading", { name: /Who.s in/ })).toBeVisible();
    await expect(page.getByText(`@${HANDLE}`, { exact: true }).first()).toBeVisible();
    await evidence(page, "plan-locked");
  });

  test("saves a venue to a list", async () => {
    // A run that died before its cleanup leaves the save behind, and the
    // control toggles, so remove that save before this run saves again.
    await setSave(page, false);
    created.saved = true;
    await setSave(page, true);
    // POST /api/saved-pubs answers 200 even when the write fails, so read the
    // list back to prove the save landed.
    expect(await hasSave(page), "the save is on the list").toBe(true);
    const publicList = await page.goto(`/u/${HANDLE}/lists/${encodeURIComponent(SAVE_LIST)}`);
    if (HANDLE.toLowerCase() === "pubmaxx_smoke") {
      expect(publicList?.status(), "the smoke account's list is private").toBe(404);
    } else {
      expect(publicList?.status(), "the seeded account's list is public").toBe(200);
      await expect(page.locator(".listDetailItem", { hasText: SAVE_VENUE.name })).toBeVisible();
    }
    await evidence(page, "saved-list");
  });

  test("the owner's profile respects account visibility", async () => {
    const profile = await page.goto("/u/you#saved-pubs");
    expect(profile?.status(), "the owner can open their profile").toBe(200);
    await expect(savedRow(page)).toBeVisible();
    if (HANDLE.toLowerCase() === "pubmaxx_smoke") {
      const visitor = await page.context().browser()!.newContext({ baseURL: new URL(page.url()).origin });
      try {
        const publicProfile = await visitor.request.get(`/u/${HANDLE}`);
        expect(publicProfile.status(), "the smoke account's profile is private").toBe(404);
      } finally {
        await visitor.close();
      }
    }
  });

  test("removes the save", async () => {
    // Undo here, while the session is still signed in: afterAll runs after
    // sign-out, when the save control can no longer write.
    await setSave(page, false);
    expect(await hasSave(page), "the save is removed").toBe(false);
    created.saved = false;
  });

  test("signs out", async () => {
    // The Plan is abandoned while the session still holds its capability.
    if (created.plan) {
      await abandonPlan(page, created.plan);
      created.plan = undefined;
    }
    // Sign out from the account card on /login. A return to /map reopens the
    // venue sheet the save journeys left open, and an open sheet makes the
    // site nav inert, so its account menu cannot be reached from there.
    await page.goto("/login");
    const account = page.getByRole("region", { name: "Signed-in account" });
    await account.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(account).toBeHidden();
    await expect(page.getByTestId("e2e-login-toggle")).toBeVisible();
    await evidence(page, "signed-out");
    assertNoPageErrors();
  });

  /** The owner's saved row for the smoke venue, read from their own profile. */
  function savedRow(target: Page) {
    return target
      .locator("#saved-pubs .savedList")
      .filter({ has: target.locator(".savedListName", { hasText: SAVE_LIST }) })
      .locator(".savedItem", { hasText: SAVE_VENUE.name });
  }

  async function hasSave(target: Page): Promise<boolean> {
    const response = await untilNot429(
      async () => {
        // A read started during the previous toggle can finish after the write.
        // Only trust a request that starts after this check begins.
        const [read] = await Promise.all([
          target.waitForRequest((request) => {
            const url = new URL(request.url());
            return (
              request.method() === "GET" &&
              url.pathname === "/api/saved-pubs" &&
              url.searchParams.get("handle") === HANDLE &&
              !url.searchParams.has("lists") &&
              Boolean(request.headers().authorization)
            );
          }),
          openSavePicker(target),
        ]);
        const answer = await read.response();
        if (!answer) throw new Error("The saved list request failed before receiving a response.");
        return answer;
      },
      (answer) => ({ status: answer.status(), headers: answer.headers(), url: answer.url() }),
    );
    expect(response.ok(), "read the saved list").toBe(true);
    const body = (await response.json()) as { saved: { venueId: string; listType: string }[] };
    return body.saved.some((row) => row.venueId === SAVE_VENUE.id && row.listType === SAVE_LIST);
  }

  /**
   * Bring the smoke venue's save to `want`, tapping the list chip only when the
   * list says otherwise. The step is repeated whole when the edge firewall
   * denied any response during it, and each try reads the list first, so a tap
   * that landed beside an unrelated deny is never undone by a second tap.
   */
  function setSave(target: Page, want: boolean) {
    return untilNoFirewallDeny(
      async () => {
        if ((await hasSave(target)) === want) return;
        await tapSaveChip(target);
      },
      firewall.denies,
      undefined,
      undefined,
      "the save journey",
    );
  }

  async function openSavePicker(target: Page) {
    const current = new URL(target.url());
    if (current.pathname !== "/map" || current.searchParams.get("sel") !== SAVE_VENUE.id) {
      await target.goto(`/map?sel=${SAVE_VENUE.id}`);
    }
    const sheet = target.getByRole("dialog", { name: "Pub detail" });
    // While the detail chunk loads, a pending summary shows the same heading and
    // is then replaced, so wait for the full panel's heading.
    const heading = sheet
      .locator(`section.venueInspector[data-venue-id="${SAVE_VENUE.id}"]`)
      .getByRole("heading", { name: SAVE_VENUE.name, exact: true });
    await heading.scrollIntoViewIfNeeded();
    await expect(heading).toBeInViewport();
    await openOverviewFold(sheet, "record");
    const picker = sheet.getByRole("region", { name: "Save this venue to a list" });
    if (await picker.isVisible()) {
      await picker.getByRole("button", { name: "Close", exact: true }).click();
    }
    await sheet.getByRole("button", { name: `Save ${SAVE_VENUE.name} to a list` }).click();
    return sheet;
  }

  async function tapSaveChip(target: Page) {
    const sheet = await openSavePicker(target);
    const chip = sheet
      .getByRole("region", { name: "Save this venue to a list" })
      .getByRole("button", { name: new RegExp(`^\\s*(?:✓\\s*)?${SAVE_LIST}\\s*$`) });
    await expect(chip).toBeEnabled();
    const wasSaved = await chip.getAttribute("aria-pressed");
    const [saved] = await Promise.all([
      target.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/api/saved-pubs",
      ),
      chip.click(),
    ]);
    expect(saved.ok()).toBe(true);
    await expect(chip).toHaveAttribute("aria-pressed", wasSaved === "true" ? "false" : "true");
  }
});

/**
 * The four-step Pub Pal setup a new account meets on /pal, with the defaults a
 * person who only wants to get going would keep. It ends on the Pal's home,
 * where the message box lives.
 */
async function createPal(page: Page) {
  await page.getByRole("button", { name: "Meet your Pub Pal" }).click();
  const next = page.getByRole("button", { name: "Continue" });
  await page.getByRole("textbox", { name: "Name" }).fill("Smoke");
  // Signal, chemistry and privacy keep their defaults.
  for (let step = 0; step < 3; step += 1) await next.click();
  await page.getByRole("button", { name: "Create my Pal" }).click();
  await expect(page.getByRole("textbox", { name: "Message your Pub Pal" })).toBeVisible();
}

/** Plans have no delete: abandoning is the end state a host can choose. */
async function abandonPlan(page: Page, plan: { id: string; memberToken: string }) {
  const answer = await untilNot429(
    () =>
      page.evaluate(async ({ id, memberToken }) => {
        const response = await fetch(`/api/plans/${id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status: "abandoned", memberToken }),
        });
        return {
          status: response.status,
          headers: Object.fromEntries(response.headers.entries()),
          url: response.url,
        };
      }, plan),
    (value) => value,
  );
  expect(answer.status, `abandon Plan ${plan.id}`).toBe(200);
}
