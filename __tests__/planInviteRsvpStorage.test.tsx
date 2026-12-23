// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ signedIn: false }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({ user: state.signedIn ? { id: "user" } : null, handle: state.signedIn ? "guest" : null, identityResolved: true, identityUnavailable: false }) }));
vi.mock("@/components/auth/useViewerSession", () => ({ useViewerSession: () => ({ signedIn: state.signedIn, signedOut: !state.signedIn }) }));
vi.mock("@/lib/planSessionCapability", () => ({
  fetchPlanSeat: (input: string, init?: RequestInit, options?: { seat?: string }) => fetch(input, options?.seat ? { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${options.seat}` } } : init), planCapabilityEvent: () => "capability", readPlanCapabilitySnapshot: () => "|0|", parsePlanCapabilitySnapshot: () => ({ token: "", role: null }), restorePlanCapability: async () => null, clearPlanCapability: vi.fn(), writePlanCapability: vi.fn() }));
vi.mock("@/lib/safeStorage", () => ({ safeLocalStorage: () => ({ getItem: () => null, setItem: () => { throw new Error("blocked"); }, removeItem: () => {} }) }));
vi.mock("@/components/plan/InviteMapLink", () => ({ default: () => null }));

import PlanInviteRsvp from "@/components/plan/PlanInviteRsvp";
import { keepDeviceRsvp } from "@/lib/planInvite";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const token = "0123456789abcdef0123456789abcdef";
afterEach(() => { window.history.replaceState(null, "", "/"); state.signedIn = false; vi.unstubAllGlobals(); });

it.each(["Going", "Maybe", "Can't go"])("warns before sign-in and on return when storage blocks %s", async (choice) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = () => createElement(PlanInviteRsvp, { token, planId: "plan", title: "Friday", hostHandle: "@alder", initialRsvp: { counts: { going: 0, maybe: 0, declined: 0 }, guests: [] } } as never);
  await act(async () => root.render(render()));
  const button = [...container.querySelectorAll("button")].find((item) => item.textContent === choice)!;
  await act(async () => button.click());
  await act(async () => [...container.querySelectorAll("button")].find((item) => item.textContent === "Sign in")!.click());
  expect(container.textContent).toContain("After signing in, pick your reply again");
  await act(async () => root.unmount());
  window.history.replaceState(null, "", `/invite/${token}?rsvp=${choice === "Can't go" ? "declined" : choice.toLowerCase()}`);
  state.signedIn = true;
  const returned = createRoot(container);
  await act(async () => returned.render(render()));
  expect(container.textContent).toContain("Pick your reply again and send it.");
  expect(container.textContent).toContain("Going");
  expect(container.textContent).toContain("Maybe");
  expect(container.textContent).toContain("Can't go");
  await act(async () => returned.unmount());
  container.remove();
});


it("does not show zero replies when the initial read failed", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(PlanInviteRsvp, { token, planId: "plan", title: "Friday", hostHandle: "@alder", initialRsvp: null })));
  expect(container.textContent).toContain("We couldn’t load the replies.");
  expect(container.querySelector(".inviteRsvp__summary")).toBeNull();
  await act(async () => root.unmount());
  container.remove();
});


it("retries unavailable replies and displays the refreshed counts", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const props = { token, planId: "plan", title: "Friday", hostHandle: "@alder", initialRsvp: null };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ summary: { counts: { going: 2, maybe: 1 }, guests: [] } }), { status: 200 })));
  await act(async () => root.render(createElement(PlanInviteRsvp, props)));
  const retry = [...container.querySelectorAll("button")].find(button => button.textContent === "Try again");
  expect(retry).toBeDefined();
  await act(async () => retry!.click());
  expect(container.querySelector(".inviteRsvp__summary")?.textContent).toBe("2 going, 1 maybe");
  await act(async () => root.unmount());
  container.remove();
});

it("shows an account's saved reply over a decline this device kept earlier", async () => {
  state.signedIn = true;
  keepDeviceRsvp("plan", window.localStorage, "declined");
  const summary = { counts: { going: 1, maybe: 0 }, guests: [{ id: "row", displayName: "@guest", status: "going" as const }] };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ summary })));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(PlanInviteRsvp, { token, planId: "plan", title: "Friday", hostHandle: "@alder", initialRsvp: summary })));
  expect(container.querySelector("h1")?.textContent).toBe("You\u2019re going");
  await act(async () => root.unmount());
  container.remove();
  window.localStorage.clear();
});
