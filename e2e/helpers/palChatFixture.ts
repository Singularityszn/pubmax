import type { Page } from "@playwright/test";

export const PAL_ANSWER = "The cheapest listed pint in Soho is at The Crown for 4.80.";

export async function installPalChatFixture(page: Page, accepts?: string[]): Promise<void> {
  await page.route("**/api/pub-pal/chat", (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { answer: "Hi. What kind of night are you planning?", cards: [], proposals: [], sources: [], conversationId: "conv_e2estream01" } });
    }
    accepts?.push(route.request().headers().accept ?? "");
    return route.fulfill({
    status: 200,
    contentType: "application/x-ndjson; charset=utf-8",
    body: [
      { type: "delta", text: "Let me check prices near Soho." },
      { type: "reset" },
      { type: "delta", text: "The cheapest listed pint in Soho" },
      { type: "final", body: {
        answer: PAL_ANSWER,
        cards: [{ key: "crown", venueId: "venue-crown", title: "The Crown", place: "Soho", note: "Listed pint.", price: 4.8, provenance: { label: "On record", kind: "directory" } }],
        proposals: [], sources: [], status: "ready", toolsUsed: ["cheapest_pint_near"], conversationId: "conv_e2estream01",
      } },
    ].map((event) => `${JSON.stringify(event)}\n`).join(""),
    });
  });
}
