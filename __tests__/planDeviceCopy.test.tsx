// @vitest-environment jsdom
import { act, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ state: "signed-out", owner: null as string | null, identityUnavailable: false, retryIdentity: vi.fn() }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({ usePathname: () => "/plan/3f0c1b8e-2a4d-4c6e-9b7f-1d2e3f4a5b6c" }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({ user: session.owner ? { id: session.owner } : null, accountRevision: 0, identityResolved: !session.identityUnavailable, identityUnavailable: session.identityUnavailable, retryIdentity: session.retryIdentity }) }));
vi.mock("@/lib/authClient", async (original) => ({ ...await original<typeof import("@/lib/authClient")>(), getAccessToken: async () => "account-token" }));
vi.mock("@/lib/authProviderRevision", async (original) => ({
  ...await original<typeof import("@/lib/authProviderRevision")>(),
  readProviderAuthState: () => session.state,
  providerOwnsSession: (_provider: string, owner: string | null) => session.state === "authenticated" && owner === session.owner,
}));

import { useGuestTab } from "@/components/auth/useGuestTab";
import DropPlanCopy from "@/components/plan/DropPlanCopy";
import KeepPlanCopy from "@/components/plan/KeepPlanCopy";
import PlanNightPresentation from "@/components/plan/PlanNightPresentation";
import PlanLiveOrSaved from "@/components/plan/PlanSavedCopy";
import { MemberPlanProvider } from "@/components/plan/useMemberPlanForShare";
import { bindDeviceAccountOwner, DEVICE_ACCOUNT_OWNER_KEY, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import type { PlanState } from "@/lib/plan";
import { dropEndedPlanCopies, PLAN_COPIES_KEY, readPlanCopy, savePlanCopy, type PlanCopy } from "@/lib/planDeviceCopy";
import { PLAN_MUTATION_OUTBOX_KEY } from "@/lib/planHeldCheckIns";
import { enqueueNightCrawlAction } from "@/lib/planMutationOutbox";
import { clearPlanCapability, writePlanCapability } from "@/lib/planSessionCapability";

const ID = "3f0c1b8e-2a4d-4c6e-9b7f-1d2e3f4a5b6c";
const HOUR = 60 * 60_000;
const stops = ["The Harp", "The Crown", "The Lamb"].map((venueName, position) => ({ venueId: `pub-${position}`, venueName, position }));
const night = (startTime = new Date(Date.now() + HOUR).toISOString()) => ({
  plan: { id: ID, title: "Friday", startTime, createdAt: startTime, status: "ready", routeRevision: 1, hostUserId: "host-user" },
  context: null, stops, crew: [{ id: "seat-1", name: "@sam", status: "coming" }], inviteToken: "invite-secret", actions: [], ending: null,
}) as unknown as PlanState;

let root: Root;
let host: HTMLDivElement;
const show = (element: ReactElement) => act(async () => { root.render(element); });

/** Opens the live plan as a member, with envelopes on, so that the page keeps its copy. */
async function openLive(state = night()) {
  writePlanCapability(ID, { token: "seat-token", role: "guest", collaborationAuthorized: true });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ memberId: "seat-1", canEdit: true, mysteryEnabled: true, routeRevision: 1 })));
  await show(<PlanNightPresentation planId={ID} memberToken="seat-token" ownerKey="live" revision={1}>
    <KeepPlanCopy night={state} answer={state} listedPints={new Map()} estimates={new Map([["pub-0", 640]])} />
  </PlanNightPresentation>);
}
/** Opens the plan page on the same device with no signal and nothing in memory. */
async function openWithoutSignal(live: ReactNode = "preview") {
  act(() => clearPlanCapability(ID));
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await show(<MemberPlanProvider planId={ID}><PlanLiveOrSaved planId={ID}>{live}</PlanLiveOrSaved></MemberPlanProvider>);
}

const checkIn = () => enqueueNightCrawlAction({
  planId: ID, type: "arrived", stop: stops[0]!, expectedRouteRevision: 1, idempotencyKey: "key", fingerprint: "print", previousCursor: 0, optimisticCursor: 1,
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear(); sessionStorage.clear();
  Object.assign(session, { state: "authenticated", owner: "user-a", identityUnavailable: false });
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "user-a");
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); act(() => clearPlanCapability(ID)); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("opens the member's plan without signal, says that it is a copy, and keeps a sealed stop sealed", async () => {
  await openLive();
  const raw = localStorage.getItem(PLAN_COPIES_KEY)!;
  for (const secret of ["account-token", "seat-token", "invite-secret", "@sam", "host-user"]) expect(raw).not.toContain(secret);
  await openWithoutSignal();
  expect(host.textContent).toContain("Saved on this device");
  expect(host.textContent).toContain("£6.40");
  expect(host.textContent).toContain("The Harp");
  expect(host.innerHTML).not.toMatch(/The Crown|The Lamb|preview/);
});

it.each(["signs out", "is another account", "is a visitor after a guest seat"])("leaves no copy and no unsent check-in to the next person when the member %s", async (then) => {
  if (then.endsWith("guest seat")) { Object.assign(session, { state: "signed-out", owner: null }); localStorage.removeItem(DEVICE_ACCOUNT_OWNER_KEY); }
  await openLive();
  await checkIn();
  expect(localStorage.getItem(PLAN_COPIES_KEY)).not.toBeNull();
  expect(localStorage.getItem(PLAN_MUTATION_OUTBOX_KEY)).toContain("The Harp");
  if (then === "signs out") { releaseDeviceAccountOwner(localStorage, sessionStorage); Object.assign(session, { state: "signed-out", owner: null }); }
  else { bindDeviceAccountOwner("user-b", localStorage, sessionStorage); Object.assign(session, { state: "authenticated", owner: "user-b" }); }
  expect(localStorage.getItem(PLAN_COPIES_KEY)).toBeNull();
  const left = localStorage.getItem(PLAN_MUTATION_OUTBOX_KEY);
  // A guest who signs in reads that the check-in did not go out. The row names no pub.
  if (then.endsWith("guest seat")) expect(JSON.parse(left!)).toMatchObject([{ owner: "user-b", status: "lost", venueName: "" }]);
  else expect(left).toBeNull();
  expect(left ?? "").not.toMatch(/The Harp|venue-/);
  await openWithoutSignal();
  expect(host.textContent).toBe("preview");
});

it.each([
  ["signed-out", [false, false]],
  ["unavailable", [true, true]],
  ["unresolved", [true, true]],
] as const)("keeps the member's copy and unsent check-in only until a check says that nobody is signed in: %s", async (state, kept) => {
  await openLive();
  await checkIn();
  Object.assign(session, { state, owner: null });
  const Tab = () => { useGuestTab(state); return null; };
  await show(<Tab />);
  expect([PLAN_COPIES_KEY, PLAN_MUTATION_OUTBOX_KEY].map((key) => localStorage.getItem(key) !== null)).toEqual(kept);
});

it("keeps a guest's own copy while nobody is signed in", async () => {
  Object.assign(session, { state: "signed-out", owner: null }); localStorage.removeItem(DEVICE_ACCOUNT_OWNER_KEY);
  await openLive();
  const Tab = () => { useGuestTab("signed-out"); return null; };
  await show(<Tab />);
  expect(localStorage.getItem(PLAN_COPIES_KEY)).not.toBeNull();
});

it("opens the copy when a file of the live page is not on the device", async () => {
  const Missing = () => { throw Object.assign(new Error("Failed to load chunk"), { name: "ChunkLoadError" }); };
  const failed = vi.spyOn(console, "error").mockImplementation(() => undefined);
  await openLive();
  await openWithoutSignal(<Missing />);
  expect(host.textContent).toContain("Saved on this device");
  // The member signs out in another tab, still without signal.
  localStorage.removeItem(PLAN_COPIES_KEY);
  await act(async () => { window.dispatchEvent(new StorageEvent("storage", { key: PLAN_COPIES_KEY })); });
  expect(host.textContent).toContain("This plan did not load");
  failed.mockRestore();
});

it("shows and keeps no copy for a session of another account, also when that session has expired", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  const store = (id: string) => localStorage.setItem("sb-project-auth-token", JSON.stringify({ access_token: "expired", expires_at: 1, user: { id } }));
  await openLive();
  await checkIn();
  Object.assign(session, { state: "unavailable", owner: null, identityUnavailable: true });
  const Tab = () => { useGuestTab("unavailable"); return null; };
  for (const [user, seen] of [["user-a", "Saved on this device"], ["user-b", "preview"]] as const) {
    store(user);
    await openWithoutSignal();
    expect(host.textContent).toContain(seen);
    await act(async () => root.unmount());
    root = createRoot(host);
    await show(<Tab />);
    expect(localStorage.getItem(PLAN_COPIES_KEY) !== null).toBe(user === "user-a");
    expect(localStorage.getItem(PLAN_MUTATION_OUTBOX_KEY) !== null).toBe(user === "user-a");
  }
  vi.unstubAllEnvs();
});

it("keeps the copy after a failed read, and drops it with its unsent check-in when the plan is deleted", async () => {
  const state = night();
  await openLive(state);
  await checkIn();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(state)));
  await show(<MemberPlanProvider planId={ID}><PlanLiveOrSaved planId={ID}>live</PlanLiveOrSaved></MemberPlanProvider>);
  for (const [status, kept] of [[503, true], [404, false]] as const) {
    const read = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal("fetch", read);
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    const held = () => [PLAN_COPIES_KEY, PLAN_MUTATION_OUTBOX_KEY].map((key) => localStorage.getItem(key) !== null);
    if (kept) expect(held()).toEqual([true, true]);
    else await vi.waitFor(() => expect(held()).toEqual([false, false]));
  }
});

it("drops the copy on the page that says there is no such plan", async () => {
  await openLive();
  expect(localStorage.getItem(PLAN_COPIES_KEY)).not.toBeNull();
  await show(<DropPlanCopy />);
  expect(localStorage.getItem(PLAN_COPIES_KEY)).toBeNull();
});

it("gives way to the live plan when the signal is back after a start without it", async () => {
  const state = night();
  await openLive(state);
  session.identityUnavailable = true;
  await openWithoutSignal();
  expect(host.textContent).toContain("Saved on this device");
  session.retryIdentity.mockImplementation(() => { session.identityUnavailable = false; });
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.stubGlobal("fetch", vi.fn(async (input: string) => Response.json(input.endsWith("/session")
    ? { active: true, role: "guest", collaborationAuthorized: true } : state)));
  const page = <MemberPlanProvider planId={ID}><PlanLiveOrSaved planId={ID}>live</PlanLiveOrSaved></MemberPlanProvider>;
  window.dispatchEvent(new Event("online"));
  await vi.waitFor(() => expect(session.retryIdentity).toHaveBeenCalled());
  await show(page);
  await vi.waitFor(() => expect(host.textContent).toBe("live"));
});

it("ends 48 hours after the night, and never takes back a check-in", () => {
  const start = new Date("2026-12-18T19:00:00Z");
  const copy = { owner: null, savedAt: start.getTime(), canCheckIn: true, mystery: null, drink: { category: "beer" }, ending: null, stops,
    plan: { id: ID, title: "Friday", startTime: start.toISOString(), createdAt: start.toISOString(), status: "ready", routeRevision: 1 }, actions: [] } as unknown as PlanCopy;
  vi.useFakeTimers({ now: start });
  try {
    savePlanCopy(localStorage, { ...copy, actions: [{ type: "arrived", stopPosition: 0 }] as unknown as PlanCopy["actions"] });
    savePlanCopy(localStorage, copy);
    expect(readPlanCopy(localStorage, ID, null)?.actions).toHaveLength(1);
    expect(readPlanCopy(localStorage, ID, "user-a")).toBeNull();
    dropEndedPlanCopies(localStorage, start.getTime() + 48 * HOUR);
    expect(readPlanCopy(localStorage, ID, null)).not.toBeNull();
    dropEndedPlanCopies(localStorage, start.getTime() + 72 * HOUR);
    expect(localStorage.getItem(PLAN_COPIES_KEY)).toBeNull();
    vi.setSystemTime(start.getTime() + 72 * HOUR);
    savePlanCopy(localStorage, copy);
    expect(localStorage.getItem(PLAN_COPIES_KEY)).toBeNull();
  } finally { vi.useRealTimers(); }
});
