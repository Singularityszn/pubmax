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
  fetchPlanSeat: (input: string, init?: RequestInit, options?: { seat?: string }) => fetch(input, options?.seat ? { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${options.seat}` } } : init),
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
  await render(createElement(PlanInviteRsvp, { token, planId: "plan-1", title: "Friday", hostHandle: "@alder", initialRsvp: { counts: { going: 0, maybe: 0, declined: 0 }, guests: [] } } as never));
  const post = pending.find((call) => call.method === "POST");
  expect(post).toBeDefined();
  await act(async () => post!.resolve(json({}, 500)));
  expect(container!.textContent).toContain("Couldn't send your reply.");
  expect(window.location.search).toBe(`?rsvp=${status}`);
  expect(peekPendingPlanInviteRsvp(window.location.search, token, localStorage, Date.now())).toBe(status);
});

it("clears a failed replay when a different reply succeeds", async () => {
  window.history.replaceState(null, "", `/invite/${token}?rsvp=going`);
  markPlanInviteRsvpDoorTaken(localStorage, token, "going", Date.now());
  const pending = installFetch();
  const invite = () => createElement(PlanInviteRsvp, { token, planId: "plan-1", title: "Friday", hostHandle: "@alder", initialRsvp: { counts: { going: 0, maybe: 0, declined: 0 }, guests: [] } } as never);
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
    title: "Friday",
    hostHandle: "@alder",
  });
}

async function render(node: ReturnType<typeof createElement>) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(node));
}

it("replies with a first name when signed out, then keeps the reply for sign-in", async () => {
  auth.userId = null;
  auth.handle = null;
  const send = vi.fn<typeof fetch>(async () => json({ summary: { counts: { going: 1, maybe: 0 }, guests: [] } }));
  vi.stubGlobal("fetch", send);
  await render(inviteElement());
  expect(container!.querySelector('button[type="submit"]')).toBeNull();
  await act(async () => namedButton("Going").click());
  const submit = namedButton("Send reply");
  await act(async () => submit.click());
  expect(container!.textContent).toContain("Add your first name.");
  const field = container!.querySelector<HTMLInputElement>('input[autocomplete="given-name"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Priya");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => submit.click());
  expect(send.mock.calls.map(([url, init]) => [url, JSON.parse(String(init!.body))])).toEqual([[`/api/invite/${token}/rsvp`, { status: "going", name: "Priya" }]]);
  expect(fetches.authedActionFetch).not.toHaveBeenCalled();
  expect(container!.querySelector("h1")?.textContent).toBe("You’re going, Priya");
  expect(document.activeElement).toBe(container!.querySelector("h1"));
  await act(async () => namedButton("Create an account to vote on the plan").click());
  expect(doors.signIn).toHaveBeenLastCalledWith(`/invite/${token}?rsvp=going`);
  expect(peekPendingPlanInviteRsvp("?rsvp=going", token, localStorage, Date.now())).toBe("going");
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
  expect(container!.querySelector("h1")?.textContent).toBe("You’re going");
  expect(going()).toBeUndefined();

  auth.userId = "account-b";
  await act(async () => root!.render(inviteElement()));
  expect(going()!.getAttribute("aria-pressed")).toBe("false");
  expect(container!.querySelector("h1")?.textContent).toBe("Friday");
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

  expect(container!.querySelector("h1")?.textContent).toBe("Friday");
  expect([...container!.querySelectorAll("button")].find((button) => button.textContent === "Going")!.getAttribute("aria-pressed")).toBe("false");
  expect(container!.querySelector(".inviteRsvp__summary")).toBeNull();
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
  await act(async () => namedButton("Edit plan").click());
  await selectPlanCover("cover-A.png");
  await act(async () => namedButton("Save changes").click());
  const dialog = container!.querySelector<HTMLDialogElement>("dialog")!;
  for (const close of [
    () => container!.querySelector<HTMLButtonElement>('[aria-label="Close edit plan"]')!.click(),
    () => dialog.dispatchEvent(new Event("cancel", { cancelable: true })),
    () => dialog.click(),
    () => namedButton("Cancel").click(),
  ]) {
    await act(async () => { close(); });
    expect(dialog.open, "a pending write must keep its editor attempt").toBe(true);
  }
  await act(async () => namedButton("Edit plan").click());
  expect(dialog.open, "a pending write must keep its editor attempt").toBe(true);
  await act(async () => container!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(writes).toBe(heldMethod === "PATCH" ? 1 : 2);
  expect([...container!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select")].every((input) => input.disabled)).toBe(true);
  expect([...container!.querySelectorAll<HTMLButtonElement>('[aria-label^="Choose "]')].every((button) => button.disabled)).toBe(true);
  expect(container!.querySelector<HTMLInputElement>('[aria-label="Upload cover photo"]')!.disabled).toBe(true);
  await act(async () => finish(json(heldBody)));
  expect(container!.querySelector('[role="status"]')?.textContent).toContain("Plan changes saved.");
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
