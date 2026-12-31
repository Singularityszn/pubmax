// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => createElement("a", { href }, children) }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => false }));
vi.mock("@/lib/supabase", () => ({ clientIp: () => "203.0.113.44", hashIp: (ip: string) => ip, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false }));

import { POST } from "@/app/api/pub-pal/chat/route";
import { createPalChatSession } from "@/lib/palChatClient";
import { AnswerCard } from "@/components/pal/PalChat";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); document.body.replaceChildren(); });

it("renders app_price_002044's price and serving without price evidence", async () => {
  vi.stubEnv("ELEVENLABS_API_KEY", "");
  vi.stubEnv("TYPESAFE_API_KEY", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  const ask = createPalChatSession({ fetchImpl: async (_url, init) => POST(new Request("http://localhost/api/pub-pal/chat", init)) });
  const result = await ask("Cheapest Paulaner near Soho", "london");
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
    expect(host.textContent).toContain("Paulaner");
    expect(host.textContent).not.toContain("Serving not recorded");
    expect(host.textContent).not.toContain("Drink not recorded");
    expect(host.textContent).not.toContain("Pint Prices");
    expect(host.textContent).not.toContain("Source read");
    expect(onOpen).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});
