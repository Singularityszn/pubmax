// @vitest-environment jsdom

import { act } from "react";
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
import { jpegFile } from "@/__tests__/helpers/jpegFile";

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
  return jpegFile("board.jpg");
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
});
