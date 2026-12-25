// @vitest-environment jsdom

import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The hook, action fetch and account abort signal are real. Authentication,
// tokens, analytics and the HTTP transport are boundary doubles.
const auth = vi.hoisted(() => ({ id: "pending-account-a", handle: "alice" }));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: { id: auth.id },
    session: { user: { id: auth.id }, access_token: "disposable-token" },
    loading: false, configured: true, handle: auth.handle, identityResolved: true,
    getCurrentUserId: () => auth.id,
  }),
}));
vi.mock("@/lib/authClient", () => ({ getAccessToken: async () => "disposable-token" }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
const haptic = vi.hoisted(() => vi.fn());
vi.mock("@/lib/nativeHaptics", () => ({ haptic }));
const fitMomentPhoto = vi.hoisted(() => vi.fn());
vi.mock("@/lib/momentPhotoFit", () => ({ fitMomentPhoto }));

import { writeActiveRoundCode } from "@/lib/activeRound";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { publishAuthActionState } from "@/lib/authedFetch";
import { usePintDrops, type DropWithPhotos, type PintDropsState } from "@/components/map/usePintDrops";
import { readOptimisticSpills, writeOptimisticSpills } from "@/lib/optimisticSpillPost";
import { trackEvent } from "@/lib/analytics";
import { PINT_DROP_UNCONFIRMED } from "@/lib/pintDropSubmission";
import { UPLOAD_PHOTO_MAX_BYTES } from "@/lib/uploadBodyLimit";
import PintDropComposer from "@/components/map/PintDropComposer";
import PintDropMessage from "@/components/map/PintDropMessage";
import CommentThread from "@/components/pintdrop/CommentThread";
import { readCommentDraft } from "@/lib/socialDrafts";
import { holdPrice } from "@/lib/heldPrice";
import { bindDeviceAccountOwner, clearDeviceAccountSessionArtifacts, DEVICE_ACCOUNT_OWNER_KEY, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { readLastLoggedDrink, readPintDropDraft, takePintDropSignInHandoff, writeLastLoggedDrink, writePintDropSignInHandoff } from "@/lib/pintDropDraft";
import type { SpeechRecognitionLike } from "@/lib/pintDropSpeech";
import { defined } from "@/__tests__/helpers/defined";
import { jpegFile } from "@/__tests__/helpers/jpegFile";

type PriceRequest = {
  signal: AbortSignal;
  body: FormData;
  resolve: (response: Response) => void;
  reject: (error: unknown) => void;
};

let container: HTMLDivElement;
let root: Root;
let drops: PintDropsState;
let aborted: number;
let minted: number;
let requests: PriceRequest[];
let holdRound: boolean;
let answerRound: ((response: Response) => void) | undefined;

function serverDrop(id: string): DropWithPhotos {
  return {
    id, venueId: "venue-1", handle: "alice", priceGbp: 5.5,
    drink: "Pale ale", passedDownNote: "", era: "", vibeTags: [],
    visibility: "public", provenance: "contributor", status: "visible",
    createdAt: "2026-11-04T12:00:00.000Z", pintPhotoUrl: null, venuePhotoUrl: null,
  };
}

const publicDrop = serverDrop("existing-public-price");
const otherPending: DropWithPhotos = {
  ...serverDrop("optimistic-other-request"),
  optimistic: {
    state: "pending", message: "Posting Spill", uploadProgress: null,
    canRetry: false, clientRequestId: "other-request",
  },
};

function Probe({ composer = false, feedback = false, venueId = "venue-1" }: { composer?: boolean | "when-open"; feedback?: boolean; venueId?: string }) {
  const state = usePintDrops();
  useEffect(() => { drops = state; }, [state]);
  if (feedback) return state.dropMsg ? createElement(PintDropMessage, { msg: state.dropMsg }) : null;
  return composer && (composer === true || state.composerOpen)
    ? createElement(PintDropComposer, { venueId, state })
    : createElement("p", { role: "status" }, state.dropMsg?.text);
}

const photo = jpegFile;

const revoked = () => vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url);
const mapIds = () => drops.dropsByVenueId.get("venue-1")?.map((drop) => drop.id);
const storedIds = () => readOptimisticSpills(localStorage).map(({ drop }) => drop.id);

function switchAccount(id: string, handle: string) {
  auth.id = id;
  auth.handle = handle;
  setProviderIdentity("supabase", id);
}

async function startPrice(withBill: boolean, withPint = true, heavyBill = 0) {
  await act(async () => {
    if (withPint) drops.pickPhoto("pint", photo("pint.jpg"), null);
    if (withBill) drops.pickPhoto("receipt", photo("bill.jpg"), null);
    if (heavyBill) drops.pickPhoto("receipt", photo("bill.jpg", heavyBill), null);
    drops.setDropForm((form) => ({ ...form, price: "5.50", drink: "Pale ale" }));
  });
  let pending: void | Promise<void>;
  await act(async () => { pending = drops.submitDrop({ preventDefault() {} } as never, "venue-1"); });
  return { pending: pending!, optimistic: defined(drops.dropsByVenueId.get("venue-1")?.[0]) };
}

beforeEach(async () => {
  haptic.mockReset();
  fitMomentPhoto.mockReset();
  vi.mocked(trackEvent).mockClear();
  auth.id = "pending-account-a";
  auth.handle = "alice";
  setProviderIdentity("supabase", auth.id);
  publishAuthActionState({ status: "signed-in", identityResolved: true });
  vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  localStorage.setItem("pubmax_handle", "alice");
  writeOptimisticSpills(localStorage, [
    { clientRequestId: "existing-saved-request", drop: publicDrop },
    { clientRequestId: "other-request", drop: otherPending },
  ]);
  aborted = 0;
  minted = 0;
  requests = [];
  holdRound = false;
  answerRound = undefined;
  vi.stubGlobal("URL", Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(() => `blob:pending-preview-${++minted}`),
    revokeObjectURL: vi.fn(),
  }));
  vi.stubGlobal("fetch", vi.fn((url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") {
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer disposable-token");
      if (String(url) === "/api/pint-drops") {
        return new Promise<Response>((resolve, reject) => {
          const signal = init.signal!;
          const onAbort = () => {
            aborted += 1;
            reject(signal.reason);
          };
          requests.push({
            signal, body: init.body as FormData,
            resolve: (response) => { signal.removeEventListener("abort", onAbort); resolve(response); },
            reject: (error) => { signal.removeEventListener("abort", onAbort); reject(error); },
          });
          signal.addEventListener("abort", onAbort, { once: true });
        });
      }
      if (String(url).startsWith("/api/rounds/") && holdRound &&
          JSON.parse(String(init.body)).action === "addStop") {
        return new Promise<Response>((resolve) => { answerRound = resolve; });
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ drops: [publicDrop, otherPending] }), { status: 200 }));
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(createElement(Probe)); });
});

it("keeps an unsent Pint Drop comment private across an account switch and a reopen", async () => {
  const showThread = async () => {
    await act(async () => root.render(createElement(CommentThread, { dropId: publicDrop.id })));
    const toggle = container.querySelector<HTMLButtonElement>("button")!;
    if (toggle.getAttribute("aria-expanded") === "false") await act(async () => toggle.click());
    return container.querySelector<HTMLTextAreaElement>('[aria-label="Your comment"]')!;
  };
  bindDeviceAccountOwner(auth.id, localStorage, sessionStorage);
  localStorage.setItem("pubmax_handle", "alice");
  const typeComment = (field: HTMLTextAreaElement, text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await typeComment(await showThread(), "Private thought");
  await act(async () => root.render(null));
  expect((await showThread()).value).toBe("Private thought");
  switchAccount("pending-account-b", "bob");
  bindDeviceAccountOwner(auth.id, localStorage, sessionStorage);
  expect((await showThread()).value).toBe("");
  expect(container.querySelector<HTMLInputElement>('[aria-label="Your handle"]')?.value).toBe("bob");
  await act(async () => root.render(null));
  const field = await showThread();
  expect(field.value).toBe("");
  // Another tab signs out before this tab receives the provider event.
  releaseDeviceAccountOwner(localStorage, sessionStorage);
  await typeComment(field, "Late edit");
  expect(readCommentDraft(auth.id, publicDrop.id).body).toBe("");
});

it("does not celebrate an optimistic price that the server refuses", async () => {
  await act(async () => root.render(createElement(Probe, { feedback: true })));
  const { pending } = await startPrice(false, false);
  expect(container.textContent).toContain("Saving your Pint Drop");
  expect(drops.dropMsg?.saved).toBeUndefined();
  expect(haptic).not.toHaveBeenCalled();
  expect(vi.mocked(trackEvent).mock.calls.filter(([event]) => event === "pint_drop_price_submitted")).toHaveLength(0);
  await act(async () => {
    defined(requests[0]).resolve(new Response(JSON.stringify({ error: "Price refused" }), { status: 400 }));
    await pending;
  });
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  expect(drops.dropMsg?.saved).toBeUndefined();
  expect(haptic).not.toHaveBeenCalled();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  publishAuthActionState({ status: "unknown", identityResolved: false });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it.each(["public", "friends"] as const)("announces the completed %s price once after the server answers", async (visibility) => {
  await act(async () => root.render(createElement(Probe, { feedback: true })));
  await act(async () => { drops.setVisibility(visibility); });
  vi.useFakeTimers();
  const { pending } = await startPrice(false, false);
  expect(trackEvent).toHaveBeenCalledWith("pint_drop_price_attempted");
  expect(trackEvent).not.toHaveBeenCalledWith("pint_drop_price_submitted");
  expect(haptic).not.toHaveBeenCalled();
  await act(async () => {
    defined(requests[0]).resolve(new Response(JSON.stringify({ drop: { ...serverDrop("saved-price"), visibility } }), { status: 201 }));
    await pending;
  });
  expect(drops.dropMsg?.saved?.requestId).toBe(defined(requests[0]).body.get("clientRequestId"));
  expect(Boolean(container.querySelector(".pintReceipt--stub"))).toBe(visibility === "public");
  if (visibility === "public") expect(haptic).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(420); });
  expect(haptic).toHaveBeenCalledExactlyOnceWith("contribution-kept");
  expect(vi.mocked(trackEvent).mock.calls.filter(([event]) => event === "pint_drop_price_submitted")).toHaveLength(1);
  await act(async () => root.render(createElement(Probe, { feedback: true })));
  await act(async () => { await vi.advanceTimersByTimeAsync(420); });
  expect(haptic).toHaveBeenCalledTimes(1);
});

it.each([false, true])("disposes the abandoned account's pending price after a real abort (bill: %s)", async (withBill) => {
  const { pending, optimistic } = await startPrice(withBill);
  expect(requests).toHaveLength(1);
  expect(defined(requests[0]).signal.aborted).toBe(false);
  expect(defined(requests[0]).body.has("receipt_photo")).toBe(withBill);
  expect(optimistic.optimistic?.state).toBe("uploading");
  // A bill photo is not a bill read: the price waits unchecked until the
  // background bill check matches it (captain 5 Nov 2026).
  expect(optimistic.priceEvidence).toBe("unchecked");
  expect(storedIds()).toContain(optimistic.id);
  expect(container.textContent).toBe("Cheers. Saving your Pint Drop…");
  expect(revoked()).toEqual([]);

  await act(async () => {
    switchAccount("pending-account-b", "bob");
    switchAccount("pending-account-a", "alice");
    await pending;
  });
  expect(aborted).toBe(1);
  expect(defined(requests[0]).signal.aborted).toBe(true);
  expect(mapIds()).toEqual(["existing-public-price", "optimistic-other-request"]);
  expect(storedIds()).toEqual(["existing-public-price", "optimistic-other-request"]);
  expect(drops.dropMsg).toBeNull();
  expect(container.textContent).toBe("");
  const expectedPreviews = withBill
    ? ["blob:pending-preview-1", "blob:pending-preview-2"]
    : ["blob:pending-preview-1"];
  expect(revoked()).toEqual(expectedPreviews);
  expect(requests).toHaveLength(1);
  await act(async () => root.unmount());
  expect(revoked()).toEqual(expectedPreviews);
  root = createRoot(container);
});

it("opens the normal composer when a normal log action follows a timed deal", async () => {
  await act(async () => { drops.setComposerOpen(true); });
  await act(async () => { drops.setDealComposerOpen(true); });
  expect(drops.dealComposerOpen).toBe(true);
  await act(async () => {
    drops.seedComposerPrice("5.00");
    drops.setComposerOpen(true);
  });
  expect(drops.composerOpen).toBe(true);
  expect(drops.dealComposerOpen).toBe(false);
  expect(drops.priceSeed).toBe("5.00");
  await act(async () => { drops.setDealComposerOpen(true); });
  await act(async () => { drops.setComposerOpen(false); });
  expect(drops.composerOpen).toBe(false);
  expect(drops.dealComposerOpen).toBe(false);
});

const type = (part: Partial<PintDropsState["dropForm"]>) => act(async () => { drops.setDropForm((form) => ({ ...form, ...part })); });
const leaves = () => act(async () => { drops.seedComposerPrice(null); });
const tag = () => act(async () => { drops.toggleVibeTag("cheap"); });
const stars = (rating: PintDropsState["rating"]) => act(async () => { drops.setRating(rating); });
const seenBy = (visibility: PintDropsState["visibility"]) => act(async () => { drops.setVisibility(visibility); });
it.each<[string, () => Promise<unknown>, object, object | null]>([
  ["nothing", async () => {}, { price: "4.50" }, null],
  ["nothing, and the link's price leaves the address", leaves, { price: "4.50" }, null],
  ["the measure", () => type({ measure: "half" }), { price: "4.50", measure: "half" }, { price: "4.50", measure: "half" }],
  ["the price, and then back", async () => { await type({ price: "5" }); await type({ price: "4.50" }); }, { price: "4.50" }, { price: "4.50" }],
  ["the price, and the link's price leaves the address", async () => { await type({ price: "5" }); await leaves(); }, { price: "5" }, { price: "5" }],
  ["a tag", tag, { price: "4.50" }, { price: "4.50" }],
  ["a tag, and then back", async () => { await tag(); await tag(); }, { price: "4.50" }, { price: "4.50" }],
  ["the stars", () => stars(4), { price: "4.50" }, { price: "4.50" }],
  ["the stars, and then back", async () => { await stars(4); await stars(null); }, { price: "4.50" }, { price: "4.50" }],
  ["the visibility", () => seenBy("friends"), { price: "4.50" }, { price: "4.50" }],
  ["the visibility, and then back", async () => { await seenBy("friends"); await seenBy("public"); }, { price: "4.50" }, { price: "4.50" }],
])("saves a price that a link filled in only once the person changed something: %s", async (_, change, shown, stored) => {
  drops.seedComposerPrice("4.50");
  await act(async () => { root.render(createElement(Probe, { composer: true })); });
  await change();
  expect(drops.dropForm).toMatchObject(shown);
  const draft = readPintDropDraft(sessionStorage, "venue-1");
  if (stored) expect(draft?.form).toMatchObject(stored);
  else expect(draft).toBeNull();
});

it("keeps a saved note as it was when a link fills in a price beside it", async () => {
  sessionStorage.setItem("pubmax_pint_drop_draft:venue-1", JSON.stringify({ version: 2, form: { note: "Mine" } }));
  await act(async () => { drops.seedComposerPrice("4.50"); root.render(createElement(Probe, { composer: true })); });
  expect(drops.dropForm).toMatchObject({ price: "4.50", note: "Mine" });
  expect(readPintDropDraft(sessionStorage, "venue-1")?.form).toMatchObject({ price: "", note: "Mine" });
});

it("sends nothing when the account changes while a heavy bill is made smaller", async () => {
  let fitted: (result: unknown) => void = () => {};
  fitMomentPhoto.mockReturnValue(new Promise((resolve) => { fitted = resolve; }));
  const { pending } = await startPrice(false, false, UPLOAD_PHOTO_MAX_BYTES + 1);
  expect(fitMomentPhoto).toHaveBeenCalledOnce();
  await act(async () => {
    switchAccount("pending-account-b", "bob");
    fitted({ outcome: "fitted", file: photo("smaller.jpg") });
    await pending;
  });
  expect(requests).toEqual([]);
  expect(mapIds()).toEqual(["existing-public-price", "optimistic-other-request"]);
  expect(storedIds()).toEqual(["existing-public-price", "optimistic-other-request"]);
});

it("keeps the form and all that it holds when a heavy bill does not open", async () => {
  await act(async () => { drops.setComposerOpen(true); });
  fitMomentPhoto.mockResolvedValue({ outcome: "unreadable" });
  const { pending } = await startPrice(false, false, UPLOAD_PHOTO_MAX_BYTES + 1);
  await act(async () => { await pending; });
  expect(drops.dropMsg).toMatchObject({ ok: false, text: "Could not open that photo. Remove it, then choose another one." });
  expect([drops.composerOpen, drops.submitting, drops.dropForm.price, drops.dropForm.drink]).toEqual([true, false, "5.50", "Pale ale"]);
  expect(drops.receiptPhoto).not.toBeNull();
  expect(requests).toEqual([]);
});

it("removes a pending price with no photo after the account changes", async () => {
  const { pending, optimistic } = await startPrice(false, false);
  expect(optimistic.optimistic?.state).toBe("pending");
  await act(async () => {
    switchAccount("pending-account-b", "bob");
    await pending;
  });
  expect(aborted).toBe(1);
  expect(mapIds()).toEqual(["existing-public-price", "optimistic-other-request"]);
  expect(storedIds()).toEqual(["existing-public-price", "optimistic-other-request"]);
  expect(revoked()).toEqual([]);
  expect(drops.dropMsg).toBeNull();
  expect(requests).toHaveLength(1);
});

it("releases the handed-off preview and clears the unsubmitted photo slot on an account change", async () => {
  // A photo account A picked after submitting is A's draft. Account B must not
  // see it in the composer, or post it under B's name
  // (docs/rules/lib-identity-accounts-and-sessions.md: a different account
  // loses the whole device set).
  const { pending } = await startPrice(false);
  await act(async () => { drops.pickPhoto("venue", photo("next-venue.jpg"), null); });
  await act(async () => {
    switchAccount("pending-account-b", "bob");
    await pending;
  });
  expect(drops.venuePhoto).toBeNull();
  expect(revoked()).toEqual(["blob:pending-preview-1", "blob:pending-preview-2"]);
  await act(async () => root.unmount());
  expect(revoked()).toEqual(["blob:pending-preview-1", "blob:pending-preview-2"]);
  root = createRoot(container);
});

it("does not show account A's saved-price receipt to account B", async () => {
  const { pending } = await startPrice(false);
  await act(async () => {
    defined(requests[0]).resolve(new Response(JSON.stringify({ drop: serverDrop("server-saved-receipt") }), { status: 201 }));
    await pending;
  });
  expect(drops.dropMsg?.ok).toBe(true);
  expect(drops.dropMsg?.saved?.requestId).toBe(defined(requests[0]).body.get("clientRequestId"));
  await act(async () => { switchAccount("pending-account-b", "bob"); });
  expect(drops.dropMsg).toBeNull();
});

it.each([false, true])("preserves a saved price when the account changes during the Round append (bill: %s)", async (withBill) => {
  writeActiveRoundCode("JXKQ7M");
  holdRound = true;
  const { pending, optimistic } = await startPrice(withBill);
  const saved = { ...serverDrop("server-saved-price"), priceEvidence: withBill ? "receipt" : "unchecked" };
  await act(async () => {
    defined(requests[0]).resolve(new Response(JSON.stringify({ drop: saved }), { status: 201 }));
  });
  expect(answerRound).toBeTypeOf("function");
  expect(mapIds()).toEqual(["server-saved-price", "existing-public-price", "optimistic-other-request"]);
  const savedEntry = readOptimisticSpills(localStorage).find(({ drop }) => drop.id === "server-saved-price");
  expect(savedEntry?.clientRequestId).toBe(optimistic.optimistic?.clientRequestId);
  expect(savedEntry?.drop.optimistic).toBeUndefined();
  const released = revoked();
  expect(released).toHaveLength(withBill ? 2 : 1);

  await act(async () => { switchAccount("pending-account-b", "bob"); });
  expect(mapIds()).toEqual(["server-saved-price", "existing-public-price", "optimistic-other-request"]);
  expect(storedIds()).toEqual(["server-saved-price", "existing-public-price", "optimistic-other-request"]);
  expect(drops.dropMsg).toBeNull();
  await act(async () => {
    answerRound!(new Response("{}", { status: 200 }));
    await pending;
  });
  expect(drops.dropsByVenueId.get("venue-1")?.[0]).toEqual(saved);
  expect(readOptimisticSpills(localStorage)[0]).toEqual(savedEntry);
  expect(revoked()).toEqual(released);
  expect(drops.dropMsg).toBeNull();
  expect(requests).toHaveLength(1);
});

it("keeps a same-account transport failure retryable without retrying automatically", async () => {
  const { pending, optimistic } = await startPrice(true);
  await act(async () => {
    defined(requests[0]).reject(new TypeError("Network failed"));
    await pending;
  });
  expect(drops.dropsByVenueId.get("venue-1")?.[0]).toMatchObject({
    id: optimistic.id, optimistic: { state: "failed", canRetry: true },
  });
  expect(defined(readOptimisticSpills(localStorage)[0]).drop).toMatchObject({
    id: optimistic.id, optimistic: { state: "failed", canRetry: true },
  });
  expect(drops.dropMsg?.text).toBe(PINT_DROP_UNCONFIRMED);
  expect(revoked()).toEqual([]);
  expect(requests).toHaveLength(1);
});

it.each(["owner-change", "tab-departure", "sign-out"])(
  "discards a mounted typed baseline and late dictation on %s",
  async (transition) => {
    const recognitions: SpeechRecognitionLike[] = [];
    const stop = vi.fn();
    vi.stubGlobal("SpeechRecognition", class implements SpeechRecognitionLike {
      lang = "";
      interimResults = false;
      continuous = false;
      onresult: SpeechRecognitionLike["onresult"] = null;
      onerror: SpeechRecognitionLike["onerror"] = null;
      onend: SpeechRecognitionLike["onend"] = null;
      start() {}
      stop = stop;
      constructor() { recognitions.push(this); }
    });
    localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, auth.id);
    await act(async () => { root.render(createElement(Probe, { composer: true })); });
    await act(async () => {
      drops.setDropForm((form) => ({ ...form, note: "A's private typed note" }));
    });
    await act(async () => {
      defined(container.querySelector<HTMLButtonElement>(".spillExtrasToggle") ?? undefined).click();
    });
    await act(async () => {
      defined(container.querySelector<HTMLButtonElement>('[aria-label="Add note by voice"]') ?? undefined).click();
    });
    const deliver = defined(defined(recognitions[0]).onresult ?? undefined);
    const speech = { resultIndex: 0, results: [{ 0: { transcript: "A's dictated words" }, isFinal: true }] };
    await act(async () => { deliver(speech); });
    expect(drops.dropForm.note).toBe("A's private typed note A's dictated words");
    expect(readPintDropDraft(sessionStorage, "venue-1")?.form.note).toBe("A's private typed note");

    await act(async () => {
      if (transition === "owner-change") {
        switchAccount("pending-account-b", "bob");
        bindDeviceAccountOwner(auth.id, localStorage, sessionStorage);
      } else if (transition === "tab-departure") {
        clearDeviceAccountSessionArtifacts(sessionStorage);
      } else {
        releaseDeviceAccountOwner(localStorage, sessionStorage);
      }
      deliver(speech);
    });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(drops.dropForm.note).toBe("");
    expect(readPintDropDraft(sessionStorage, "venue-1")).toBeNull();
    await act(async () => {
      drops.setDropForm((form) => ({ ...form, note: "B's new note" }));
    });
    expect(readPintDropDraft(sessionStorage, "venue-1")?.form.note).toBe("B's new note");
    await act(async () => { root.render(createElement(Probe)); });
    await act(async () => { root.render(createElement(Probe, { composer: true })); });
    expect(drops.dropForm.note).toBe("B's new note");
  },
);

it.each(["schema lag", "pub price failure", "network failure"])("keeps rated submissions open and retries the same request after %s", async (failure) => {
  await act(async () => {
    root.render(createElement(Probe, { composer: "when-open" }));
    drops.setComposerOpen(true);
  });
  await act(async () => { drops.setRating(4); });
  const { pending } = await startPrice(false, false);
  expect(drops.composerOpen).toBe(true);
  expect(drops.submitting).toBe(true);
  expect(container.querySelector('[role="slider"]')?.getAttribute("aria-valuetext")).toBe("4 out of 5 stars");
  const first = defined(requests[0]);
  await act(async () => {
    if (failure === "schema lag") {
      first.resolve(new Response(JSON.stringify({ drop: serverDrop("rated-drop"), ratingSaved: false }), { status: 201 }));
    } else if (failure === "pub price failure") {
      first.resolve(new Response(JSON.stringify({ drop: { ...serverDrop("rated-drop"), rating: 4 }, ratingSaved: true, communityPriceSaved: false }), { status: 201 }));
    } else {
      first.reject(new Error("offline"));
    }
    await pending;
  });
  expect(drops.composerOpen).toBe(true);
  expect(drops.submitting).toBe(false);
  expect(drops.rating).toBe(4);
  expect(drops.dropForm).toMatchObject({ price: "5.50", drink: "Pale ale" });
  expect(drops.dropMsg?.ok).toBe(false);
  const retry = defined(Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Retry"));
  await act(async () => { retry.click(); });
  const second = defined(requests[1]);
  expect(second.body.get("clientRequestId")).toBe(first.body.get("clientRequestId"));
  expect(second.body.get("rating")).toBe("4");
  expect(second.body.get("priceGbp")).toBe("5.50");
  await act(async () => {
    second.resolve(new Response(JSON.stringify({ drop: { ...serverDrop("rated-drop"), rating: 4 }, ratingSaved: true }), { status: 201 }));
  });
  expect(drops.composerOpen).toBe(false);
  expect(drops.rating).toBeNull();
  expect(drops.dropMsg?.ok).toBe(true);
  expect(mapIds()?.filter((id) => id === "rated-drop")).toHaveLength(1);
  expect(vi.mocked(trackEvent).mock.calls.filter(([event]) => event === "pint_drop_price_submitted")).toHaveLength(1);
});

it("sends an unchanged draft again under its first key, and an edited one under a new key", async () => {
  await act(async () => { root.render(createElement(Probe, { composer: "when-open" })); });
  const { pending } = await startPrice(false, false);
  await act(async () => { defined(requests[0]).reject(new TypeError("Reply lost")); await pending; });
  await act(async () => { drops.setComposerOpen(true); });
  expect(drops.dropForm.price).toBe("5.50");
  await act(async () => { void drops.submitDrop({ preventDefault() {} } as never, "venue-1"); });
  await act(async () => { defined(requests[1]).reject(new TypeError("Reply lost")); });
  await act(async () => { drops.setComposerOpen(true); });
  await act(async () => { drops.setDropForm((form) => ({ ...form, price: "6.00" })); });
  await act(async () => { void drops.submitDrop({ preventDefault() {} } as never, "venue-1"); });
  const [first, again, edited] = requests.map(({ body }) => body.get("clientRequestId"));
  expect(again).toBe(first);
  expect(edited).not.toBe(first);
});

it("does not clear another pub's composer when a rated request finishes", async () => {
  await act(async () => { root.render(createElement(Probe, { composer: true })); });
  await act(async () => { drops.setRating(4); });
  const { pending } = await startPrice(false, false);
  await act(async () => { root.render(createElement(Probe, { composer: true, venueId: "venue-2" })); });
  await act(async () => {
    drops.setRating(2);
    drops.setDropForm((form) => ({ ...form, drink: "Porter", price: "6.00" }));
  });
  await act(async () => {
    defined(requests[0]).resolve(new Response(JSON.stringify({ drop: { ...serverDrop("rated-drop"), rating: 4 }, ratingSaved: true }), { status: 201 }));
    await pending;
  });
  expect(drops.rating).toBe(2);
  expect(drops.dropForm).toMatchObject({ drink: "Porter", price: "6.00" });
});

it("clears both the saved rating and an uncommitted keyboard preview", async () => {
  await act(async () => { root.render(createElement(Probe, { composer: true })); });
  await act(async () => { drops.setRating(4); });
  await act(async () => {
    defined(container.querySelector('[role="slider"]') ?? undefined)
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  });
  expect(container.querySelector('[role="slider"]')?.getAttribute("aria-valuetext")).toContain("5 out of 5 stars");
  await act(async () => {
    defined(Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Clear")).click();
  });
  expect(drops.rating).toBeNull();
  expect(container.querySelector('[role="slider"]')?.getAttribute("aria-valuetext")).toContain("Not rated yet");
  await act(async () => {
    defined(container.querySelector('[role="slider"]') ?? undefined)
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(drops.rating).toBeNull();
});

it("today: the composer never reads submitting while the price POST is in flight (W1)", async () => {
  const { pending } = await startPrice(false);
  expect(requests).toHaveLength(1);
  expect(drops.submitting).toBe(false);
  expect(drops.composerOpen).toBe(false);
  await act(async () => {
    defined(requests[0]).resolve(new Response(JSON.stringify({ drop: serverDrop("server-saved-w1") }), { status: 201 }));
    await pending;
  });
  expect(drops.submitting).toBe(false);
});

it("marks the same request failed and retryable with the server's message on a refused POST", async () => {
  const { pending, optimistic } = await startPrice(false);
  await act(async () => {
    defined(requests[0]).resolve(new Response(JSON.stringify({ error: "That price looks off." }), { status: 422 }));
    await pending;
  });
  expect(drops.dropsByVenueId.get("venue-1")?.[0]).toMatchObject({
    id: optimistic.id,
    optimistic: {
      state: "failed", message: "That price looks off.", canRetry: true,
      clientRequestId: optimistic.optimistic?.clientRequestId,
    },
  });
  expect(defined(readOptimisticSpills(localStorage)[0]).drop).toMatchObject({
    id: optimistic.id, optimistic: { state: "failed", canRetry: true },
  });
  expect(drops.dropMsg).toMatchObject({ ok: false, text: "That price looks off." });
  expect(requests).toHaveLength(1);
});

it("stores the measure and the bill in the retry payload of a pending price (R2, fixed by G1)", async () => {
  await act(async () => {
    drops.setDropForm((form) => ({ ...form, measure: "half", measureLabel: "" }));
  });
  const { optimistic } = await startPrice(true);
  const body = defined(requests[0]).body;
  expect(body.get("measure")).toBe("half");
  expect(body.has("receipt_photo")).toBe(true);
  const entry = readOptimisticSpills(localStorage).find(({ drop }) => drop.id === optimistic.id);
  expect(entry?.retry).toMatchObject({ measure: "half", measureLabel: "", priceGbp: "5.50" });
  expect(entry?.retry?.receiptPhotoUrl).toMatch(/^blob:pending-preview-/);
});


it("restores the entry in the selected pub after sign-in", async () => {
  window.history.replaceState(null, "", "/map?log=1&sel=venue-1&pintDropReturn=original-return");
  writePintDropSignInHandoff(localStorage, "venue-1", {
    form: { price: "5.20", drink: "Guinness", measure: "pint", measureLabel: "", note: "", era: "", withWho: "" },
    rating: 4, visibility: "public", vibeTags: [], updatedAt: new Date().toISOString(),
  }, "original-return");
  bindDeviceAccountOwner(auth.id, localStorage, sessionStorage);
  await act(async () => root.render(createElement(Probe, { composer: true })));
  expect(drops.dropForm).toMatchObject({ price: "5.20", drink: "Guinness" });
  expect(drops.rating).toBe(4);
  expect(vi.mocked(trackEvent).mock.calls.filter(([event]) => event === "pint_drop_price_restored")).toEqual([["pint_drop_price_restored"]]);
});

it("prefills the latest own drink when the public feed contains an older Lager", async () => {
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, auth.id);
  const originalFetch = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation((url, init) => {
    if (String(url).includes("/api/pint-drops?ownLatestDrink=1")) {
      return Promise.resolve(new Response(JSON.stringify({ latestDrink: "Guinness" }), { status: 200 }));
    }
    if (String(url).startsWith("/api/pint-drops")) {
      return Promise.resolve(new Response(JSON.stringify({ drops: [{ ...publicDrop, drink: "Lager" }] }), { status: 200 }));
    }
    return originalFetch(url, init);
  });
  await act(async () => root.render(createElement(Probe, { composer: true })));
  expect(drops.dropForm.drink).toBe("Guinness");
  expect(drops.dropForm.price).toBe("");
});

it.each([null, "Lager"])("retains the cached drink: %s", async (latestDrink) => {
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, auth.id);
  writeLastLoggedDrink(localStorage, auth.id, "Guinness");
  const originalFetch = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation((url, init) => {
    if (String(url).includes("/api/pint-drops?ownLatestDrink=1")) {
      return Promise.resolve(new Response(JSON.stringify({ latestDrink }), { status: 200 }));
    }
    return originalFetch(url, init);
  });
  await act(async () => root.render(createElement(Probe, { composer: true })));
  expect(drops.dropForm.drink).toBe("Guinness");
  expect(readLastLoggedDrink(localStorage, auth.id)).toBe("Guinness");
});

it("retains a drink logged while the latest-drink read is pending", async () => {
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, auth.id);
  const originalFetch = vi.mocked(fetch).getMockImplementation()!;
  let answerHistory!: (response: Response) => void;
  vi.mocked(fetch).mockImplementation((url, init) => {
    if (String(url).includes("/api/pint-drops?ownLatestDrink=1")) {
      return new Promise<Response>((resolve) => { answerHistory = resolve; });
    }
    return originalFetch(url, init);
  });
  await act(async () => root.render(createElement(Probe, { composer: true })));
  writeLastLoggedDrink(localStorage, auth.id, "Guinness");
  await act(async () => answerHistory(new Response(JSON.stringify({
    latestDrink: "Lager",
  }), { status: 200 })));
  expect(readLastLoggedDrink(localStorage, auth.id)).toBe("Guinness");
  expect(drops.dropForm.drink).toBe("");
  await act(async () => root.render(createElement(Probe, { composer: true, venueId: "venue-2" })));
  expect(drops.dropForm.drink).toBe("Guinness");
});


it.each([false, true])("does not pass an abandoned anonymous entry to another account, after departure: %s", async (departed) => {
  writePintDropSignInHandoff(localStorage, "venue-1", {
    form: { price: "5.20", drink: "Guinness", measure: "pint", measureLabel: "", note: "Private note", era: "", withWho: "Sam" },
    visibility: "friends", vibeTags: [], updatedAt: new Date().toISOString(),
  }, "abandoned-return");
  if (departed) bindDeviceAccountOwner(auth.id, localStorage, sessionStorage);
  await act(async () => {
    if (departed) releaseDeviceAccountOwner(localStorage, sessionStorage);
    switchAccount("account-b", "bob");
    bindDeviceAccountOwner(auth.id, localStorage, sessionStorage);
    root.render(createElement(Probe, { composer: true }));
  });
  expect(drops.dropForm.note).toBe("");
  expect(drops.dropForm.withWho).toBe("");
  expect(trackEvent).not.toHaveBeenCalledWith("pint_drop_price_restored");
  expect(takePintDropSignInHandoff(localStorage, "venue-1", departed ? "abandoned-return" : null)).toBeNull();
});

it.each(["", "Lager"])("preserves price edits while the latest drink fills an unchanged field: %s", async (editedDrink) => {
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, auth.id);
  const originalFetch = vi.mocked(fetch).getMockImplementation()!;
  let answerHistory: (response: Response) => void;
  vi.mocked(fetch).mockImplementation((url, init) => {
    if (String(url).includes("/api/pint-drops?ownLatestDrink=1")) {
      return new Promise<Response>((resolve) => { answerHistory = resolve; });
    }
    return originalFetch(url, init);
  });
  await act(async () => root.render(createElement(Probe, { composer: true })));
  await act(async () => drops.setDropForm((form) => ({ ...form, price: "5.20", note: "My note", drink: editedDrink })));
  await act(async () => answerHistory!(new Response(JSON.stringify({ latestDrink: "Pale ale" }), { status: 200 })));
  expect(drops.dropForm).toMatchObject({ price: "5.20", note: "My note", drink: editedDrink || "Pale ale" });
});

it("never leaves one account's saved price to the next, and sign-out takes every one", () => {
  const row = (id: string, owner: string | null) => ({ id, owner, venueId: "venue-1", category: "beer", priceGbp: "4.80", typedAt: Date.now() });
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "user-a");
  localStorage.setItem("pubmax:held-price:v1", JSON.stringify([row("a", "user-a"), row("b", "user-b"), row("guest", null)]));
  bindDeviceAccountOwner("user-b", localStorage);
  expect(JSON.parse(localStorage.getItem("pubmax:held-price:v1")!).map((held: { id: string }) => held.id)).toEqual(["b", "guest"]);
  releaseDeviceAccountOwner(localStorage);
  expect(localStorage.getItem("pubmax:held-price:v1")).toBeNull();
});

it.each(["Stout", ""])("restores a saved half of %j whole over the cached drink, once, and keeps later edits", async (drink) => {
  bindDeviceAccountOwner(auth.id, localStorage);
  writeLastLoggedDrink(localStorage, auth.id, "Lager");
  await act(async () => drops.seedComposerPrice("3.50"));
  holdPrice({ venueId: "venue-1", drinkCategory: "beer", priceGbp: 3.5 }, { owner: auth.id, serving: { drink, measure: "half", measureLabel: "" } });
  await act(async () => root.render(createElement(Probe, { composer: true })));
  expect(drops.dropForm).toMatchObject({ price: "3.50", drink, measure: "half" });

  await act(async () => drops.setDropForm((form) => ({ ...form, price: "4.10", drink: "Porter" })));
  await act(async () => root.render(createElement(Probe, {})));
  await act(async () => root.render(createElement(Probe, { composer: true })));
  expect(drops.dropForm).toMatchObject({ price: "4.10", drink: "Porter", measure: "half" });
});
