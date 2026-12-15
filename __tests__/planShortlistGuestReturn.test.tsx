// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ userId: "account-a" as string | null, handle: "alder" as string | null, resolved: true, unavailable: false, sessionResolved: true }));
const fetches = vi.hoisted(() => ({ authedActionFetch: vi.fn() }));
const doors = vi.hoisted(() => ({ signIn: vi.fn(() => "#sign-in"), claim: vi.fn(() => "#claim") }));

vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: auth.userId ? { id: auth.userId } : null,
    handle: auth.handle,
    identityResolved: auth.resolved,
    identityUnavailable: auth.unavailable,
  }),
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({ signedIn: Boolean(auth.userId), signedOut: auth.sessionResolved && !auth.userId }),
}));
vi.mock("@/lib/planAccountGate", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/planAccountGate")>(),
  planSignInHref: doors.signIn,
  planHandleClaimHref: doors.claim,
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/planSessionCapability", () => ({
  restorePlanCapability: async () => null,
}));
vi.mock("@/components/plan/InviteMapLink", () => ({ default: () => null }));
vi.mock("@/components/plan/PlanSavedStopEditor", () => ({ default: () => null }));
vi.mock("@/lib/momentPhotoFit", () => ({ fitMomentPhoto: async (file: File) => ({ outcome: "ok", file }) }));
vi.mock("next/image", () => ({ default: (props: Record<string, unknown>) => createElement("img", props) }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: (...args: unknown[]) => fetches.authedActionFetch(...args),
  AuthActionSessionError: class AuthActionSessionError extends Error {},
}));

import PlanShortlistGuest from "@/components/plan/PlanShortlistGuest";
import type { ShortlistView } from "@/lib/planShortlist";
import { markPlanShortlistVoteDoorTaken, pendingPlanShortlistVote } from "@/lib/planShortlistVoteReturn";
import { PLAN_SHORTLIST_VOTE_DOOR_PREFIX } from "@/lib/planStorageKeys";
import { releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const token = "0123456789abcdef0123456789abcdef";
const option = {
  venueId: "pub-a", venueName: "Pub A", lat: 51.5, lng: -0.1, listedPint: null, reasons: ["Quiet"],
};
const view: ShortlistView = {
  options: [option], counts: { "pub-a": 0 }, myVote: null, confirmed: null, expiresAt: "2099-01-08T00:00:00Z",
};

type Pending = { method: string; input: unknown; init?: RequestInit; settled: boolean; resolve: (response: Response) => void };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function installFetch() {
  const pending: Pending[] = [];
  fetches.authedActionFetch.mockImplementation((input: unknown, init?: RequestInit) => new Promise<Response>((resolve) => {
    const call: Pending = {
      method: init?.method ?? "GET",
      input,
      init,
      settled: false,
      resolve: (response) => {
        call.settled = true;
        resolve(response);
      },
    };
    pending.push(call);
  }));
  return pending;
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  auth.userId = "account-a";
  auth.handle = "alder";
  auth.resolved = true;
  auth.unavailable = false;
  auth.sessionResolved = true;
  doors.signIn.mockClear();
  doors.claim.mockClear();
  fetches.authedActionFetch.mockReset();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps a guest's chosen serving on the voting cards without substituting another beer", async () => {
  installFetch();
  const publisher = { label: "Menu", url: "https://example.org/menu" };
  const drink = { category: "beer", drinkLabel: "Guinness", serving: "pint", key: '["beer","guinness","pint"]' };
  const options = ["Guinness", "Amstel", "Lager"].map((pintName, i) => ({
    ...option, venueId: "pub-" + i, venueName: "Pub",
    listedPint: { pintName, priceGbp: 6.35, publisher, observedOn: null },
  }));
  const venues = options.map(({ venueId: id }, i) => ({
    id, address: (i + 1) + " Glasshouse St", items: [{ requested: drink, status: i === 2 ? "missing" : "matched", evidence: {
      ...drink, pricePence: i === 0 ? 635 : 645, sourceUrl: publisher.url,
      date: new Date().toISOString(), eligible: true,
    } }],
  }));
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => json(init?.method === "POST" ? { venues } : { drinks: [drink] })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(PlanShortlistGuest, {
    initial: { ...view, options, counts: { "pub-0": 0, "pub-1": 0, "pub-2": 0 } }, title: "Group night", token, planId: "plan-1",
  })));
  const details = container.querySelector("details")!;
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
  const picker = container.querySelector("select")!;
  await act(async () => {
    picker.value = drink.key;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    details.open = false;
    details.dispatchEvent(new Event("toggle"));
  });
  const cards = container.querySelectorAll("article");
  expect(cards[1]!.textContent).toContain("2 Glasshouse St");
  expect(cards[1]!.textContent).toContain("£6.45");
  expect(cards[1]!.textContent).not.toContain("Amstel");
  expect(cards[2]!.textContent).toContain("Unknown");
  expect(cards[2]!.textContent).not.toContain("£6.35");
  expect(container.textContent).not.toContain("Lowest");
  expect(container.textContent).not.toContain("less");
  expect(fetches.authedActionFetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
});

function guest() {
  return createElement(PlanShortlistGuest, { initial: view, title: "Group night", token, planId: "plan-1" });
}

async function render() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(guest()));
}

it("restores a signed-out guest's choice and asks for confirmation against fresh options", async () => {
  auth.userId = null;
  auth.handle = null;
  window.history.replaceState(null, "", `/invite/${token}`);
  const pending = installFetch();
  await render();

  await act(async () => [...container!.querySelectorAll("button")].find((button) => button.textContent === "Vote for Pub A")!.click());
  expect(doors.signIn).toHaveBeenCalledWith(`/invite/${token}?vote=pub-a`);
  expect(pending.filter((call) => call.method === "POST")).toHaveLength(0);
  expect(localStorage.getItem(`${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${token}`)).toContain('"venueId":"pub-a"');

  auth.userId = "account-a";
  auth.handle = "alder";
  window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
  await act(async () => root!.render(guest()));
  const read = pending.find((call) => call.method === "GET" && !call.settled);
  expect(read).toBeDefined();
  await act(async () => read!.resolve(json({ shortlist: view })));
  expect(container!.textContent).toContain("Your choice, Pub A, is still on the shortlist");
  expect(container!.textContent).toContain("Confirm vote for Pub A");
  expect(pending.filter((call) => call.method === "POST")).toHaveLength(0);

  const confirm = [...container!.querySelectorAll("button")].find((button) => button.textContent === "Confirm vote for Pub A");
  expect(confirm).toBeTruthy();
  await act(async () => confirm!.click());
  const post = pending.find((call) => call.method === "POST" && !call.settled);
  expect(post?.input).toBe(`/api/invite/${token}/vote`);
  expect(post?.init?.body).toBe(JSON.stringify({ venueId: "pub-a" }));
  await act(async () => post!.resolve(json({ shortlist: { ...view, myVote: "pub-a", counts: { "pub-a": 1 } }, changed: true })));
  expect(window.location.search).toBe("");
  expect(localStorage.getItem(`${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${token}`)).toBeNull();
  expect(container!.textContent).toContain("Vote saved");

  window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
  await act(async () => window.dispatchEvent(new Event("focus")));
  const replayRead = pending.filter((call) => call.method === "GET" && !call.settled).at(-1);
  expect(replayRead).toBeDefined();
  await act(async () => replayRead!.resolve(json({ shortlist: { ...view, myVote: "pub-a", counts: { "pub-a": 1 } } })));
  expect(window.location.search).toBe("");
  expect(container!.textContent).not.toContain("Confirm vote");
  expect(pending.filter((call) => call.method === "POST")).toHaveLength(1);
});

it("rechecks a saved vote after a failed refresh without submitting it", async () => {
  markPlanShortlistVoteDoorTaken(localStorage, token, "plan-1", "pub-a", "account-a", Date.now());
  window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
  const pending = installFetch();
  await render();
  await act(async () => pending[0]!.resolve(json({}, 503)));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(pending.map((call) => call.method)).toEqual(["GET", "GET"]);
  await act(async () => pending[1]!.resolve(json({ shortlist: view })));
  expect(container!.textContent).toContain("Confirm vote for Pub A");
  expect(pending.some((call) => call.method === "POST")).toBe(false);
});

it("routes a returning account without a handle to claim before restoring the choice", async () => {
  auth.userId = null;
  auth.handle = null;
  window.history.replaceState(null, "", `/invite/${token}`);
  const pending = installFetch();
  await render();
  await act(async () => [...container!.querySelectorAll("button")].find((button) => button.textContent === "Vote for Pub A")!.click());

  auth.userId = "account-a";
  auth.handle = null;
  window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
  await act(async () => root!.render(guest()));
  expect(doors.claim).toHaveBeenCalledWith(`/invite/${token}?vote=pub-a`);
  expect(pending.filter((call) => call.method === "POST")).toHaveLength(0);
  expect(pendingPlanShortlistVote("?vote=pub-a", token, "plan-1", "account-a", localStorage)).toBe("pub-a");
});

it("does not restore a choice from a link without its device marker", async () => {
  window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
  const pending = installFetch();
  await render();
  const read = pending.find((call) => call.method === "GET" && !call.settled);
  await act(async () => read!.resolve(json({ shortlist: view })));
  expect(container!.textContent).not.toContain("Confirm vote");
  expect(pending.filter((call) => call.method === "POST")).toHaveLength(0);
});

it("lets a signed-out guest restart sign-in from a stale vote return", async () => {
  auth.userId = null;
  auth.handle = null;
  window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
  const pending = installFetch();
  await render();

  await act(async () => [...container!.querySelectorAll("button")].find((button) => button.textContent === "Vote for Pub A")!.click());

  expect(doors.signIn).toHaveBeenCalledWith(`/invite/${token}?vote=pub-a`);
  expect(container!.textContent).not.toContain("Checking your choice");
  expect(pending.filter((call) => call.method === "POST")).toHaveLength(0);
});

it("asks for a fresh choice when the selected pub leaves the current shortlist", async () => {
  markPlanShortlistVoteDoorTaken(localStorage, token, "plan-1", "pub-a", "account-a", Date.now());
  window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
  const pending = installFetch();
  await render();
  const current = { ...view, options: [{ ...option, venueId: "pub-b", venueName: "Pub B" }], counts: { "pub-b": 0 } };
  await act(async () => pending.find((call) => call.method === "GET" && !call.settled)!.resolve(json({ shortlist: current })));
  expect(container!.textContent).toContain("The pub you chose is no longer available");
  await act(async () => [...container!.querySelectorAll("button")].find((button) => button.textContent === "Choose Pub B")!.click());
  expect(container!.textContent).toContain("Confirm vote for Pub B");
  expect(pending.filter((call) => call.method === "POST")).toHaveLength(0);
});

it("keeps the fresh-choice prompt when the shortlist changes during confirmation", async () => {
  markPlanShortlistVoteDoorTaken(localStorage, token, "plan-1", "pub-a", "account-a", Date.now());
  window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
  const pending = installFetch();
  await render();
  await act(async () => pending.find((call) => call.method === "GET" && !call.settled)!.resolve(json({ shortlist: view })));

  const confirm = [...container!.querySelectorAll("button")].find((button) => button.textContent === "Confirm vote for Pub A");
  await act(async () => confirm!.click());
  const post = pending.find((call) => call.method === "POST" && !call.settled)!;
  await act(async () => post.resolve(json({ error: "That pub is no longer available." }, 409)));
  const latest = pending.filter((call) => call.method === "GET" && !call.settled).at(-1)!;
  const current = { ...view, options: [{ ...option, venueId: "pub-b", venueName: "Pub B" }], counts: { "pub-b": 0 } };
  await act(async () => latest.resolve(json({ shortlist: current })));

  expect(container!.textContent).toContain("The pub you chose is no longer available");
  expect(container!.textContent).not.toContain("Could not save your vote");
  await act(async () => [...container!.querySelectorAll("button")].find((button) => button.textContent === "Choose Pub B")!.click());
  expect(container!.textContent).toContain("Confirm vote for Pub B");
  expect(pending.filter((call) => call.method === "POST")).toHaveLength(1);
});

it("clears a pending choice when the invite expires or is cancelled", async () => {
  for (const [status, error, code] of [
    [410, "This invite link has expired.", "GONE"],
    [404, "This invite is no longer available.", "NOT_FOUND"],
  ] as const) {
    localStorage.clear();
    markPlanShortlistVoteDoorTaken(localStorage, token, "plan-1", "pub-a", "account-a", Date.now());
    window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
    const pending = installFetch();
    await render();
    await act(async () => pending.find((call) => call.method === "GET" && !call.settled)!.resolve(json({ error, code }, status)));
    expect(container!.textContent).toContain(error);
    expect(container!.textContent).not.toContain("Confirm vote");
    expect(window.location.search).toBe("");
    expect(localStorage.getItem(`${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${token}`)).toBeNull();
    await act(async () => root!.unmount());
    container!.remove();
    root = null;
    container = null;
  }
});

it("does not ask for a vote after the organiser confirms the shortlist", async () => {
  markPlanShortlistVoteDoorTaken(localStorage, token, "plan-1", "pub-a", "account-a", Date.now());
  window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
  const pending = installFetch();
  const confirmed = { ...view, confirmed: { venueId: "pub-a", startTime: "2027-01-01T19:00:00.000Z" } };
  await render();
  await act(async () => pending.find((call) => call.method === "GET" && !call.settled)!.resolve(json({ shortlist: confirmed })));
  expect(container!.textContent).toContain("Group night confirmed");
  expect(container!.textContent).not.toContain("Confirm vote");
  expect(window.location.search).toBe("");
  expect(localStorage.getItem(`${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${token}`)).toBeNull();
  expect(pending.filter((call) => call.method === "POST")).toHaveLength(0);
});

it("does not restore a choice for a different signed-in account", async () => {
  markPlanShortlistVoteDoorTaken(localStorage, token, "plan-1", "pub-a", "account-a", Date.now());
  window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
  auth.userId = "account-b";
  const pending = installFetch();
  await render();
  await act(async () => pending.find((call) => call.method === "GET" && !call.settled)!.resolve(json({ shortlist: view })));
  expect(container!.textContent).not.toContain("Confirm vote");
  expect(window.location.search).toBe("");
  expect(localStorage.getItem(`${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${token}`)).toBeNull();
});

it("forgets a restored prompt after sign-out, even if the same account returns", async () => {
  markPlanShortlistVoteDoorTaken(localStorage, token, "plan-1", "pub-a", "account-a", Date.now());
  window.history.replaceState(null, "", `/invite/${token}?vote=pub-a`);
  const pending = installFetch();
  await render();
  await act(async () => pending.find((call) => call.method === "GET" && !call.settled)!.resolve(json({ shortlist: view })));
  expect(container!.textContent).toContain("Confirm vote for Pub A");

  releaseDeviceAccountOwner(localStorage);
  auth.userId = null;
  auth.handle = null;
  await act(async () => root!.render(guest()));
  expect(container!.textContent).not.toContain("Confirm vote");
  expect(container!.textContent).not.toContain("Your choice, Pub A");

  auth.userId = "account-a";
  auth.handle = "alder";
  await act(async () => root!.render(guest()));
  expect(container!.textContent).not.toContain("Confirm vote");
  const latest = pending.filter((call) => call.method === "GET" && !call.settled).at(-1)!;
  await act(async () => latest.resolve(json({ shortlist: view })));
  expect(container!.textContent).not.toContain("Confirm vote");
  expect(window.location.search).toBe("");
});

it("keeps the guest on the invite when storage blocks the choice", async () => {
  auth.userId = null;
  auth.handle = null;
  window.history.replaceState(null, "", `/invite/${token}`);
  installFetch();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
  await render();
  await act(async () => [...container!.querySelectorAll("button")].find((button) => button.textContent === "Vote for Pub A")!.click());
  expect(doors.signIn).not.toHaveBeenCalled();
  expect(container!.textContent).toContain("Your choice could not be saved");
});
