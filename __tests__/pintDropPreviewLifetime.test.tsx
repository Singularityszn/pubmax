// @vitest-environment jsdom

// A PREVIEW URL LIVES AS LONG AS SOMETHING SHOWS IT (review findings CMP-2 and
// NEW-1). Changing one photo slot may not revoke another slot's preview,
// posting may not revoke the previews the optimistic row is about to render,
// and unmount preserves photos retained for a stored retry.

import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ post: vi.fn() }));
import { setProviderIdentity } from "@/lib/authProviderRevision";

vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: null, session: null, loading: false, configured: false,
    handle: null, identityResolved: true, getCurrentUserId: () => null,
  }),
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: io.post }));
vi.mock("@/components/map/composer/useVenueDraft", () => ({ useVenueDraft: () => ({ draftReady: true, beerReport: false }) }));
vi.mock("@/components/map/composer/useIsMobileComposer", () => ({ useIsMobileComposer: () => true }));
vi.mock("@/components/map/composer/useSpeechDictation", () => ({
  useSpeechDictation: () => ({ speechSupported: false, listening: false, error: "", toggleListening: () => {} }),
}));
vi.mock("@/components/map/composer/useActiveRound", () => ({ useActiveRound: () => false }));
vi.mock("@/components/map/VenuePriceStory", () => ({ default: () => null }));

import { usePintDrops, type PintDropsState } from "@/components/map/usePintDrops";
import { useOptimisticSpillRetry } from "@/components/feed/useOptimisticSpillRetry";
import VenuePintsTab from "@/components/map/inspector/VenuePintsTab";
import PintDropsList from "@/components/map/inspector/PintDropsList";
import { computeVenuePriceStory } from "@/lib/thenVsNow";
import { buildOptimisticSpillRetryFormData, readOptimisticSpills } from "@/lib/optimisticSpillPost";
import { trackEvent } from "@/lib/analytics";
import { jpegFile } from "@/__tests__/helpers/jpegFile";

let container: HTMLDivElement;
let root: Root;
let drops: PintDropsState;
let minted = 0;

function DropProbe() {
  const state = usePintDrops();
  useEffect(() => { drops = state; }, [state]);
  return null;
}

function RetryProbe({ id }: { id: string }) {
  const retry = useOptimisticSpillRetry();
  return createElement("button", { onClick: () => retry(id) }, "Retry");
}

function ComposerProbe({ open }: { open: boolean }) {
  const state = usePintDrops();
  useEffect(() => { drops = state; }, [state]);
  return createElement(VenuePintsTab, {
    venue: { id: "venue-1", name: "The Crown" } as never,
    tab: "pints", pintDrops: { ...state, composerOpen: open }, drops: [], lastTrainDecision: null,
  });
}

function DropListProbe() {
  const state = usePintDrops();
  useEffect(() => { drops = state; }, [state]);
  return createElement(PintDropsList, {
    venue: { id: "venue-1", name: "The Crown" } as never,
    drops: state.dropsByVenueId.get("venue-1") ?? [],
    lastTrainDecision: null,
    reportDrop: state.reportDrop,
    withSummaries: new Map(),
  });
}

const photo = (name: string) => jpegFile(name);

const revoked = () => vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url);

beforeEach(async () => {
  vi.mocked(trackEvent).mockClear();
  setProviderIdentity("supabase", "preview-account-a");
  vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("pubmax_handle", "alice");
  minted = 0;
  io.post.mockReset();
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ drops: [] }) }));
  vi.stubGlobal("URL", Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(() => `blob:preview-${++minted}`),
    revokeObjectURL: vi.fn(),
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(createElement(DropProbe)); });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Pint Drop preview URL lifetime", () => {
  it("does not say there are no Pint Drops when a listed price is shown", async () => {
    const state = drops;
    await act(async () => root.render(createElement(VenuePintsTab, {
      venue: { id: "venue-1", name: "The Crown", hasRecordedPrice: true } as never,
      tab: "pints", pintDrops: { ...state, venueDropStatus: new Map([["venue-1", "ready" as const]]) },
      drops: [], lastTrainDecision: null,
    })));

    expect(container.textContent).toContain("Log what you paid");
    expect(container.textContent).not.toContain("No Pint Drops here yet.");
  });

  it("keeps a rejected price visibly unsaved after a later unpriced save", async () => {
    await act(async () => root.render(createElement(DropListProbe)));
    io.post.mockResolvedValue(new Response("{}", { status: 200 }));
    io.post.mockResolvedValueOnce(new Response(JSON.stringify({
      error: "Sign in to post a price under your name.",
    }), { status: 401 }));
    await act(async () => drops.setDropForm((form) => ({ ...form, price: "4.73", drink: "Guinness" })));
    await act(async () => { await drops.submitDrop({ preventDefault() {} } as never, "venue-1"); });
    const assertUnsaved = () => {
      const row = [...container.querySelectorAll(".dropCard")].find((card) => card.textContent?.includes("£4.73"))!;
      expect(row).toBeTruthy();
      expect.soft(row.textContent).toContain("Not saved");
      expect.soft(row.textContent).not.toContain("Contributor");
      expect.soft(drops.venueSignals.get("venue-1")?.pintTrust).toBe("none");
      expect.soft(drops.venueSignals.get("venue-1")?.provisionalContributorPrice).toBeNull();
    };
    assertUnsaved();
    io.post.mockResolvedValueOnce(new Response(JSON.stringify({ drop: {
      id: "saved-note", venueId: "venue-1", handle: "alice", priceGbp: null,
      drink: "", passedDownNote: "A note without a price", era: "", vibeTags: [],
      visibility: "public", provenance: "anecdote", status: "visible",
      createdAt: new Date().toISOString(), pintPhotoUrl: null, venuePhotoUrl: null,
    } }), { status: 201 }));
    await act(async () => drops.setDropForm((form) => ({ ...form, price: "", note: "A note without a price" })));
    await act(async () => { await drops.submitDrop({ preventDefault() {} } as never, "venue-1"); });
    expect(drops.dropMsg).toMatchObject({ ok: true });
    expect(container.textContent).toContain("A note without a price");
    expect(vi.mocked(trackEvent).mock.calls.filter(([event]) => event === "pint_drop_price_submitted")).toHaveLength(0);
    assertUnsaved();
  });

  // Account ownership applies to the displayed refusal.
  it.each([true, false])("removes a displayed refusal on account switch (open: %s)", async (open) => {
    const message = "You already logged a price here today.";
    await act(async () => { root.render(createElement(ComposerProbe, { open })); });
    io.post.mockResolvedValueOnce(new Response(JSON.stringify({ error: message }), { status: 409 }));
    await act(async () => { drops.setDropForm((form) => ({ ...form, price: "5.50", drink: "Pale ale" })); });
    await act(async () => { await drops.submitDrop({ preventDefault() {} } as never, "venue-1"); });
    await vi.waitFor(() => {
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(message);
    });
    await act(async () => { setProviderIdentity("supabase", "preview-account-b"); });
    expect(container.textContent).not.toContain(message);
    expect(drops.dropMsg).toBeNull();
    await act(async () => { setProviderIdentity("supabase", "preview-account-a"); });
    expect(container.textContent).not.toContain(message);
    expect(io.post).toHaveBeenCalledTimes(1);
  });

  it.each([[201, false], [201, true], [409, false], [409, true]] as const)(
    "disposes an abandoned price before its delayed response (status: %s, bill: %s)", async (status, withBill) => {
    let answer!: (response: Response) => void;
    io.post.mockReturnValueOnce(new Promise<Response>((resolve) => { answer = resolve; }));
    await act(async () => {
      drops.pickPhoto("pint", photo("pint.jpg"), null);
      if (withBill) drops.pickPhoto("receipt", photo("bill.jpg"), null);
      drops.setDropForm((form) => ({ ...form, price: "5.50", drink: "Pale ale" }));
    });
    let pending: void | Promise<void>;
    await act(async () => { pending = drops.submitDrop({ preventDefault() {} } as never, "venue-1"); });
    const optimisticId = drops.dropsByVenueId.get("venue-1")?.[0]?.id;
    expect(optimisticId).toMatch(/^optimistic-/);
    expect(drops.dropMsg?.text).toBe("Cheers. Saving your Pint Drop…");
    await act(async () => { setProviderIdentity("supabase", "preview-account-b"); });
    const expectedPreviews = withBill ? ["blob:preview-1", "blob:preview-2"] : ["blob:preview-1"];
    expect(drops.dropsByVenueId.get("venue-1")).toEqual([]);
    expect(readOptimisticSpills(localStorage)).toEqual([]);
    expect(revoked()).toEqual(expectedPreviews);
    expect(drops.dropMsg).toBeNull();
    await act(async () => { setProviderIdentity("supabase", "preview-account-a"); });
    expect(drops.dropMsg).toBeNull();
    await act(async () => {
      answer(new Response(JSON.stringify({
        error: "Old account refusal",
        drop: { id: "old-account-price", venueId: "venue-1" },
      }), { status }));
      await pending;
    });
    expect(container.querySelector("button")).toBeNull();
    expect(drops.dropMsg).toBeNull();
    expect(drops.dropsByVenueId.get("venue-1")).toEqual([]);
    expect(readOptimisticSpills(localStorage)).toEqual([]);
    expect(revoked()).toEqual(expectedPreviews);
    expect(io.post).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    expect(revoked()).toEqual(expectedPreviews);
    root = createRoot(container);
  });

  it.each([201, 409])("preserves the new account's pending price and Saving banner after an old response (status: %s)", async (status) => {
    let answerOld!: (response: Response) => void;
    let answerNew!: (response: Response) => void;
    io.post.mockResolvedValue(new Response("{}", { status: 200 }));
    io.post.mockReturnValueOnce(new Promise<Response>((resolve) => { answerOld = resolve; }));
    io.post.mockReturnValueOnce(new Promise<Response>((resolve) => { answerNew = resolve; }));
    await act(async () => {
      drops.pickPhoto("pint", photo("old-pint.jpg"), null);
      drops.pickPhoto("receipt", photo("old-bill.jpg"), null);
      drops.setDropForm((form) => ({ ...form, price: "5.50", drink: "Pale ale" }));
    });
    let oldPending: void | Promise<void>;
    await act(async () => { oldPending = drops.submitDrop({ preventDefault() {} } as never, "venue-1"); });
    await act(async () => { setProviderIdentity("supabase", "preview-account-b"); });
    await act(async () => {
      drops.pickPhoto("pint", photo("new-pint.jpg"), null);
      drops.pickPhoto("receipt", photo("new-bill.jpg"), null);
      drops.setDropForm((form) => ({ ...form, price: "6.00", drink: "Lager" }));
    });
    let newPending: void | Promise<void>;
    await act(async () => { newPending = drops.submitDrop({ preventDefault() {} } as never, "venue-1"); });
    const newDrop = drops.dropsByVenueId.get("venue-1")?.[0];
    expect(newDrop?.pintPhotoUrl).toBe("blob:preview-3");
    expect(newDrop?.receiptPhotoUrl).toBe("blob:preview-4");
    const newMessage = drops.dropMsg;
    expect(newMessage?.text).toBe("Cheers. Saving your Pint Drop…");
    await act(async () => {
      answerOld(new Response(JSON.stringify({
        error: "Old account refusal",
        drop: { id: "old-account-price", venueId: "venue-1" },
      }), { status }));
      await oldPending;
    });
    expect(drops.dropsByVenueId.get("venue-1")).toEqual([newDrop]);
    expect(readOptimisticSpills(localStorage).map(({ drop }) => drop.id)).toEqual([newDrop?.id]);
    expect(drops.dropMsg).toEqual(newMessage);
    expect(revoked()).toEqual(["blob:preview-1", "blob:preview-2"]);
    await act(async () => {
      answerNew(new Response(JSON.stringify({ drop: {
        id: "new-account-price", venueId: "venue-1", handle: "bob", priceGbp: 6,
        drink: "Lager", passedDownNote: "", era: "", vibeTags: [],
        visibility: "public", provenance: "contributor", status: "visible",
        createdAt: new Date().toISOString(), pintPhotoUrl: null, venuePhotoUrl: null,
        priceEvidence: "receipt",
      } }), { status: 201 }));
      await newPending;
    });
    expect(drops.dropsByVenueId.get("venue-1")?.map((drop) => drop.id)).toEqual(["new-account-price"]);
    expect(readOptimisticSpills(localStorage).map(({ drop }) => drop.id)).toEqual(["new-account-price"]);
    expect(revoked()).toEqual(["blob:preview-1", "blob:preview-2", "blob:preview-3", "blob:preview-4"]);
    expect(drops.dropMsg?.ok).toBe(true);
    expect(io.post.mock.calls.filter(([url]) => url === "/api/pint-drops")).toHaveLength(2);
  });

  it("retries a failed half with its original bill after leaving Map", async () => {
    // A live bill must survive retry, even when CSP blocks blob fetches.
    const bill = new File([jpegFile("bill.jpg"), "original bill bytes"], "bill.jpg", { type: "image/jpeg" });
    io.post.mockRejectedValueOnce(new TypeError("Offline"));
    await act(async () => {
      drops.pickPhoto("receipt", bill, null);
      drops.setDropForm((form) => ({ ...form, price: "3.40", drink: "Guinness", measure: "half" }));
    });
    await act(async () => { await drops.submitDrop({ preventDefault() {} } as never, "venue-1"); });
    const entry = readOptimisticSpills(localStorage)[0]!;
    expect(entry.drop.optimistic?.state).toBe("failed");
    const failedDrops = drops.dropsByVenueId.get("venue-1") ?? [];
    expect(failedDrops).toHaveLength(1);
    const story = computeVenuePriceStory(
      { id: "venue-1", name: "The Crown", cheapestPrice: null } as never,
      failedDrops,
    );
    expect(story.now).toBeNull();
    vi.mocked(fetch).mockRejectedValue(new TypeError("Blocked by connect-src CSP"));

    const form = await buildOptimisticSpillRetryFormData(entry.retry!);
    expect(form.get("measure")).toBe("half");
    expect(form.get("priceGbp")).toBe("3.40");
    const receipt = form.get("receipt_photo") as File;
    expect(receipt.size).toBe(bill.size);
    expect(await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsText(receipt);
    })).toContain("original bill bytes");

    await act(async () => root.unmount());
    root = createRoot(container);
    io.post.mockResolvedValueOnce(Response.json({ drop: {
      ...entry.drop, id: "recovered-drop", optimistic: undefined,
    } }));
    await act(async () => root.render(createElement(RetryProbe, { id: entry.clientRequestId })));
    await act(async () => container.querySelector("button")!.click());
    expect(io.post).toHaveBeenCalledTimes(2);
    const retried = io.post.mock.calls[1]![1].body as FormData;
    expect(retried.get("clientRequestId")).toBe(entry.clientRequestId);
    expect(retried.get("measure")).toBe("half");
    expect(retried.get("priceGbp")).toBe("3.40");
    expect(await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsText(retried.get("receipt_photo") as File);
    })).toContain("original bill bytes");
    expect(readOptimisticSpills(localStorage)[0]?.drop.id).toBe("recovered-drop");
    expect(revoked()).toEqual(["blob:preview-1"]);
    await expect(buildOptimisticSpillRetryFormData(entry.retry!)).rejects.toThrow("Photo preview is no longer available.");
  });

  it("changing the receipt slot revokes only the receipt it replaced", async () => {
    await act(async () => { drops.pickPhoto("pint", photo("pint.jpg"), null); });
    await act(async () => { drops.pickPhoto("receipt", photo("bill.jpg"), null); });
    expect(revoked()).toEqual([]);
    await act(async () => { drops.pickPhoto("receipt", photo("bill-2.jpg"), null); });
    expect(revoked()).toEqual(["blob:preview-2"]);
    expect(drops.pintPhoto?.previewUrl).toBe("blob:preview-1");
    await act(async () => { drops.removePhoto("receipt"); });
    expect(revoked()).toEqual(["blob:preview-2", "blob:preview-3"]);
  });

  it("unmount revokes every preview still held, once each", async () => {
    await act(async () => { drops.pickPhoto("pint", photo("pint.jpg"), null); });
    await act(async () => { drops.pickPhoto("venue", photo("venue.jpg"), null); });
    await act(async () => { drops.pickPhoto("venue", photo("venue-2.jpg"), null); });
    await act(async () => root.unmount());
    expect(revoked().sort()).toEqual(["blob:preview-1", "blob:preview-2", "blob:preview-3"]);
    root = createRoot(container);
  });

  it("posting keeps the previews the optimistic row shows until the server row replaces it", async () => {
    let answer!: (value: unknown) => void;
    io.post.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await act(async () => { drops.pickPhoto("pint", photo("pint.jpg"), null); });
    await act(async () => { drops.pickPhoto("receipt", photo("bill.jpg"), null); });
    await act(async () => {
      drops.setDropForm((form) => ({ ...form, price: "5.50", drink: "Pale ale" }));
    });
    await act(async () => {
      drops.submitDrop({ preventDefault() {} } as never, "venue-1", { venueName: "The Crown" });
    });

    expect(drops.pintPhoto).toBeNull();
    expect(drops.receiptPhoto).toBeNull();
    const optimistic = drops.dropsByVenueId.get("venue-1")?.[0];
    expect(optimistic?.pintPhotoUrl).toBe("blob:preview-1");
    expect(optimistic?.receiptPhotoUrl).toBe("blob:preview-2");
    expect(revoked()).toEqual([]);

    // A blob: URL dies with the document, so it is never written to storage.
    const stored = readOptimisticSpills(localStorage);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.drop.pintPhotoUrl).toBeNull();
    expect(localStorage.getItem("pubmax:optimistic-spill-posts:v1")).not.toContain("blob:");

    await act(async () => {
      answer({
        ok: true,
        json: async () => ({
          drop: {
            id: "drop-1", venueId: "venue-1", handle: "alice", priceGbp: 5.5,
            drink: "Pale ale", passedDownNote: "", era: "", vibeTags: [],
            provenance: "contributor", status: "visible", visibility: "public",
            pintPhotoUrl: "https://cdn.example/pint.jpg", venuePhotoUrl: null,
            createdAt: new Date().toISOString(),
          },
        }),
      });
    });
    expect(drops.dropsByVenueId.get("venue-1")?.[0]?.id).toBe("drop-1");
    expect(revoked().sort()).toEqual(["blob:preview-1", "blob:preview-2"]);

    await act(async () => root.unmount());
    expect(revoked()).toHaveLength(2);
    root = createRoot(container);
  });
});
