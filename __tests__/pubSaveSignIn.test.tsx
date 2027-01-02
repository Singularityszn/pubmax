// @vitest-environment jsdom
import { confirmPubVisit } from "@/lib/pubVisitReturn";
import { beginAuthAttempt, scrubAuthCallback, releaseAuthAttempt } from "@/lib/authRedirect";
import { GET } from "@/app/auth/callback/route";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const viewer = vi.hoisted(() => ({ signedIn: true, push: vi.fn() }));
vi.mock("@/lib/planSignIn", async (original) => ({ ...await original<typeof import("@/lib/planSignIn")>(), openPlanSignIn: viewer.push }));

import SaveToListControl from "@/components/savedpubs/SaveToListControl";
import SaveForNightButton from "@/components/wanted/SaveForNightButton";
vi.mock("@/components/auth/SignInButton", () => ({
  default: ({ next }: { next?: string }) => createElement("a", { href: next }, "Sign in"),
}));
import PubPageSaveReturn from "@/components/savedpubs/PubSaveReturn";
import { addLinkAwareDestination } from "@/lib/addLink";
import { accountClaimReturnToFromUrl } from "@/lib/accountClaimReturnTo";
import { bindDeviceAccountOwner, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { saveTransition } from "@/lib/pubSaveReturn";
import { WANT_TO_VISIT_LIST } from "@/lib/savedListPolicy";
import { getSaved, toggleSaveDurable } from "@/lib/savedPubs";

const authedFetch = vi.hoisted(() => vi.fn());
const authedActionJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/authedFetch", () => ({ authedFetch, authedActionJson }));
// A settled account supplies its canonical handle.
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({ configured: true, user: viewer.signedIn ? { id: "new-account" } : null,
    providerAuthState: viewer.signedIn ? "authenticated" : "signed-out",
    identityResolved: true, handle: localStorage.getItem("pubmax_handle") }),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  viewer.signedIn = true;
  viewer.push.mockClear();
  window.localStorage.clear();
  authedFetch.mockReset();
  authedActionJson.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  history.replaceState(null, "", "/");
  container.remove();
  vi.useRealTimers();
});

async function open(): Promise<void> {
  await act(async () => {
    root.render(createElement(SaveToListControl, { venueId: "venue-1", venueName: "The Lamb" }));
  });
  await act(async () => {
    container.querySelector<HTMLButtonElement>("button.saveToListToggle")!.click();
  });
}

function chip(name: string): HTMLButtonElement {
  const match = [...container.querySelectorAll<HTMLButtonElement>("button.saveToListChip")].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!match) throw new Error(`no chip "${name}"`);
  return match;
}

it("accepts a receipt only for the pending tap and leaves refusals unchanged", () => {
  const choice = { venueId: "venue-1", venueName: "The Lamb", owner: "user", token: "first", listType: "Historic", at: 1 };
  const idle = { phase: "idle" } as const;
  const pending = saveTransition(idle, { start: choice });
  const confirmed = { token: choice.token, result: ["Historic"] };
  const failed = saveTransition(pending, { token: choice.token, result: null });
  const saved = saveTransition(pending, confirmed);
  expect(failed.phase).toBe("failed");
  expect(saved).toEqual({ phase: "saved", choice, lists: ["Historic"] });
  expect(saveTransition(failed, { start: choice })).toEqual(pending);
  expect(saveTransition(pending, { ...confirmed, token: "other" })).toBe(pending);
  const missing = saveTransition(idle, { missing: { owner: "user", venueId: choice.venueId } });
  expect(missing.phase).toBe("missing");
  for (const state of [idle, failed, saved, missing]) {
    expect(saveTransition(state, confirmed)).toBe(state);
    expect(saveTransition(state, "dismiss")).toEqual(idle);
  }
});

describe("a pub save through sign-up", () => {
  it("resumes Save for a night only on the owner's private list", async () => {
    viewer.signedIn = false;
    history.replaceState(null, "", "/map?sel=venue-1");
    await act(async () => root.render(createElement(SaveForNightButton, { venueId: "venue-1", venueName: "The Lamb" })));
    await act(async () => { container.querySelector("button")!.click(); });
    const from = container.querySelector("a")?.getAttribute("href") ?? "";
    expect(from).toContain("/map?sel=venue-1&savePub=");
    authedActionJson.mockResolvedValue({ response: new Response(), body: { wanted: { venueId: "venue-1", status: "open" } } });
    await arrive(from);
    expect(authedActionJson).toHaveBeenCalledOnce();
    expect(authedActionJson.mock.calls[0]![0]).toBe("/api/wanted");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/u/mia#wanted");
    expect(getSaved()).toEqual([]);
  });

  async function guestTap(list = "Date Night") {
    viewer.signedIn = false;
    history.replaceState(null, "", "/map/manchester?sel=venue-1&drink=wine");
    await open();
    await act(async () => { chip(list).click(); });
    const from = new URL(viewer.push.mock.calls[0]![0], location.origin).searchParams.get("from")!;
    expect(from).not.toContain("Date");
    const claim = addLinkAwareDestination("signup", from, "/u/you");
    const destination = accountClaimReturnToFromUrl(new URL(claim, location.origin).href);
    expect(destination).toBe(from);
    expect(destination).toContain("/map/manchester?sel=venue-1&drink=wine&");
    return from;
  }

  async function arrive(path: string, completed = true) {
    viewer.signedIn = true;
    bindDeviceAccountOwner("new-account", localStorage);
    if (completed) confirmPubVisit(localStorage, path, "new-account");
    localStorage.setItem("pubmax_handle", "mia");
    history.replaceState(null, "", path);
    await act(async () => { root.render(createElement(PubPageSaveReturn, { venueId: "venue-1" })); });
  }

  it("does not publish a failed guest tap when another account signs in", async () => {
    const path = await guestTap();
    const options = {
      persistentStorage: localStorage, tabStorage: sessionStorage, cryptoProvider: crypto,
      lockManager: { request: async (_name: string, run: () => void) => run() } as unknown as LockManager,
    };
    const attempt = beginAuthAttempt(location.href, path, options);
    if (!attempt.ok) throw new Error(attempt.message);
    const callback = new URL(attempt.callbackUrl);
    callback.searchParams.set("error", "access_denied");
    const response = await GET(new Request(callback));
    const url = response.headers.get("location")!;
    const result = await scrubAuthCallback(url, clean => history.replaceState(null, "", clean), options);
    expect(result?.attempt.providerError).toBe(true);
    releaseAuthAttempt(attempt.id, localStorage, sessionStorage);
    result?.releaseCoordination();
    expect(location.pathname + location.search).toBe(path);
    await act(async () => { root.render(createElement(PubPageSaveReturn, { venueId: "venue-1" })); });
    expect(authedActionJson).not.toHaveBeenCalled();
    authedActionJson.mockResolvedValue({ response: new Response(), body: { saved: [{ venueId: "venue-1", listType: "Date Night" }] } });
    await arrive(path, false);
    expect(authedActionJson).not.toHaveBeenCalled();
  });

  it("offers to share a bookmark finished after sign-in, like one made while signed in", async () => {
    const path = await guestTap(WANT_TO_VISIT_LIST);
    authedActionJson.mockResolvedValue({ response: new Response(), body: { saved: [{ venueId: "venue-1", listType: WANT_TO_VISIT_LIST }] } });
    await arrive(path);
    expect(container.textContent).toBe("Saved for laterShare with friends");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/messages?send=venue-1");
  });

  it("restores the exact list after claim and cannot replay the same link after a reload", async () => {
    const path = await guestTap();
    const row = { venueId: "venue-1", listType: "Date Night" };
    authedActionJson.mockResolvedValue({ response: new Response(), body: { saved: [row] } });
    await arrive(path);
    expect(JSON.parse(authedActionJson.mock.calls[0]![1].body)).toEqual({ ...row, action: "ensureSaved", handle: "mia" });
    expect(container.textContent).toContain("Saved to Date Night");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/u/mia#saved-pubs");
    expect(location.search).toBe("?sel=venue-1&drink=wine");
    await act(async () => root.render(null));
    await arrive(path);
    expect(authedActionJson).toHaveBeenCalledTimes(1);
  });

  it("binds a fresh tap when an expired session signs back into the same account", async () => {
    bindDeviceAccountOwner("new-account", localStorage);
    const path = await guestTap();
    const row = { venueId: "venue-1", listType: "Date Night" };
    authedActionJson.mockResolvedValue({ response: new Response(), body: { saved: [row] } });
    await arrive(path);
    expect(container.textContent).toContain("Saved to Date Night");
  });

  it("stops a signed-in press if the owner changes before the alias read returns", async () => {
    bindDeviceAccountOwner("new-account", localStorage);
    const save = toggleSaveDurable("mia", "venue-1", "Historic");
    bindDeviceAccountOwner("someone-else", localStorage);
    await save;
    expect(authedFetch).not.toHaveBeenCalled();
    expect(getSaved()).toEqual([]);
  });

  it("holds the picker and private save until the account answers", async () => {
    const path = await guestTap();
    viewer.signedIn = true;
    bindDeviceAccountOwner("new-account", localStorage);
    confirmPubVisit(localStorage, path, "new-account");
    localStorage.setItem("pubmax_handle", "mia");
    history.replaceState(null, "", path);
    const venue = { venueId: "venue-1", venueName: "The Lamb" };
    const row = { venueId: venue.venueId, listType: "Date Night" };
    let finish!: () => void;
    authedFetch.mockImplementation(async () => Response.json({ lists: [], saved: [] }));
    authedActionJson.mockImplementation(() => new Promise(resolve => {
      finish = () => resolve({ response: new Response(), body: { saved: [row] } });
    }));
    await act(async () => root.render(createElement(PubPageSaveReturn, { venueId: venue.venueId },
      createElement(SaveToListControl, { ...venue, open: true }), createElement(SaveForNightButton, venue))));
    expect(chip("Date Night").disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>(".wantedSaveBtn")?.disabled).toBe(true);
    await act(async () => { finish(); });
    expect(chip("Date Night").getAttribute("aria-pressed")).toBe("true");
    expect(chip("Date Night").disabled).toBe(false);
  });

  it("returns an already signed-in drinker to their pub after a missed handle claim", async () => {
    bindDeviceAccountOwner("new-account", localStorage);
    history.replaceState(null, "", "/pubs/venue-1");
    await open();
    await act(async () => { chip("Date Night").click(); });
    expect(getSaved()).toEqual([]);
    const claim = new URL(viewer.push.mock.calls[0]![0], location.origin);
    expect(claim.pathname).toBe("/u/you");
    const path = accountClaimReturnToFromUrl(claim.href)!;
    expect(path).toMatch(/^\/pubs\/venue-1\?savePub=/);
    const row = { venueId: "venue-1", listType: "Date Night" };
    authedActionJson.mockResolvedValue({ response: new Response(), body: { saved: [row] } });
    await arrive(path);
    expect(container.textContent).toContain("Saved to Date Night");
  });

  it("does not write a late confirmation to another account's device cache", async () => {
    const path = await guestTap();
    authedActionJson.mockImplementation(async () => {
      bindDeviceAccountOwner("someone-else", localStorage);
      return { response: new Response(), body: { saved: [{ venueId: "venue-1", listType: "Date Night" }] } };
    });
    await arrive(path);
    expect(authedActionJson).toHaveBeenCalledOnce();
    expect(getSaved()).toEqual([]);
    expect(container.textContent).not.toContain("Saved to");
    expect(container.textContent).not.toContain("Saving…");
  });

  it("dismisses a failed attempt without arming the old link for a retry", async () => {
    const path = await guestTap();
    authedActionJson.mockResolvedValue({ response: new Response(null, { status: 429 }) });
    await arrive(path);
    const dismiss = [...container.querySelectorAll("button")].find(button => button.textContent === "Dismiss")!;
    await act(async () => { dismiss.click(); });
    expect(location.search).not.toContain("savePub=");
    await act(async () => root.render(null));
    await arrive(path);
    expect(authedActionJson).toHaveBeenCalledOnce();
    expect(getSaved()).toEqual([]);
  });

  it.each(["foreign link", "sign-out", "switch", "expired"])("never writes through a %s", async (reason) => {
    const path = await guestTap();
    if (reason === "foreign link") localStorage.clear();
    if (reason === "sign-out") releaseDeviceAccountOwner(localStorage);
    if (reason === "switch") bindDeviceAccountOwner("first-account", localStorage);
    if (reason === "expired") vi.setSystemTime(Date.now() + 31 * 60_000);
    await arrive(path);
    expect(authedActionJson).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Choose a list to save this pub.");
    expect(getSaved()).toEqual([]);
  });
});
