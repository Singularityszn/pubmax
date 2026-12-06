// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const seams = vi.hoisted(() => ({
  native: false,
  pick: vi.fn(),
  boundFetch: vi.fn(),

  viewer: { phase: "signed-in", signedIn: true, signedOut: false, unresolved: false },
}));

vi.mock("@/components/identity/ContributionGateDialog", () => ({
  useContributionGate: () => ({
    requestContribution: async (action: (auth: { userId: string; accessToken: string }) => unknown) => {
      await action({ userId: "account-1", accessToken: "test-access-token" });
    },
    contributionGateDialog: null,
  }),
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => seams.viewer,
}));
vi.mock("@/lib/accountBoundFetch", () => ({
  accountBoundFetch: seams.boundFetch,
}));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({ user: { id: "fake-account" } }) }));
vi.mock("@/lib/nativePlatform", () => ({ isNativeApp: () => seams.native }));
vi.mock("@/lib/nativeCamera", () => ({ pickNativePhoto: seams.pick }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ session: null, loading: false }) }));
vi.mock("@/components/map/VenuePriceThen", () => ({ default: () => null }));

import BoardReader from "@/components/board/BoardReader";
import BarTabSection from "@/app/pubs/[id]/BarTabSection";
import { LedgerLiveProvider } from "@/components/ledger/LedgerLive";
import { BOARD_READ_KEYLESS_LINE } from "@/lib/boardRead";

const READ_ANSWER = {
  venueId: "venue-eltcmh",
  photo: { sha256: "b".repeat(64) },
  proposals: [
    { id: "row-1", name: "Guinness", category: "beer", measure: "pint", measureLabel: "", pricePence: 620, confidence: "clear" },
    { id: "row-2", name: "Camden Hells", category: "beer", measure: "half", measureLabel: "", pricePence: 340, confidence: "likely" },
    { id: "row-3", name: "House red", category: "wine", measure: "other", measureLabel: "175ml", pricePence: 750, confidence: "unsure" },
  ],
  keptOut: [{ id: "row-4", name: "Scotch egg", pricePence: 450 }],
};

let container: HTMLDivElement;
let root: Root;

function boardPhoto(): File {
  return new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "board.jpg", { type: "image/jpeg" });
}

async function render(): Promise<void> {
  await act(async () => {
    root.render(createElement(BoardReader, { venueId: "venue-eltcmh", venueName: "The Blackfriar" }));
  });
}

async function choosePhoto(file: File): Promise<void> {
  const input = container.querySelector<HTMLInputElement>("[data-testid='board-photo-input']");
  if (!input) throw new Error("the photo picker did not render");
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function click(testId: string): Promise<void> {
  const button = container.querySelector<HTMLButtonElement>(`[data-testid='${testId}']`);
  if (!button) throw new Error(`${testId} did not render`);
  await act(async () => {
    button.click();
  });
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  seams.native = false;
  seams.pick.mockReset();
  seams.boundFetch.mockReset();
  vi.stubGlobal("URL", class extends URL { static createObjectURL() { return "blob:fake-menu"; } static revokeObjectURL() {} });
  seams.viewer = { phase: "signed-in", signedIn: true, signedOut: false, unresolved: false };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("BoardReader", () => {
  it.each(["pint", "half"] as const)("keeps %s Bar Tab prices and authors without price dates", async (measure) => {
    const tile = { priceGbp: 2.5, measure, drink: "Lager", handle: "a PUBMAXXER", note: "", createdAt: "2026-11-23T12:00:00Z" };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      pintPrice: null, publicPricePresence: "absent", claims: [], entries: [], familyEntries: [],
      barTab: { tileCount: 4, photoCount: 1, cheapestGbp: null, tiles: [
        { ...tile, id: "photo", kind: "photo", photoUrl: "/photo.jpg" },
        { ...tile, id: "receipt", kind: "receipt", photoUrl: null },
        { ...tile, id: "menu", kind: "receipt", priceGbp: null, menuPriceCount: 2, photoUrl: null },
        { ...tile, id: "memory", kind: "receipt", priceGbp: null, photoUrl: null },
      ] },
    })));
    await act(async () => root.render(<LedgerLiveProvider venueId="venue-eltcmh"><BarTabSection venueId="venue-eltcmh" venueName="The Blackfriar" /></LedgerLiveProvider>));
    for (const id of ["photo", "receipt"]) {
      const row = container.querySelector(`a[href="/p/${id}"]`);
      const text = row?.textContent;
      expect(text).toContain("a PUBMAXXER");
      expect(text).toContain("£2.50");
      expect(text).not.toContain("23 Nov 2026");
      expect(text).not.toContain("Price reported");
      expect(row?.querySelector("time")).toBeNull();
      if (measure === "half") expect(text).toContain("Half");
    }
    const menu = container.querySelector('a[href="/p/menu"]');
    expect(menu?.textContent).toContain("2 drink prices");
    expect(menu?.textContent).not.toContain("Menu checked");
    expect(menu?.querySelector("time")).toBeNull();
    expect(container.querySelector('a[href="/p/memory"] time')?.textContent).toBe("23 Nov 2026");
  });
  it("shows an unavailable tab instead of an empty claim when the live read fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("store unavailable")));
    await act(async () => root.render(
      <LedgerLiveProvider venueId="venue-eltcmh">
        <BarTabSection venueId="venue-eltcmh" venueName="The Blackfriar" />
      </LedgerLiveProvider>,
    ));
    expect(container.querySelector("#tab")?.textContent).toContain("The Bar Tab did not answer just now.");
    expect(container.textContent).not.toContain("No pints on the tab yet.");
  });

  it("retries a failed Bar Tab read from the Bar Tab section", async () => {
    const fetchLedger = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json({
      claims: [], entries: [], familyEntries: [], barTab: { tileCount: 0, tiles: [] },
    }));
    vi.stubGlobal("fetch", fetchLedger);
    await act(async () => root.render(
      <LedgerLiveProvider venueId="venue-eltcmh">
        <BarTabSection venueId="venue-eltcmh" venueName="The Blackfriar" />
      </LedgerLiveProvider>,
    ));
    const button = [...container.querySelectorAll<HTMLButtonElement>("#tab button")].find((item) => item.textContent === "Try again");
    expect(button?.textContent).toBe("Try again");
    await act(async () => button!.click());
    expect(container.querySelector("#tab")?.textContent).toContain("No pints on the tab yet");
  });

  it("sends the selected drinks with one photo and refreshes the venue on success", async () => {
    const reload = vi.fn();
    seams.boundFetch.mockResolvedValueOnce(Response.json(READ_ANSWER))
      .mockResolvedValueOnce(Response.json({ error: "Could not save. Try again." }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ id: "fake-menu-record", checkedAt: "2026-11-23T12:00:00Z" }, { status: 201 }));
    await act(async () => root.render(<BoardReader venueId="venue-eltcmh" venueName="Test Pub" onLogged={reload} />));
    await choosePhoto(boardPhoto());
    await click("board-read");
    const cards = container.querySelectorAll("[data-testid='board-row']");
    expect(cards).toHaveLength(3);
    const tick = cards[1]!.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    await act(async () => tick.click());
    await click("board-confirm");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Try again");
    expect(reload).not.toHaveBeenCalled();
    await click("board-confirm");
    const attempts = seams.boundFetch.mock.calls.slice(1);
    expect(attempts).toHaveLength(2);
    for (const [, path, init] of attempts) {
      expect(path).toBe("/api/price-submit");
      expect(JSON.parse(init.body.get("rows"))).toEqual([
        { name: "Guinness", category: "beer", measure: "pint", measureLabel: "", pricePence: 620 },
        { name: "House red", category: "wine", measure: "other", measureLabel: "175ml", pricePence: 750 },
      ]);
      expect(init.body.get("menu_photo").name).toBe("board.jpg");
      expect(init.body.has("receipt_photo")).toBe(false);
    }
    expect(attempts[0]![2].body.get("clientRequestId")).toBe(attempts[1]![2].body.get("clientRequestId"));
    expect(container.querySelector('a[href="/p/fake-menu-record"]')).not.toBeNull();
    expect(container.textContent).toContain("Menu checked");
    expect(container.textContent).not.toContain("23 Nov 2026");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("keeps the menu unsaved when the drinker unticks every row", async () => {
    seams.boundFetch.mockResolvedValue(new Response(JSON.stringify(READ_ANSWER), { status: 200 }));
    await render();
    await choosePhoto(boardPhoto());
    await click("board-read");
    for (const tick of container.querySelectorAll<HTMLInputElement>("[data-testid='board-row'] input[type='checkbox']")) {
      await act(async () => {
        tick.click();
      });
    }
    expect(container.querySelector("[data-testid='board-confirm']")).toBeNull();
    expect(seams.boundFetch.mock.calls.some(([, path]) => path === "/api/price-submit")).toBe(false);
  });

  it("says the one keyless line and offers nothing else", async () => {
    seams.boundFetch.mockResolvedValue(
      new Response(JSON.stringify({ error: BOARD_READ_KEYLESS_LINE, code: "BOARD_READER_KEYLESS" }), { status: 503 }),
    );
    await render();
    await choosePhoto(boardPhoto());
    await click("board-read");
    expect(container.textContent).toBe(BOARD_READ_KEYLESS_LINE);
    expect(container.querySelector("button")).toBeNull();
  });

  it("asks a signed-out viewer to sign in, and stays neutral before the session answers", async () => {
    seams.viewer = { phase: "unresolved", signedIn: false, signedOut: false, unresolved: true };
    await render();
    expect(container.querySelector("a")).toBeNull();
    seams.viewer = { phase: "signed-out", signedIn: false, signedOut: true, unresolved: false };
    await render();
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/login?from=%2Fpubs%2Fvenue-eltcmh%23board");
    expect(container.querySelector("[data-testid='board-photo-input']")).toBeNull();
  });
});

describe("BoardReader native picker recovery", () => {
  it.each(["blocked", "failed", "cancelled"])("handles a %s picker result without reading a board", async (outcome) => {
    seams.native = true;
    const message = outcome === "failed" ? "Selected photo unreadable." : "Enable the camera in Settings.";
    seams.pick.mockResolvedValue({ outcome, message });
    await render();
    const choose = [...container.querySelectorAll("button")].find((node) => node.textContent === "Choose a photo")!;
    await act(async () => choose.click());
    expect(seams.pick).toHaveBeenCalledWith("board");
    expect(container.querySelector('[role="alert"]')?.textContent ?? "").toBe(outcome === "cancelled" ? "" : message);
    expect(container.querySelector('[data-testid="board-read"]')).toBeNull();
    expect(seams.boundFetch).not.toHaveBeenCalled();
    expect(seams.boundFetch.mock.calls.some(([, path]) => path === "/api/price-submit")).toBe(false);
  });
});
