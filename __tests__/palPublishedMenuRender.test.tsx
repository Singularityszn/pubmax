// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => createElement("a", { href }, children) }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => false }));
vi.mock("@/lib/supabase", () => ({ clientIp: () => "203.0.113.44", hashIp: (ip: string) => ip, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false }));

import { POST } from "@/app/api/pub-pal/chat/route";
import { createPalChatSession, palChatResultFromBody } from "@/lib/palChatClient";
import { AnswerCard } from "@/components/pal/PalChat";
import type { PalCard } from "@/lib/palChat";
import { renderToStaticMarkup } from "react-dom/server";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => { vi.unstubAllEnvs(); document.body.replaceChildren(); });

it.each([
  { kind: "citymcp", note: "Camden average pint about £5.70.", priceContext: false, credit: false },
  { kind: "directory", note: "No recorded pint. Estimate £5.70. Not a recorded price.", priceContext: false, credit: false },
  { kind: "directory", note: "No recorded pint. Estimate: the middle of 291 recorded pint prices in Zone 2.", priceContext: true, credit: false },
  { kind: "whats-on", note: "Live music tonight.", priceContext: false, credit: true },
] as const)("retains $kind prose and only independent attribution", ({ kind, note, priceContext, credit }) => {
  const provenance = { kind, label: "Evidence publisher, read 9 October 2026", url: "https://example.com/evidence" };
  const answer = palChatResultFromBody({ answer: note, cards: [{ key: "prose", venueId: "venue-lamb", title: "The Lamb", place: "Camden", note, price: null, priceContext, provenance }] });
  if (answer.status === "error") throw new Error("Expected the prose answer");
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(AnswerCard, { card: answer.cards[0]!, onOpen: vi.fn(), locality: null }));
  expect(host.textContent).toContain(note);
  expect(Boolean(host.querySelector('a[href="https://example.com/evidence"]'))).toBe(credit);
  expect(host.textContent?.includes(provenance.label)).toBe(credit);
  expect(answer.cards[0]?.provenance).toEqual(provenance);
  expect(answer.cards[0]?.price).toBeNull();
});

it.each(["directory", "community-price", "published-menu", "citymcp", "whats-on"] as const)("shows the %s answer while retaining only independent credits", (kind) => {
  const card: PalCard = { key: "price", venueId: "venue-lamb", title: "The Lamb", place: "Camden", note: "Lager · Pint", price: 5.2,
    provenance: { kind, label: "Evidence publisher, read 9 October 2026", url: "https://example.com/evidence" } };
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(AnswerCard, { card, onOpen: vi.fn(), locality: null }));
  expect(host.textContent).toContain("£5.20");
  expect(host.textContent).toContain("Lager · Pint");
  if (kind === "whats-on") {
    expect(host.querySelector('a[href="https://example.com/evidence"]')).not.toBeNull();
  } else {
    expect(host.textContent).not.toMatch(/Evidence publisher|9 October 2026/);
    expect(host.querySelector('a[href="https://example.com/evidence"]')).toBeNull();
  }
  expect(card.provenance.label).toBe("Evidence publisher, read 9 October 2026");
});

it("renders app_price_002044's price and serving without price evidence", async () => {
  vi.stubEnv("ELEVENLABS_API_KEY", "");
  vi.stubEnv("TYPESAFE_API_KEY", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  const ask = createPalChatSession({ fetchImpl: async (_url, init) => POST(new Request("http://localhost/api/pub-pal/chat", init)) });
  const result = await ask("Cheapest pint near Soho", "london");
  if (!result || result.status !== "answered") throw new Error("The recorded pint must produce cards");
  const card = result.cards.find((item) => item.venueId === "venue-122cuu1");
  expect(card).toBeDefined();
  expect(card?.price).toBe(5.2);
  expect(result.message).not.toMatch(/Pint Prices|Source read/);
  const host = document.createElement("ul");
  document.body.append(host);
  const root = createRoot(host);
  const onOpen = vi.fn();
  try {
    await act(async () => root.render(createElement(AnswerCard, { card: card!, onOpen, locality: null })));
    expect(host.textContent).toContain("£5.20");
    expect(host.textContent).toContain("Paulaner · Serving not recorded");
    expect(host.textContent).not.toContain("Drink not recorded");
    expect(host.textContent).not.toContain("Pint Prices");
    expect(host.textContent).not.toContain("Source read");
    expect(onOpen).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});

it("mounts the accepted API answer with price, calories, explicit labels and source", async () => {
  vi.stubEnv("ELEVENLABS_API_KEY", "");
  vi.stubEnv("TYPESAFE_API_KEY", "");
  const ask = createPalChatSession({ fetchImpl: async (_url, init) => POST(new Request("http://localhost/api/pub-pal/chat", init)) });
  const result = await ask("Price and calories for Mixed Olives at The New Inn", "london");
  expect(result?.status).toBe("answered");
  if (!result || result.status !== "answered") throw new Error("The accepted item must produce a card");
  expect(result.cards).toHaveLength(1);
  const host = document.createElement("ul");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(AnswerCard, { card: result.cards[0]!, onOpen: vi.fn(), locality: null })));
    expect(host.textContent).toContain("Mixed Olives at The New Inn");
    expect(host.textContent).toContain("£5.00");
    expect(host.textContent).toContain("163 kcal");
    expect(host.textContent).toContain("vegan, vegetarian");
    expect(host.textContent).not.toContain("Price observed");
    expect(result.message).not.toContain("Price observed");
    expect(host.querySelectorAll('a[href="https://www.newinnealing.com/food-and-drink"]')).toHaveLength(2);
    expect(host.textContent).toContain("Calorie source");
    expect(host.textContent).toContain("Dietary source");
    expect(host.textContent).toContain("Availability unknown");
    expect(host.querySelector('a[href="https://www.newinnealing.com/food-and-drink"]')?.textContent).toContain("official published menu");
    expect(host.querySelector('a[href="/map?sel=venue-17qpap6"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});


it.each([false, true])("keeps aging=%s through response normalization into typed chat", (priceAging) => {
  const answer = palChatResultFromBody({ answer: "Wine at the Lamb", cards: [{ key: "wine", venueId: "venue-lamb", title: "Wine", place: "Camden", note: "", price: 4.7, priceAging,
    provenance: { kind: "community-price", label: "Evidence publisher, read 9 October 2026", url: "https://example.com/evidence" } }] });
  if (answer.status === "error") throw new Error("Expected a price card");
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(AnswerCard, { card: answer.cards[0]!, onOpen: vi.fn(), locality: null }));
  expect(host.textContent).toContain("£4.70");
  expect(host.querySelector(".priceBadge")?.classList.contains("priceBadge--aging")).toBe(priceAging);
  expect(host.textContent?.includes("may have changed")).toBe(priceAging);
  expect(host.textContent).not.toMatch(/Evidence publisher|9 October 2026/);
});
