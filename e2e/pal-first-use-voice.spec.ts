import { expect, test } from "./helpers/signedInPal";

import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";

for (const width of [390, 1440]) {
  test(`${width}px: Sherlock Holmes wine response opens its published Menu`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      localStorage.setItem("pubmax-tour-v1-done", "1");
      localStorage.setItem("pubmax_onboarding_dismissed", "1");
      localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
      sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    });
    await installDeterministicMapBasemap(page);
    await page.goto("/pal/chat");
    const input = page.getByRole("textbox", { name: "Where, how many, what budget", exact: true });
    await input.fill("Wine prices at Sherlock Holmes");
    const reply = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/pub-pal/chat" && response.request().method() === "POST",
    );
    await input.press("Enter");
    const response = await reply;
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.toolsUsed).toEqual(["venue_drinks"]);
    expect(body.cards).toHaveLength(8);
    expect(body.cards).toContainEqual(expect.objectContaining({ venueId: "venue-gk2fp9", price: 7.2,
      menuEvidence: expect.objectContaining({ itemName: "Organic Pinot Grigio, Riff, Italy", serving: null, caloriesKcal: null, observedAt: "2026-09-21T18:41:07.759Z" }),
      provenance: expect.objectContaining({ kind: "published-menu", url: "https://www.greeneking.co.uk/pubs/greater-london/sherlock-holmes/menu" }),
    }));
    expect(body.answer).toContain("£7.20");
    expect(body.answer).toContain("Serving size not recorded.");
    expect(body.answer).not.toContain("Price observed");
    expect(body.proposals).toMatchObject([{ kind: "open_venue", label: "Open Sherlock Holmes", venueId: expect.any(String) }]);
    await expect(page.getByText(body.answer, { exact: true })).toBeVisible();
    const publishedCard = page.locator(".palChatCard").filter({ hasText: "Organic Pinot Grigio, Riff, Italy" });
    await expect(publishedCard).toHaveCount(1);
    await expect(publishedCard).toContainText("£7.20");
    await expect(publishedCard).toContainText("Serving size not recorded.");
    await expect(publishedCard).not.toContainText("Price observed");
    await expect(publishedCard.locator('a[href="https://www.greeneking.co.uk/pubs/greater-london/sherlock-holmes/menu"]')).toHaveCount(0);
    const venueLink = publishedCard.locator(`a.palChatCardMain[href="/map?sel=${body.proposals[0].venueId}"]`);
    await expect(venueLink).toBeVisible();
    await venueLink.click();
    await expect(page).toHaveURL(new RegExp(`sel=${body.proposals[0].venueId}`));
    const menu = page.getByRole("tab", { name: "Menu", exact: true });
    await expect(async () => {
      await menu.click();
      await expect(menu).toHaveAttribute("aria-selected", "true", { timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    const panel = page.locator("#venuePanel-menu");
    await panel.locator('[data-menu-door="wine"]').click();
    const row = panel.locator(".drinkRow").filter({ has: page.getByRole("button", { name: "Organic Pinot Grigio, Riff, Italy", exact: true }) });
    await expect(row).toHaveCount(1);
    await expect(row.locator(".drinkPrice")).toHaveText("£7.20");
    await expect(row.locator(".drinkServing")).toHaveCount(0);
    await expect(row.locator(".drinkProvChip")).toHaveCount(0);
    await expect(row.locator("time")).toHaveCount(0);
    await expect(row).not.toContainText("2026-09-21");
  });
}

for (const query of [
  "Directions to Fox and Anchor",
  "How do I get from Kings Cross to Fox and Anchor?",
  "Directions to Fox & Anchor from Kings Cross",
  "Directions to Fox and Anchor from Fox and Firkin this evening",
]) {
  test(`the rendered chat preserves the complete journey question: ${query}`, async ({ page }) => {
    await page.goto("/pal/chat");
    const input = page.getByRole("textbox", { name: "Where, how many, what budget", exact: true });
    await input.fill(query);
    const responsePromise = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/pub-pal/chat" && response.request().method() === "POST",
    );
    await input.press("Enter");
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON().query).toBe(query);
    const body = await response.json();
    expect(body.toolsUsed).toEqual(["journey"]);
    expect(body.cards.length, `Journey service returned no canonical destination evidence: ${body.answer}`).toBeGreaterThan(0);
    expect(body.cards.every((card: { venueId: string; place: string }) => card.venueId === "venue-phg4ss" && card.place === "Fox and Anchor")).toBe(true);
    // Distinct upstream fixtures catch a lost origin as well as a lost destination.
    const durationMinutes = query.includes("Fox and Firkin") ? 42 : query.includes("Kings Cross") ? 18 : 12;
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0].note).toBe(`${durationMinutes} min`);
    expect(body.proposals).toContainEqual(expect.objectContaining({ kind: "open_venue", venueId: "venue-phg4ss" }));
    expect(body.proposals.every((proposal: { kind: string; venueId: string }) => proposal.kind === "open_venue" && proposal.venueId === "venue-phg4ss")).toBe(true);
    expect(body.answer).toMatch(/journey/i);
    await expect(page.getByText(query, { exact: true })).toBeVisible();
    await expect(page.getByText(body.answer, { exact: true })).toBeVisible();
  });
}

for (const query of ["somewhere cheap and quiet", "Somewhere cheap in Soho"]) {
  test(`typed discovery retains the budget through chat: ${query}`, async ({ page }) => {
    await page.goto("/pal/chat");
    const input = page.getByRole("textbox", { name: "Where, how many, what budget", exact: true });
    await expect(input).toBeVisible();
    await input.fill(query);
    const responsePromise = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/pub-pal/chat" && response.request().method() === "POST",
    );
    await input.press("Enter");
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON().query).toBe(query);
    const body = await response.json();
    expect(body.toolsUsed).toEqual(["search_venues"]);
    expect(body.cards.length).toBeGreaterThan(0);
    expect(body.cards.every((card: { price: number }) => card.price <= 6)).toBe(true);
    await expect(page.getByText(query, { exact: true })).toBeVisible();
  });
}

for (const query of [
  "Find me the cheapest pub in Soho, with a glass of wine near the Tube",
  "Somewhere cheap for a burger near Elephant and Castle station",
  "Somewhere cheap in Soho with bottles of Coke near the Tube",
  "Wine prices at Fox and Anchor",
  "Wine prices at Fox and Anchor this evening?",
  "Pint prices at Fox and Anchor now?",
  "Drink prices later at Fox and Anchor?",
  "Wine prices at Fox & Anchor",
  "Wine prices at The Black Friar, Blackfriars",
]) {
  test(`typed item and destination constraints survive rendered chat: ${query}`, async ({ page }) => {
    await page.goto("/pal/chat");
    const input = page.getByRole("textbox", { name: "Where, how many, what budget", exact: true });
    await expect(input).toBeVisible();
    await input.fill(query);
    const responsePromise = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/pub-pal/chat" && response.request().method() === "POST",
    );
    await input.press("Enter");
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    const body = await response.json();
    const namedPrice = /^(?:Wine|Pint|Drink) prices/.test(query);
    expect(body.toolsUsed).toEqual(namedPrice ? [query.startsWith("Pint") ? "venue_prices" : "venue_drinks"] : []);
    if (namedPrice) {
      expect(body.answer).toContain(query.includes("Black Friar") ? "The Blackfriar" : "Fox and Anchor");
      if (query.startsWith("Wine")) expect(body.answer).toMatch(/wine/i);
    } else {
      expect(body.answer).toMatch(/other drinks across pubs|meal prices|not prices for that item/i);
      expect(body.cards).toEqual([]);
      expect(body.proposals).toEqual([]);
    }
    if (!namedPrice || query.startsWith("Wine")) expect(body.cards.every((card: { note: string }) => !/listed pint|recorded pint/i.test(card.note))).toBe(true);
    await expect(page.getByText(body.answer, { exact: true })).toBeVisible();
    await expect(page.getByText(query, { exact: true })).toBeVisible();
  });
}

test("the chat greeting and suggestions do not start a provider turn", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/pub-pal/chat" && request.method() === "POST") requests.push(request.method());
  });
  await page.goto("/pal/chat");
  const greeting = page.locator(".palChatBubble--empty");
  await expect(greeting).toBeVisible();
  await expect(greeting).toContainText("What kind of night are you planning?");
  await expect(page.getByRole("group", { name: "Pick a vibe", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask", exact: true })).toBeDisabled();
  expect(requests).toEqual([]);
});
