// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const askSession = vi.hoisted(() => vi.fn());
const createSession = vi.hoisted(() => vi.fn());
const whatsOnGlance = vi.hoisted(() => vi.fn());
const slimLoad = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    createElement("a", { href: String(href), ...props }, children),
}));
vi.mock("@/components/nav/SiteNav", () => ({
  default: () => createElement("nav", null, "Navigation"),
}));
vi.mock("@/components/pal/PubPalMascot", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/pal/PubPalMascot")>()),
  PubPalMascot: () => createElement("span", null, "Pal"),
  PubPalMascotMouth: () => null,
}));
vi.mock("@/components/map/useWhatsOnTonight", () => ({
  useWhatsOnTonight: whatsOnGlance,
}));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "account-a" }, session: null, getCurrentUserId: () => "account-a" }) }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/venuesSlim", () => ({
  loadSlimVenuesForCity: slimLoad,
  loadSlimVenuesForCityResult: vi.fn().mockResolvedValue({ status: "ready", rows: [] }),
  retainSlimVenuesForCity: vi.fn(() => ({
    promise: slimLoad().then((rows: SlimVenue[]) => ({ status: "ready" as const, rows })),
    release: vi.fn(),
  })),
}));
vi.mock("@/lib/palChatClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/palChatClient")>()),
  createPalChatSession: () => {
    createSession();
    return askSession;
  },
}));

import PalChat from "@/components/pal/PalChat";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";
import * as chatThread from "@/lib/palChatThread";
import type { SlimVenue } from "@/lib/venuesSlim";

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(async () => {
  clearSurfaceCache();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  askSession.mockReset();
  createSession.mockReset();
  whatsOnGlance.mockReturnValue({ rows: [], status: "idle" });
  slimLoad.mockResolvedValue([]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(createElement(PalChat));
  });
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container.remove();
  vi.restoreAllMocks();
});

async function typeQuery(text: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>(".palChatInput");
  if (!input) throw new Error("Pal chat input not found");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit(text: string): Promise<void> {
  await typeQuery(text);
  const form = container.querySelector<HTMLFormElement>("form");
  if (!form) throw new Error("Pal chat form not found");
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("a typed Pal answer that streams in", () => {
  it("submits a linked question once after the earlier conversation finishes loading", async () => {
    const previousUrl = window.location.href;
    const preset = "Find me four pubs in Soho";
    let finishHistory!: (value: Awaited<ReturnType<typeof chatThread.readPalChatThread>>) => void;
    const history = new Promise<Awaited<ReturnType<typeof chatThread.readPalChatThread>>>((resolve) => {
      finishHistory = resolve;
    });
    vi.spyOn(chatThread, "readPalChatThread").mockReturnValueOnce(history);
    askSession.mockResolvedValue({ status: "empty", message: "Nothing sourced for that.", cards: [], proposals: [] });
    window.history.replaceState({}, "", `/pal/chat?ask=${encodeURIComponent(preset)}`);
    try {
      await act(async () => { root?.render(createElement(PalChat, { key: "linked-question" })); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(container.querySelector<HTMLInputElement>(".palChatInput")?.disabled).toBe(true);
      expect(askSession).not.toHaveBeenCalled();

      await act(async () => { finishHistory(null); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(askSession).toHaveBeenCalledTimes(1);
      expect(askSession.mock.calls[0]?.[0]).toBe(preset);
      expect([...container.querySelectorAll(".palChatRow--user")].map((row) => row.textContent)).toEqual([preset]);
      expect(container.textContent).toContain("Nothing sourced for that.");
    } finally {
      window.history.replaceState({}, "", previousUrl);
    }
  });

  it("keeps failed history restoration visible and preserves history until an explicit new conversation", async () => {
    const read = vi.spyOn(chatThread, "readPalChatThread").mockRejectedValueOnce(new Error("Chunk unavailable"));
    const save = vi.spyOn(chatThread, "savePalChatThread");
    await act(async () => { root?.render(createElement(PalChat, { key: "failed-history" })); });
    expect(container.textContent).toContain("Your earlier conversation could not be restored.");
    expect(container.querySelector<HTMLInputElement>(".palChatInput")?.disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    read.mockResolvedValueOnce(null);
    await act(async () => { container.querySelector<HTMLButtonElement>(".palChatReset")?.click(); });
    expect(container.querySelector<HTMLInputElement>(".palChatInput")?.disabled).toBe(false);
    askSession.mockResolvedValue({ status: "empty", message: "Nothing sourced for that.", cards: [], proposals: [] });
    await submit("Find pubs in Soho");
    expect(container.textContent).toContain("Nothing sourced for that.");
    expect(askSession).toHaveBeenCalledTimes(1);
  });

  it("retries the exact failed question only after the user asks again", async () => {
    const query = "Hello. Can you help me plan a quiet night in Soho for two?";
    askSession.mockResolvedValueOnce({ status: "error", message: "Couldn't answer that. Try again." });
    await submit(query);
    expect(askSession).toHaveBeenCalledTimes(1);
    const retry = container.querySelector<HTMLButtonElement>('button[aria-label^="Ask again:"]');
    if (!retry) throw new Error("The failed ask has no recovery action");
    expect(retry.textContent).toBe("Ask again");
    expect(retry.getAttribute("aria-label")).toBe(`Ask again: ${query}`);
    expect(container.querySelector<HTMLInputElement>(".palChatInput")?.value).toBe("");

    let finish: (result: unknown) => void = () => {};
    askSession.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => retry.click());
    expect(askSession).toHaveBeenCalledTimes(2);
    expect(askSession.mock.calls[1]?.[0]).toBe(query);
    expect(retry.disabled).toBe(true);
    await act(async () => retry.click());
    expect(askSession).toHaveBeenCalledTimes(2);
    await act(async () => finish({ status: "empty", message: "Tell me your budget for the night.", cards: [], proposals: [] }));
    expect(container.textContent).toContain("Tell me your budget for the night.");
  });
});

describe("first-open summaries carry their own receipts", () => {
  it("qualifies the ranked price and dates both summaries without starting chat", async () => {
    whatsOnGlance.mockReturnValue({ status: "ready", rows: [
      { id: "q1", kind: "quiz", observedAt: "2026-07-11T18:00:00.000Z", source: { label: "Question One", url: "https://questionone.com/venues/test/" } },
      { id: "m1", kind: "music", observedAt: "2026-10-02T12:00:00.000Z", source: { label: "Venue listing", url: "https://example.com/music" } },
    ] });
    slimLoad.mockResolvedValue([
      { id: "venue-p7p18j", name: "The Cheapside Arms", lat: 51.510, lng: -0.128, borough: "Westminster", cheapestPrice: 2.95, priceSource: "Pint Prices", priceObservedAt: "2026-10-02T11:48:33.000Z" },
      { id: "b", name: "Second", lat: 51.511, lng: -0.128, borough: "Westminster", cheapestPrice: 5 },
      { id: "c", name: "Third", lat: 51.512, lng: -0.128, borough: "Westminster", cheapestPrice: 6 },
    ]);
    await act(async () => root?.render(createElement(PalChat, { key: "receipts" })));
    const tonight = container.querySelector('[aria-label="Tonight at a glance"]');
    const price = container.querySelector('[aria-label="Cheapest pint nearby"]');
    expect(tonight?.textContent).toContain("In our London listings tonight:");
    expect(tonight?.textContent).toContain("Question One");
    expect(tonight?.textContent).toContain("Venue listing");
    expect(tonight?.textContent).toContain("Oldest listing observed 11 July 2026");
    expect(tonight?.querySelector('a[href="/tonight"]')).not.toBeNull();
    expect(price?.textContent).toContain("Cheapest pint among nearby pubs around central London");
    expect(price?.textContent).toContain("£2.95 at The Cheapside Arms");
    expect(price?.textContent).not.toContain("Pint Prices");
    expect(price?.textContent).not.toContain("Source read");
    expect(price?.textContent).not.toMatch(/not recorded/i);
    expect(price?.querySelector('a[href="/map?sel=venue-p7p18j"]')).not.toBeNull();
    expect(price?.textContent).not.toContain("verified");
    expect(price?.textContent).not.toContain("student-only");
    expect(createSession).not.toHaveBeenCalled();
  });

  it("does not rank an older slim payload without publisher or read date", async () => {
    slimLoad.mockResolvedValue([{ id: "old", name: "Old Arms", lat: 51.51, lng: -0.128, borough: "Westminster", cheapestPrice: 4 }]);
    await act(async () => root?.render(createElement(PalChat, { key: "unknown-receipts" })));
    const price = container.querySelector('[aria-label="Cheapest pint nearby"]');
    expect(price).toBeNull();
    expect(container.textContent).not.toContain("Old Arms");
  });
});

describe("an empty Tonight summary", () => {
  it("states its missing sources without claiming the whole city is quiet", async () => {
    whatsOnGlance.mockReturnValue({ status: "empty", rows: [] });
    await act(async () => root?.render(createElement(PalChat, { key: "empty-receipts" })));
    const tonight = container.querySelector('[aria-label="Tonight at a glance"]');
    expect(tonight?.textContent).toContain("No listings in this view tonight");
    expect(tonight?.textContent).toContain("No listing sources returned");
    expect(tonight?.querySelector('a[href="/tonight"]')).not.toBeNull();
  });
});
