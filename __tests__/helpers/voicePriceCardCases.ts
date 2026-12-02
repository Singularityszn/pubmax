import { act } from "react";
import { expect, it, vi } from "vitest";

export type LiveSession = {
  onConnect?: () => void;
  onStatusChange?: (event: { status: string }) => void;
  onDisconnect?: (details?: unknown) => void;
  onError?: (error: string) => void;
  onMessage?: (message: { role: string; message: string; event_id?: number }) => void;
  onAgentToolRequest?: (event: { tool_call_id: string; event_id: number; tool_name: string }) => void;
  onAgentToolResponse?: (event: { tool_call_id: string; event_id: number; tool_name: string; is_error: boolean; is_called: boolean; full_tool_result: string }) => void;
  onAgentResponseCorrection?: (event: { original_agent_response: string; corrected_agent_response: string }) => void;
  onDebug?: (event: unknown) => void;
};

export function voicePriceCardCases(startLiveSession: () => Promise<LiveSession>, host: () => HTMLElement): void {
  it.each([false, true])("keeps aging=%s on a full voice result", async (priceAging) => {
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    try {
      const session = await startLiveSession();
      await act(async () => {
        session.onAgentToolRequest?.({ tool_call_id: "aging", event_id: 2, tool_name: "venue_drinks" });
        session.onAgentToolResponse?.({ tool_call_id: "aging", event_id: 2, tool_name: "venue_drinks", is_error: false, is_called: true,
          full_tool_result: JSON.stringify({ result: { ok: true, tool: "venue_drinks", answerHint: "Wine at the Lamb",
            cards: [{ key: "wine", venueId: "venue-lamb", title: "Wine", place: "Camden", note: "", price: 4.7, priceAging,
              provenance: { kind: "community-price", label: "Evidence publisher, read 9 October 2026", url: "https://example.com/evidence" } }],
          } }),
        });
      });
      const results = host().querySelector('[aria-label="Pubs from the voice answer"]');
      expect(results?.textContent).toContain("£4.70");
      expect(results?.querySelector(".priceBadge")?.classList.contains("priceBadge--aging")).toBe(priceAging);
      expect(results?.textContent?.includes("may have changed")).toBe(priceAging);
      expect(results?.textContent).not.toMatch(/Evidence publisher|9 October 2026/);
    } finally { canvas.mockRestore(); }
  });

  it.each([
    { kind: "directory", note: "No recorded pint. Estimate £5.70. Not a recorded price.", priceContext: false, credit: false },
    { kind: "citymcp", note: "Camden average pint about £5.70.", priceContext: false, credit: false },
    { kind: "directory", note: "No recorded pint. Estimate: the middle of 291 recorded pint prices in Zone 2.", priceContext: true, credit: false },
    { kind: "whats-on", note: "Live music tonight.", priceContext: false, credit: true },
  ] as const)("keeps $kind prose prices separate from independent credits", async ({ kind, note, priceContext, credit }) => {
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    try {
      const session = await startLiveSession();
      await act(async () => {
        session.onAgentToolRequest?.({ tool_call_id: "prose", event_id: 2, tool_name: "venue_prices" });
        session.onAgentToolResponse?.({
          tool_call_id: "prose", event_id: 2, tool_name: "venue_prices", is_error: false, is_called: true,
          full_tool_result: JSON.stringify({ result: {
            ok: true, tool: "venue_prices", answerHint: note,
            cards: [{ key: "prose", venueId: "venue-lamb", title: "The Lamb", place: "Camden", note, price: null, priceContext,
              provenance: { kind, label: "Evidence publisher, read 9 October 2026", url: "https://example.com/evidence" } }],
          } }),
        });
      });
      const results = host().querySelector('[aria-label="Pubs from the voice answer"]');
      expect(results?.textContent).toContain(note);
      expect(Boolean(results?.querySelector('a[href="https://example.com/evidence"]'))).toBe(credit);
      expect(results?.textContent?.includes("Evidence publisher, read 9 October 2026")).toBe(credit);
      expect(results?.querySelector('a[href="/map?sel=venue-lamb"]')).not.toBeNull();
    } finally {
      canvas.mockRestore();
    }
  });

  it.each(["directory", "community-price", "published-menu", "citymcp", "whats-on"] as const)("keeps %s prices and independent credits", async (kind) => {
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    try {
      const session = await startLiveSession();
      await act(async () => {
        session.onAgentToolRequest?.({ tool_call_id: "price", event_id: 2, tool_name: "search_venues" });
        session.onAgentToolResponse?.({
          tool_call_id: "price", event_id: 2, tool_name: "search_venues", is_error: false, is_called: true,
          full_tool_result: JSON.stringify({ result: {
            ok: true, tool: "search_venues", answerHint: "The Lamb: £5.20, pint.",
            cards: [{ key: "price", venueId: "venue-lamb", title: "The Lamb", place: "Camden", note: "Lager · Pint", price: 5.2,
              provenance: { kind, label: "Evidence publisher, read 9 October 2026", url: "https://example.com/evidence" } }],
            data: { venues: [] },
          } }),
        });
      });
      const results = host().querySelector('[aria-label="Pubs from the voice answer"]');
      expect(results?.textContent).toContain("The Lamb");
      expect(results?.textContent).toContain("£5.20");
      expect(results?.textContent).toContain("Lager · Pint");
      if (kind === "whats-on") {
        expect(results?.querySelector('a[href="https://example.com/evidence"]')).not.toBeNull();
      } else {
        expect(results?.textContent).not.toMatch(/Evidence publisher|9 October 2026/);
        expect(results?.querySelector('a[href="https://example.com/evidence"]')).toBeNull();
      }
      expect(results?.querySelector('a[href="/map?sel=venue-lamb"]')).not.toBeNull();
    } finally {
      canvas.mockRestore();
    }
  });

  it("retains calorie and dietary menu links beside a price-only voice amount", async () => {
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    try {
      const session = await startLiveSession();
      const evidence = { source: "Menu publisher", licence: "Published menu", observedAt: "2026-10-09", sourceUrl: "https://example.com/menu" };
      await act(async () => {
        session.onAgentToolRequest?.({ tool_call_id: "menu", event_id: 2, tool_name: "venue_prices" });
        session.onAgentToolResponse?.({
          tool_call_id: "menu", event_id: 2, tool_name: "venue_prices", is_error: false, is_called: true,
          full_tool_result: JSON.stringify({ result: {
            ok: true, tool: "venue_prices", answerHint: "Soup: £5.20, 250 kcal, vegan.",
            cards: [{ key: "menu", venueId: "venue-lamb", title: "Soup at The Lamb", place: "Camden", note: "250 kcal. Vegan.", price: 5.2,
              provenance: { kind: "published-menu", label: "Price publisher, read 9 October 2026", url: "https://example.com/price" },
              menuEvidence: { kind: "published-menu", itemId: "soup", itemName: "Soup", menu: "food", category: "starter", currency: "GBP", serving: null,
                caloriesKcal: 250, caloriesProvenance: evidence, dietary: ["vegan"], dietaryProvenance: evidence,
                observedAt: evidence.observedAt, source: evidence.source, sourceUrl: "https://example.com/price", licence: evidence.licence, availability: "unknown" },
            }],
          } }),
        });
      });
      const results = host().querySelector('[aria-label="Pubs from the voice answer"]');
      expect(results?.textContent).toContain("£5.20");
      expect(results?.textContent).toContain("250 kcal. Vegan.");
      expect(results?.textContent).not.toMatch(/Price publisher|9 October 2026/);
      expect(results?.querySelector('a[href="https://example.com/price"]')).toBeNull();
      expect([...results!.querySelectorAll('a[href="https://example.com/menu"]')].map((link) => link.textContent))
        .toEqual(["Calorie source: Menu publisher", "Dietary source: Menu publisher"]);
    } finally {
      canvas.mockRestore();
    }
  });

}
