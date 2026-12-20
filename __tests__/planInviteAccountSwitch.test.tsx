// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ userId: "account-a" as string | null, handle: "alder" as string | null, resolved: true, unavailable: false, sessionResolved: true }));
const capability = vi.hoisted(() => ({ token: "", role: null as "host" | "guest" | null }));
const haptics = vi.hoisted(() => ({ haptic: vi.fn() }));
vi.mock("@/lib/nativeHaptics", () => haptics);
const fetches = vi.hoisted(() => ({ authedActionFetch: vi.fn() }));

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
const doors = vi.hoisted(() => ({ signIn: vi.fn(() => "#sign-in"), claim: vi.fn(() => "#claim") }));
vi.mock("@/lib/planAccountGate", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/planAccountGate")>(),
  planSignInHref: doors.signIn,
  planHandleClaimHref: doors.claim,
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/planSessionCapability", () => ({
  fetchPlanSeat: (input: string, init?: RequestInit) => fetch(input, init),
  planCapabilityEvent: () => "capability",
  readPlanCapabilitySnapshot: () => capability.token ? `${capability.token}|1|${capability.role ?? ""}` : "|0|",
  parsePlanCapabilitySnapshot: (snapshot: string) => {
    const [token = "", authorized = "0", role = ""] = snapshot.split("|");
    return { token, collaborationAuthorized: authorized === "1", role: role === "host" || role === "guest" ? role : null };
  },
  restorePlanCapability: async () => null,
  clearPlanCapability: vi.fn(),
  writePlanCapability: vi.fn(),
}));
vi.mock("@/components/plan/InviteMapLink", () => ({ default: () => null }));
vi.mock("@/components/plan/PlanSavedStopEditor", () => ({ default: () => null }));
vi.mock("@/lib/momentPhotoFit", () => ({ fitMomentPhoto: async (file: File) => ({ outcome: "ok", file }) }));
vi.mock("next/image", () => ({ default: (props: Record<string, unknown>) => createElement("img", props) }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: (...args: unknown[]) => fetches.authedActionFetch(...args),
  AuthActionSessionError: class AuthActionSessionError extends Error {},
}));

import PlanInviteRsvp from "@/components/plan/PlanInviteRsvp";
import PlanEditModal from "@/components/plan/PlanEditModal";
import PlanShortlistGuest from "@/components/plan/PlanShortlistGuest";
import { transitionPlanEditSave, type PlanEditSaveEvent, type PlanEditSaveState } from "@/lib/planEditSave";
import type { ShortlistView } from "@/lib/planShortlist";
import { markPlanInviteRsvpDoorTaken, peekPendingPlanInviteRsvp } from "@/lib/planInviteRsvpReturn";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const token = "0123456789abcdef0123456789abcdef";
const option = {
  venueId: "pub-a", venueName: "Pub A", lat: 51.5, lng: -0.1, listedPint: null, reasons: ["Quiet"],
};
const view: ShortlistView = {
  options: [option], counts: { "pub-a": 0 }, myVote: null, confirmed: null, expiresAt: "2099-01-08T00:00:00Z",
};

Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
  configurable: true,
  value(this: HTMLDialogElement) { this.setAttribute("open", ""); },
});
Object.defineProperty(HTMLDialogElement.prototype, "close", {
  configurable: true,
  value(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  },
});
Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:cover-fixture" });
Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });

type Pending = { method: string; settled: boolean; resolve: (response: Response) => void };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function installFetch() {
  const pending: Pending[] = [];
  fetches.authedActionFetch.mockImplementation((_input: unknown, init?: { method?: string }) => new Promise<Response>((resolve) => {
    const call: Pending = {
      method: init?.method ?? "GET",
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
  capability.token = "";
  capability.role = null;
  doors.signIn.mockClear();
  doors.claim.mockClear();
  fetches.authedActionFetch.mockReset();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function installPlanEditFetch() {
  let title = "Original crawl title";
  let phase: "cancelled" | "retry" = "cancelled";
  let retryPosts = 0;
  const coverPosts: string[] = [];
  const plan = () => ({
    plan: { id: "plan-edit-test", title, startTime: "2027-01-01T19:00:00.000Z", routeRevision: 1, note: null, drinkCategory: null },
    stops: [],
    context: null,
    inviteToken: token,
  });
  const api = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/plans/plan-edit-test" && method === "GET") return json(plan());
    if (path === "/api/plans/plan-edit-test/cover?meta=1" && method === "GET") {
      return json({ available: true, coverId: null, canEdit: true });
    }
    if (path === "/api/plans/plan-edit-test" && method === "PATCH") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { planDetails?: { title?: string } };
      title = body.planDetails?.title ?? title;
      return json(plan());
    }
    if (path === "/api/plans/plan-edit-test/cover" && method === "POST") {
      coverPosts.push(phase);
      if (phase === "retry" && ++retryPosts === 1) return json({ message: "Temporary cover failure." }, 503);
      return json({ available: true, coverId: "20000000-0000-4000-8000-000000000002", canEdit: true });
    }
    return json({ error: `Unexpected request: ${method} ${path}` }, 404);
  });
  vi.stubGlobal("fetch", api);
  return {
    coverPosts,
    title: () => title,
    setPhase(next: "cancelled" | "retry") { phase = next; },
  };
}

function namedButton(name: string): HTMLButtonElement {
  const button = [...container!.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => candidate.textContent?.trim() === name);
  if (!button) throw new Error(`Missing button: ${name}`);
  return button;
}

async function selectPlanCover(name: string): Promise<void> {
  const input = container!.querySelector<HTMLInputElement>('input[aria-label="Upload cover photo"]');
  if (!input) throw new Error("Missing cover photo input");
  Object.defineProperty(input, "files", { configurable: true, value: [new File([name], name, { type: "image/png" })] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
}

it.each(["going", "maybe", "declined"] as const)("keeps a failed %s reply for a later return", async (status) => {
  window.history.replaceState(null, "", `/invite/${token}?rsvp=${status}`);
  markPlanInviteRsvpDoorTaken(localStorage, token, status, Date.now());
  const pending = installFetch();
  await render(createElement(PlanInviteRsvp, { token, planId: "plan-1", initialRsvp: { counts: { going: 0, maybe: 0, declined: 0 }, guests: [] }, initialReactions: { counts: {}, mine: [] }, venueIds: [] } as never));
  const post = pending.find((call) => call.method === "POST");
  expect(post).toBeDefined();
  await act(async () => post!.resolve(json({}, 500)));
  expect(container!.textContent).toContain("Couldn't save that RSVP.");
  expect(window.location.search).toBe(`?rsvp=${status}`);
  expect(peekPendingPlanInviteRsvp(window.location.search, token, localStorage, Date.now())).toBe(status);
});

it("tells the host on a device without the host seat that the host is already in", async () => {
  window.history.replaceState(null, "", `/invite/${token}?rsvp=going`);
  markPlanInviteRsvpDoorTaken(localStorage, token, "going", Date.now());
  const pending = installFetch();
  await render(inviteElement());
  await act(async () => pending.find((call) => call.method === "POST")!.resolve(json({ error: "Host is already in this Plan.", code: "PLAN_HOST_CANNOT_RSVP" }, 409)));
  expect(container!.textContent).toContain("Host is already in this Plan.");
});

it("clears a failed replay when a different reply succeeds", async () => {
  window.history.replaceState(null, "", `/invite/${token}?rsvp=going`);
  markPlanInviteRsvpDoorTaken(localStorage, token, "going", Date.now());
  const pending = installFetch();
  const invite = () => createElement(PlanInviteRsvp, { token, planId: "plan-1", initialRsvp: { counts: { going: 0, maybe: 0, declined: 0 }, guests: [] }, initialReactions: { counts: {}, mine: [] }, venueIds: [] } as never);
  await render(invite());
  await act(async () => pending.find((call) => call.method === "POST")!.resolve(json({}, 500)));
  expect(window.location.search).toBe("?rsvp=going");
  await act(async () => [...container!.querySelectorAll("button")].find((button) => button.textContent === "Maybe")!.click());
  await act(async () => container!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const posts = pending.filter((call) => call.method === "POST");
  expect(posts).toHaveLength(2);
  await act(async () => posts[1]!.resolve(json({ summary: { counts: { going: 0, maybe: 1 }, guests: [] } })));
  expect(window.location.search).toBe("");
  expect(peekPendingPlanInviteRsvp("?rsvp=going", token, localStorage, Date.now())).toBeNull();
  await act(async () => root!.unmount());
  root = createRoot(container!);
  await act(async () => root!.render(invite()));
  expect(pending.filter((call) => call.method === "POST")).toHaveLength(2);
});

function inviteElement() {
  return createElement(PlanInviteRsvp, {
    token,
    planId: "plan-1",
    initialRsvp: { counts: { going: 0, maybe: 0 }, guests: [] },
    initialReactions: { counts: {}, mine: [] },
    venueIds: [],
  } as never);
}

async function render(node: ReturnType<typeof createElement>) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(node));
}

it("opens sign-in without a reply and keeps selected replies for replay", async () => {
  auth.userId = null;
  await render(inviteElement());
  const submit = container!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  expect(submit.textContent).toBe("Sign in to RSVP");
  expect(submit.disabled).toBe(false);
  await act(async () => submit.click());
  expect(doors.signIn).toHaveBeenCalledWith(`/invite/${token}`);
  expect(peekPendingPlanInviteRsvp("?rsvp=going", token, localStorage, Date.now())).toBeNull();
  await act(async () => [...container!.querySelectorAll("button")].find((button) => button.textContent === "Going")!.click());
  await act(async () => submit.click());
  expect(doors.signIn).toHaveBeenLastCalledWith(`/invite/${token}?rsvp=going`);
  expect(peekPendingPlanInviteRsvp("?rsvp=going", token, localStorage, Date.now())).toBe("going");
});

it("accepts a reply only after account bootstrap resolves", async () => {
  installFetch();
  auth.userId = null;
  auth.handle = null;
  auth.resolved = false;
  auth.sessionResolved = false;
  await render(inviteElement());
  const submit = container!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  for (const name of ["Going", "Maybe", "Can't go"]) {
    expect(namedButton(name).disabled).toBe(true);
    await act(async () => namedButton(name).click());
    expect(namedButton(name).getAttribute("aria-pressed")).toBe("false");
  }
  expect(submit.disabled).toBe(true);

  auth.unavailable = true;
  await act(async () => root!.render(inviteElement()));
  for (const name of ["Going", "Maybe", "Can't go"]) expect(namedButton(name).disabled).toBe(true);

  auth.userId = "account-a";
  auth.handle = "alder";
  auth.resolved = true;
  auth.unavailable = false;
  auth.sessionResolved = true;
  await act(async () => root!.render(inviteElement()));
  expect(submit.textContent).toBe("RSVP");
  expect(submit.disabled).toBe(true);
  for (const name of ["Going", "Maybe", "Can't go"]) expect(namedButton(name).disabled).toBe(false);
  await act(async () => namedButton("Maybe").click());
  expect(namedButton("Maybe").getAttribute("aria-pressed")).toBe("true");
  expect(submit.disabled).toBe(false);
});

it("opens handle claim without a reply", async () => {
  auth.handle = null;
  await render(inviteElement());
  const submit = container!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  expect(submit.textContent).toBe("Choose a handle to RSVP");
  expect(submit.disabled).toBe(false);
  await act(async () => submit.click());
  expect(doors.claim).toHaveBeenCalledWith(`/invite/${token}`);
  expect(namedButton("Maybe").disabled).toBe(false);
  await act(async () => namedButton("Maybe").click());
  await act(async () => submit.click());
  expect(doors.claim).toHaveBeenLastCalledWith(`/invite/${token}?rsvp=maybe`);
});

it("drops a shortlist vote when the account changes before the response", async () => {
  const pending = installFetch();
  const guest = () => createElement(PlanShortlistGuest, { initial: view, title: "Group night", token, planId: "plan-1" });
  await render(guest());
  await act(async () => {
    pending.filter((call) => call.method === "GET" && !call.settled).forEach((call) => call.resolve(json({ shortlist: view })));
  });

  const vote = [...container!.querySelectorAll("button")].find((button) => button.textContent === "Vote for Pub A");
  expect(vote).toBeTruthy();
  await act(async () => vote!.click());
  const post = pending.filter((call) => call.method === "POST" && !call.settled);
  expect(post).toHaveLength(1);

  auth.userId = "account-b";
  await act(async () => root!.render(guest()));
  await act(async () => {
    post[0]!.resolve(json({ shortlist: { ...view, myVote: "pub-a", counts: { "pub-a": 1 } }, changed: true }));
  });

  const current = {
    ...view,
    options: [{ ...option, venueId: "pub-b", venueName: "Pub B" }],
    counts: { "pub-b": 0 },
  };
  await act(async () => {
    pending.filter((call) => call.method === "GET" && !call.settled).forEach((call) => call.resolve(json({ shortlist: current })));
  });

  expect(container!.textContent).not.toContain("Vote saved");
  expect(container!.textContent).toContain("Pub B");
  expect(container!.querySelector('[aria-pressed="true"]')).toBeNull();
});

it("keeps a replay until the server accepts it", async () => {
  window.history.replaceState(null, "", `/invite/${token}?rsvp=going`);
  markPlanInviteRsvpDoorTaken(localStorage, token, "going", Date.now());
  const pending = installFetch();
  await render(inviteElement());
  const post = pending.find((call) => call.method === "POST");
  expect(post).toBeDefined();
  expect(window.location.search).toBe("?rsvp=going");
  expect(peekPendingPlanInviteRsvp(window.location.search, token, localStorage, Date.now())).toBe("going");
  await act(async () => post!.resolve(json({
    summary: { counts: { going: 1, maybe: 0, declined: 0 }, guests: [] },
    memberToken: "a".repeat(64),
    role: "guest",
    collaborationAuthorized: false,
  })));
  expect(window.location.search).toBe("");
  expect(peekPendingPlanInviteRsvp("?rsvp=going", token, localStorage, Date.now())).toBeNull();
});

it("clears the selected reply when the account changes", async () => {
  const pending = installFetch();
  await render(inviteElement());
  await act(async () => {
    pending.filter((call) => call.method === "GET" && !call.settled).forEach((call) => call.resolve(json({ summary: { counts: {}, mine: [] } })));
  });
  const going = () => [...container!.querySelectorAll("button")].find((button) => button.textContent === "Going");
  await act(async () => going()!.click());
  await act(async () => container!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await act(async () => {
    pending.find((call) => call.method === "POST")!.resolve(json({
      summary: { counts: { going: 1, maybe: 0, declined: 0 }, guests: [] },
      memberToken: "a".repeat(64),
      role: "guest",
      collaborationAuthorized: false,
    }));
  });
  expect(going()!.getAttribute("aria-pressed")).toBe("true");
  expect(container!.textContent).toContain("RSVP saved.");

  auth.userId = "account-b";
  await act(async () => root!.render(inviteElement()));
  expect(going()!.getAttribute("aria-pressed")).toBe("false");
  const submit = [...container!.querySelectorAll("button")].find((button) => button.textContent === "RSVP") as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  expect(container!.textContent).not.toContain("RSVP saved.");
});

it("drops an RSVP result when the account changes before it completes", async () => {
  const pending = installFetch();
  await render(inviteElement());
  await act(async () => {
    pending.filter((call) => call.method === "GET" && !call.settled).forEach((call) => call.resolve(json({ summary: { counts: {}, mine: [] } })));
  });
  await act(async () => [...container!.querySelectorAll("button")].find((button) => button.textContent === "Going")!.click());
  await act(async () => container!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const post = pending.filter((call) => call.method === "POST" && !call.settled);
  expect(post).toHaveLength(1);

  auth.userId = "account-b";
  await act(async () => root!.render(inviteElement()));
  await act(async () => post[0]!.resolve(json({
    summary: { counts: { going: 1, maybe: 0, declined: 0 }, guests: [] },
    memberToken: "a".repeat(64),
    role: "guest",
    collaborationAuthorized: false,
  })));

  expect(container!.textContent).not.toContain("RSVP saved.");
  expect([...container!.querySelectorAll("button")].find((button) => button.textContent === "Going")!.getAttribute("aria-pressed")).toBe("false");
  expect(container!.querySelector(".inviteRsvp__count")!.textContent).toBe("0");
});

it("drops a reaction when the account changes before the response", async () => {
  const pending = installFetch();
  const invite = () => createElement(PlanInviteRsvp, {
    token,
    planId: "plan-1",
    initialRsvp: { counts: { going: 0, maybe: 0 }, guests: [] },
    initialReactions: { counts: {}, mine: [] },
    venueIds: [],
  });
  await render(invite());
  await act(async () => {
    pending.filter((call) => call.method === "GET" && !call.settled).forEach((call) => call.resolve(json({ summary: { counts: {}, mine: [] } })));
  });

  const cheers = container!.querySelector('button[aria-label="Cheers"]');
  expect(cheers).toBeTruthy();
  await act(async () => (cheers as HTMLButtonElement).click());
  const post = pending.filter((call) => call.method === "POST" && !call.settled);
  expect(post).toHaveLength(1);

  auth.userId = "account-b";
  await act(async () => root!.render(invite()));
  await act(async () => {
    post[0]!.resolve(json({ summary: { counts: { cheers: 1 }, mine: ["cheers"] } }));
  });

  expect(container!.querySelector('button[aria-label="Cheers"]')?.getAttribute("aria-pressed")).toBe("false");
});

it("stamps the guest and plays a haptic after a Going reply succeeds", async () => {
  haptics.haptic.mockClear();
  const pending = installFetch();
  await render(inviteElement());
  await act(async () => [...container!.querySelectorAll("button")].find((button) => button.textContent === "Going")!.click());
  await act(async () => container!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(haptics.haptic).not.toHaveBeenCalled();
  await act(async () => pending.find((call) => call.method === "POST")!.resolve(json({
    summary: { counts: { going: 1, maybe: 0, declined: 0 }, guests: [{ id: "guest", displayName: "@alder", status: "going" }] },
    memberToken: "a".repeat(64), role: "guest", collaborationAuthorized: false,
  })));
  expect(haptics.haptic).toHaveBeenCalledWith("selection-kept");
  expect(container!.querySelector('[data-stamp="true"]')?.textContent).toBe("Going");
});

it("discards a cancelled cover on reopen and keeps same-attempt retries host-only", async () => {
  capability.token = "host-session";
  capability.role = "host";
  const api = installPlanEditFetch();
  await render(createElement(PlanEditModal, { planId: "plan-edit-test", inviteToken: token }));

  await act(async () => namedButton("Edit crawl").click());
  const dialog = container!.querySelector<HTMLDialogElement>("dialog")!;
  expect(dialog.open).toBe(true);
  await selectPlanCover("cancelled-cover.png");
  expect(container!.querySelector('[role="img"][aria-label="Selected cover"]')).toBeTruthy();
  await act(async () => namedButton("Cancel").click());
  expect(dialog.open).toBe(false);

  await act(async () => namedButton("Edit crawl").click());
  expect(dialog.open).toBe(true);
  const title = [...container!.querySelectorAll("label")]
    .find((label) => label.textContent?.includes("Crawl name"))?.querySelector<HTMLInputElement>("input");
  if (!title) throw new Error("Missing crawl title input");
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setValue) throw new Error("Missing input value setter");
  await act(async () => {
    setValue.call(title, "Host title update");
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => namedButton("Save changes").click());

  expect(api.coverPosts.filter((phase) => phase === "cancelled"), "later title save sent the cancelled cover").toHaveLength(0);
  expect(api.title()).toBe("Host title update");
  expect(container!.querySelector('[role="img"][aria-label="Selected cover"]')).toBeNull();
  expect(container!.querySelector('[role="status"]')?.textContent).toContain("Crawl changes saved.");

  await act(async () => namedButton("Done").click());
  await act(async () => namedButton("Edit crawl").click());
  await selectPlanCover("retry-cover.png");
  api.setPhase("retry");
  await act(async () => namedButton("Save changes").click());
  expect(container!.querySelector('[role="status"]')?.textContent).toContain("the cover could not be saved. Try again.");
  await act(async () => namedButton("Save changes").click());
  expect(container!.querySelector('[role="status"]')?.textContent).toContain("Crawl changes saved.");
  expect(api.coverPosts).toEqual(["retry", "retry"]);

  capability.token = "guest-session";
  capability.role = "guest";
  await act(async () => root!.render(createElement(PlanEditModal, { planId: "plan-edit-test", inviteToken: token })));
  expect(container!.querySelector(".planEditModal")).toBeNull();
  expect(container!.querySelector("button")).toBeNull();
});


it("updates a closed invite from the confirmed save without a second read", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  capability.token = "host-session";
  capability.role = "host";
  installPlanEditFetch();
  const request = globalThis.fetch;
  const saved = vi.fn();
  const patch = Promise.withResolvers<Response>();
  let reads = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "/api/plans/plan-edit-test") {
      if (init?.method === "PATCH") return patch.promise;
      if (++reads > 1) return json({}, 503);
    }
    return request(input, init);
  });
  await render(createElement(PlanEditModal, { planId: "plan-edit-test", inviteToken: token, onSaved: saved }));
  await act(async () => namedButton("Edit crawl").click());
  await act(async () => namedButton("Save changes").click());
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  await act(async () => namedButton("Close").click());
  const confirmed = { plan: { id: "plan-edit-test", routeRevision: 2 }, stops: [], context: null };
  await act(async () => patch.resolve(json(confirmed)));
  expect(saved).toHaveBeenCalledExactlyOnceWith(confirmed);
  expect(reads).toBe(1);
});

it("refreshes the parent from canonical state after a closed editor finishes saving", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  capability.token = "host-session";
  capability.role = "host";
  installPlanEditFetch();
  const request = globalThis.fetch;
  let finishPatch!: (response: Response) => void;
  const patch = new Promise<Response>((resolve) => { finishPatch = resolve; });
  let persisted = false;
  const saved = vi.fn();
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await request(input, init);
    if (String(input) === "/api/plans/plan-edit-test" && init?.method === "PATCH") {
      persisted = true;
      return patch;
    }
    if (String(input) === "/api/plans/plan-edit-test" && persisted) {
      const body = await response.json();
      return json({ ...body, plan: { ...body.plan, routeRevision: 3, title: "Latest saved crawl" } });
    }
    return response;
  });
  await render(createElement(PlanEditModal, { planId: "plan-edit-test", onSaved: saved }));
  await act(async () => namedButton("Edit crawl").click());
  await act(async () => namedButton("Save changes").click());
  expect(persisted).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  await act(async () => container!.querySelector<HTMLButtonElement>('[aria-label="Close edit crawl"]')!.click());
  await act(async () => finishPatch(json({
    plan: { id: "plan-edit-test", title: "Old PATCH response", routeRevision: 2 }, stops: [], context: null,
  })));
  expect(saved).toHaveBeenCalledTimes(1);
  expect(saved.mock.calls[0]![0].plan.routeRevision).toBe(3);
  expect(saved.mock.calls[0]![0].plan.title).toBe("Latest saved crawl");
  expect(container!.querySelector<HTMLDialogElement>("dialog")?.open).toBe(false);
});


it.each(["capability changes", "component unmounts", "newer save completes"] as const)("drops an old parent refresh when the %s", async (departure) => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  capability.token = "host-session";
  capability.role = "host";
  installPlanEditFetch();
  const request = globalThis.fetch;
  let finishPatch!: (response: Response) => void;
  const patch = new Promise<Response>((resolve) => { finishPatch = resolve; });
  let finishRead!: (response: Response) => void;
  const read = new Promise<Response>((resolve) => { finishRead = resolve; });
  let patches = 0;
  let awaitingRefresh = false;
  let refreshStarted = false;
  let latestBody: Record<string, unknown>;
  const saved = vi.fn();
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await request(input, init);
    if (String(input) !== "/api/plans/plan-edit-test") return response;
    const body = await response.json();
    latestBody = body;
    if (init?.method === "PATCH") {
      if (++patches === 1) return patch;
      return json({ ...body, plan: { ...body.plan, routeRevision: 4 } });
    }
    if (awaitingRefresh && !refreshStarted) {
      refreshStarted = true;
      return read;
    }
    return json(body);
  });
  await render(createElement(PlanEditModal, { planId: "plan-edit-test", onSaved: saved }));
  await act(async () => namedButton("Edit crawl").click());
  await act(async () => namedButton("Save changes").click());
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  await act(async () => container!.querySelector<HTMLButtonElement>('[aria-label="Close edit crawl"]')!.click());
  awaitingRefresh = true;
  await act(async () => finishPatch(json(latestBody!)));
  expect(refreshStarted).toBe(true);
  if (departure === "capability changes") {
    capability.token = "another-host-session";
    await act(async () => root!.render(createElement(PlanEditModal, { planId: "plan-edit-test", onSaved: saved })));
  } else if (departure === "component unmounts") {
    await act(async () => root!.render(null));
  } else {
    await act(async () => namedButton("Edit crawl").click());
    await act(async () => namedButton("Save changes").click());
    expect(saved).toHaveBeenCalledTimes(1);
    expect(saved.mock.calls[0]![0].plan.routeRevision).toBe(4);
  }
  await act(async () => finishRead(json({ ...latestBody!, plan: { ...(latestBody!.plan as object), routeRevision: 3 } })));
  expect(saved).toHaveBeenCalledTimes(departure === "newer save completes" ? 1 : 0);
});


it("keeps cover A selected while its upload is pending", async () => {
  capability.token = "host-session";
  capability.role = "host";
  installPlanEditFetch();
  const request = globalThis.fetch;
  let finishCover!: (response: Response) => void;
  const cover = new Promise<Response>((resolve) => { finishCover = resolve; });
  const posted: string[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => `blob:${(blob as File).name}`);
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST" && String(input).endsWith("/cover")) {
      posted.push(((init.body as FormData).get("photo") as File).name);
      return cover;
    }
    return request(input, init);
  });
  await render(createElement(PlanEditModal, { planId: "plan-edit-test" }));
  await act(async () => namedButton("Edit crawl").click());
  await selectPlanCover("cover-A.png");
  await act(async () => namedButton("Save changes").click());
  expect(posted).toEqual(["cover-A.png"]);
  await selectPlanCover("cover-B.png");
  await act(async () => container!.querySelector<HTMLButtonElement>('[aria-label="Choose wine cover"]')!.click());
  await act(async () => finishCover(json({ available: true, coverId: "cover-A", canEdit: true })));
  expect(container!.querySelector<HTMLElement>('[aria-label="Selected cover"]')!.style.backgroundImage).toContain("cover-A.png");
});

it.each(["PATCH", "POST"])("prevents close and reopen while a cover save waits for %s", async (heldMethod) => {
  capability.token = "host-session";
  capability.role = "host";
  installPlanEditFetch();
  const request = globalThis.fetch;
  let finish!: (response: Response) => void;
  const held = new Promise<Response>((resolve) => { finish = resolve; });
  let heldBody: unknown;
  let writes = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await request(input, init);
    if (init?.method === "PATCH" || init?.method === "POST") writes++;
    if (init?.method === heldMethod) {
      heldBody = await response.json();
      return held;
    }
    return response;
  });
  await render(createElement(PlanEditModal, { planId: "plan-edit-test" }));
  await act(async () => namedButton("Edit crawl").click());
  await selectPlanCover("cover-A.png");
  await act(async () => namedButton("Save changes").click());
  const dialog = container!.querySelector<HTMLDialogElement>("dialog")!;
  for (const close of [
    () => container!.querySelector<HTMLButtonElement>('[aria-label="Close edit crawl"]')!.click(),
    () => dialog.dispatchEvent(new Event("cancel", { cancelable: true })),
    () => dialog.click(),
    () => namedButton("Cancel").click(),
  ]) {
    await act(async () => { close(); });
    expect(dialog.open, "a pending write must keep its editor attempt").toBe(true);
  }
  await act(async () => namedButton("Edit crawl").click());
  expect(dialog.open, "a pending write must keep its editor attempt").toBe(true);
  await act(async () => container!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(writes).toBe(heldMethod === "PATCH" ? 1 : 2);
  expect([...container!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select")].every((input) => input.disabled)).toBe(true);
  expect([...container!.querySelectorAll<HTMLButtonElement>('[aria-label^="Choose "]')].every((button) => button.disabled)).toBe(true);
  expect(container!.querySelector<HTMLInputElement>('[aria-label="Upload cover photo"]')!.disabled).toBe(true);
  await act(async () => finish(json(heldBody)));
  expect(container!.querySelector('[role="status"]')?.textContent).toContain("Crawl changes saved.");
});

it.each([
  ["PATCH", "success"], ["PATCH", "rejection"], ["POST", "success"], ["POST", "rejection"],
] as const)("keeps the slow-save exit locked until %s settles with %s", async (heldMethod, outcome) => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  capability.token = "host-session";
  capability.role = "host";
  installPlanEditFetch();
  const request = globalThis.fetch;
  let finish!: (response: Response) => void;
  let fail!: (error: Error) => void;
  const held = new Promise<Response>((resolve, reject) => { finish = resolve; fail = reject; });
  let heldBody: unknown;
  let waiting = true;
  const writes: string[] = [];
  const covers: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "PATCH" || init?.method === "POST") writes.push(init.method);
    if (init?.method === "POST") covers.push(((init.body as FormData).get("photo") as File).name);
    const response = await request(input, init);
    if (init?.method === heldMethod && waiting) {
      heldBody = await response.json();
      return held;
    }
    return response;
  });
  const saved = vi.fn();
  await render(createElement(PlanEditModal, { planId: "plan-edit-test", onSaved: saved }));
  await act(async () => namedButton("Edit crawl").click());
  await selectPlanCover("cover-A.png");
  await act(async () => namedButton("Save changes").click());
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(container!.querySelector('[role="status"]')?.textContent).toContain("You can close this window.");
  await act(async () => namedButton("Close").click());
  expect(container!.querySelector<HTMLDialogElement>("dialog")!.open).toBe(false);
  expect(namedButton("Edit crawl").disabled).toBe(true);
  await act(async () => namedButton("Edit crawl").click());
  await selectPlanCover("cover-B.png");
  await act(async () => container!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(writes).toEqual(heldMethod === "PATCH" ? ["PATCH"] : ["PATCH", "POST"]);
  waiting = false;
  await act(async () => { if (outcome === "success") finish(json(heldBody)); else fail(new Error("Connection lost")); });
  expect(namedButton("Edit crawl").disabled).toBe(false);
  if (outcome === "success" && heldMethod === "PATCH") expect(saved).toHaveBeenCalledTimes(1);
  await act(async () => namedButton("Edit crawl").click());
  await selectPlanCover("cover-B.png");
  await act(async () => namedButton("Save changes").click());
  expect(covers.at(-1)).toBe("cover-B.png");
  expect(covers.filter((name) => name === "cover-A.png")).toHaveLength(heldMethod === "PATCH" && outcome === "rejection" ? 0 : 1);
  expect(container!.querySelector('[role="status"]')?.textContent).toContain("Crawl changes saved.");
});

it.each([
  ["PATCH", "owner change"], ["PATCH", "unmount"], ["POST", "owner change"], ["POST", "unmount"],
] as const)("drops late %s feedback after %s", async (heldMethod, departure) => {
  capability.token = "host-session";
  capability.role = "host";
  installPlanEditFetch();
  const request = globalThis.fetch;
  let finish!: (response: Response) => void;
  const held = new Promise<Response>((resolve) => { finish = resolve; });
  let heldBody: unknown;
  let uploads = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") uploads++;
    const response = await request(input, init);
    if (init?.method === heldMethod) {
      heldBody = await response.json();
      return held;
    }
    return response;
  });
  const saved = vi.fn();
  await render(createElement(PlanEditModal, { planId: "plan-edit-test", onSaved: saved }));
  await act(async () => namedButton("Edit crawl").click());
  await selectPlanCover("cover-A.png");
  await act(async () => namedButton("Save changes").click());
  saved.mockClear();
  if (departure === "owner change") {
    capability.token = "another-host-session";
    await act(async () => root!.render(createElement(PlanEditModal, { planId: "plan-edit-test", onSaved: saved })));
    expect(container!.querySelector<HTMLDialogElement>("dialog")!.open).toBe(false);
    expect(namedButton("Edit crawl").disabled).toBe(true);
  } else {
    await act(async () => root!.render(null));
  }
  await act(async () => finish(json(heldBody)));
  if (departure === "owner change") expect(namedButton("Edit crawl").disabled).toBe(false);
  expect(saved).not.toHaveBeenCalled();
  expect(uploads).toBe(heldMethod === "POST" ? 1 : 0);
});

const saveScope = { planId: "plan-a", memberToken: token, attempt: 1 };
const savePhases: PlanEditSaveState[] = [
  { phase: "idle" }, { phase: "saving", scope: saveScope },
  { phase: "slow", scope: saveScope }, { phase: "saved" },
];
const saveEvents: PlanEditSaveEvent[] = [
  { type: "start", scope: saveScope }, { type: "slow", scope: saveScope },
  { type: "succeeded", scope: saveScope }, { type: "settled", scope: saveScope }, { type: "reset" },
];
const expectedSavePhases = {
  idle: ["saving", "idle", "idle", "idle", "idle"],
  saving: ["saving", "slow", "saved", "idle", "saving"],
  slow: ["slow", "slow", "saved", "idle", "slow"],
  saved: ["saving", "saved", "saved", "saved", "idle"],
} as const;

it.each(savePhases.flatMap((state) => saveEvents.map((event, index) => ({
  state, event, expected: expectedSavePhases[state.phase][index],
}))))("transitions the edit save from $state.phase on $event.type to $expected", ({ state, event, expected }) => {
  const next = transitionPlanEditSave(state, event);
  expect(next.phase).toBe(expected);
  if (expected === state.phase) expect(next).toBe(state);
  if (next.phase === "saving" || next.phase === "slow") expect(next.scope).toEqual(saveScope);
});

it.each(["planId", "memberToken", "attempt"] as const)("refuses edit save completion from a stale %s", (field) => {
  const staleScope = { ...saveScope, [field]: field === "attempt" ? 2 : "another-owner" };
  for (const state of savePhases) {
    for (const type of ["slow", "succeeded", "settled"] as const) {
      expect(transitionPlanEditSave(state, { type, scope: staleScope })).toBe(state);
    }
  }
});
