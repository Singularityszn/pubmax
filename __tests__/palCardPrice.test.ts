import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PalCardPrice from "@/components/pal/PalCardPrice";
import PalVoiceBar from "@/components/pubpal/PalVoiceBar";
import type { PalCard } from "@/lib/palChat";
import { palChatResultFromBody } from "@/lib/palChatClient";

const card: PalCard = { key: "price", venueId: "venue-e1srzr", title: "Recorded price", place: "Soho", note: "", price: 9, provenance: { kind: "directory", label: "On record" } };
const menuCard = (menu: "food" | "drink", serving: string | null, category = menu === "food" ? "meal" : "beer"): PalCard => ({ ...card, provenance: { kind: "published-menu", label: "Pub menu" }, menuEvidence: {
  kind: "published-menu", itemId: "item", itemName: "Item", menu, category, currency: "GBP", serving,
  caloriesKcal: null, caloriesProvenance: null, dietary: [], dietaryProvenance: null, observedAt: "2026-10-02", source: "Pub menu", sourceUrl: null, licence: "Published menu", availability: "unknown",
} });
const render = (value: PalCard) => renderToStaticMarkup(createElement(PalCardPrice, { card: value }));

describe("the measure on a Pal price", () => {
  it.each([menuCard("food", "portion"), menuCard("drink", "175ml"), menuCard("drink", null), menuCard("drink", "pint", "wine"), { ...card, provenance: { kind: "community-price", label: "People-logged" } } as PalCard])("does not compare meals, small servings or unmeasured observations with pint prices", (value) => {
    const markup = render(value);
    expect(markup).toContain("£9.00");
    expect(markup).not.toContain('title=');
  });
  it.each([card, menuCard("drink", "pint")])("keeps the comparison for an attested pint", (value) => {
    expect(render(value)).toMatch(/title="(?:Expensive|Average|Cheap):/);
  });
  it("prints no figure when the source has no price", () => {
    expect(render({ ...card, price: null })).toBe("");
  });
});


it("retains community provenance through response normalization before displaying its price", () => {
  const answer = palChatResultFromBody({ answer: "A recorded glass of wine.", cards: [{ ...card, provenance: { kind: "community-price", label: "People-logged" } }] });
  if (answer.status === "error") throw new Error("Expected the recorded card");
  expect(answer.cards[0]?.provenance.kind).toBe("community-price");
  expect(render(answer.cards[0]!)).not.toContain('title=');
});

describe("price attribution in the compact voice view", () => {
  const source = { label: "Evidence publisher, read 9 October 2026", url: "https://example.com/price-evidence" };
  const renderBar = (value: PalCard) => renderToStaticMarkup(createElement(PalVoiceBar, {
    palName: "Ripley", lines: [], pick: { number: 1, card: value }, error: null,
    live: true, speaking: false, starting: false, ended: null,
    onEnd: () => {}, onCarryOn: () => {}, onClose: () => {},
  }));

  it.each([false, true])("keeps aging=%s through response normalization into the voice bar", (priceAging) => {
    const answer = palChatResultFromBody({ answer: "Wine at the Lamb", cards: [{ ...card, priceAging, provenance: { ...source, kind: "community-price" } }] });
    if (answer.status === "error") throw new Error("Expected a price card");
    const markup = renderBar(answer.cards[0]!);
    expect(markup).toContain("£9.00");
    expect(markup.includes("priceBadge--aging")).toBe(priceAging);
    expect(markup.includes("may have changed")).toBe(priceAging);
    expect(markup).not.toMatch(/Evidence publisher|9 October 2026|price-evidence/);
  });

  it.each(["directory", "community-price", "published-menu", "citymcp"] as const)("keeps the %s figure without its publisher or date", (kind) => {
    const value = { ...card, provenance: { ...source, kind } };
    const markup = renderBar(value);
    expect(markup).toContain("£9.00");
    expect(markup).toContain(card.title);
    expect(markup).not.toMatch(/Evidence publisher|9 October 2026|price-evidence/);
    expect(value.provenance).toEqual({ ...source, kind });
  });

  it.each(["community-price", "published-menu"] as const)("also hides %s attribution when the figure is unavailable", (kind) => {
    const markup = renderBar({ ...card, price: null, provenance: { ...source, kind } });
    expect(markup).toContain(card.title);
    expect(markup).not.toMatch(/£|Evidence publisher|9 October 2026|price-evidence/);
  });

  it.each([
    { kind: "citymcp", note: "Camden average pint about £5.70.", priceContext: false },
    { kind: "directory", note: "No recorded pint. Estimate £5.70. Not a recorded price.", priceContext: false },
    { kind: "directory", note: "No recorded pint. Estimate: the middle of 291 recorded pint prices in Zone 2.", priceContext: true },
  ] as const)("hides $kind attribution for prose price context", ({ kind, note, priceContext }) => {
    const answer = palChatResultFromBody({ answer: note, cards: [{ ...card, price: null, note, priceContext, provenance: { ...source, kind } }] });
    if (answer.status === "error") throw new Error("Expected the prose price card");
    const value = answer.cards[0]!;
    const markup = renderToStaticMarkup(createElement(PalVoiceBar, {
      palName: "Ripley", lines: [{ id: "answer", speaker: "pal", text: answer.message, via: "voice" }],
      pick: { number: 1, card: value }, error: null, live: true, speaking: false,
      starting: false, ended: null, onEnd: () => {}, onCarryOn: () => {}, onClose: () => {},
    }));
    expect(markup).toContain(note);
    expect(markup).not.toMatch(/Evidence publisher|9 October 2026|price-evidence/);
    expect(value.price).toBeNull();
    expect(value.note).toBe(note);
    expect(value.provenance).toEqual({ ...source, kind });
  });

  it.each([null, 9])("keeps independent event credits with price %s", (price) => {
    expect(renderBar({ ...card, price, provenance: { kind: "whats-on", label: "Event organiser", url: "https://example.com/event" } }))
      .toContain('href="https://example.com/event"');
  });

  it("keeps opening-hours evidence on a card without a price", () => {
    const markup = renderBar({ ...card, price: null, provenance: { kind: "directory", label: "Hours checked 9 October 2026", url: "https://example.com/hours" } });
    expect(markup).toContain("Hours checked 9 October 2026");
    expect(markup).toContain('href="https://example.com/hours"');
  });
});
