// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ userId: null as string | null, handle: null as string | null }));
const doors = vi.hoisted(() => ({ signIn: vi.fn(() => "#sign-in"), claim: vi.fn(() => "#claim") }));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: auth.userId ? { id: auth.userId } : null,
    handle: auth.handle,
    identityResolved: true,
    identityUnavailable: false,
  }),
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({ signedIn: Boolean(auth.userId), signedOut: !auth.userId }),
}));
vi.mock("@/lib/planAccountGate", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/planAccountGate")>(),
  planSignInHref: doors.signIn,
  planHandleClaimHref: doors.claim,
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/nativeHaptics", () => ({ haptic: vi.fn() }));
vi.mock("@/lib/planSessionCapability", () => ({
  fetchPlanSeat: (input: string, init?: RequestInit) => fetch(input, init),
  planCapabilityEvent: () => "capability",
  readPlanCapabilitySnapshot: () => "|0|",
  parsePlanCapabilitySnapshot: () => ({ token: "", collaborationAuthorized: false, role: null }),
  restorePlanCapability: async () => null,
  clearPlanCapability: vi.fn(),
  writePlanCapability: vi.fn(),
}));
vi.mock("@/components/plan/PlanSavedStopEditor", () => ({ default: () => null }));
vi.mock("@/lib/momentPhotoFit", () => ({ fitMomentPhoto: async (file: File) => ({ outcome: "ok", file }) }));
vi.mock("next/image", () => ({ default: (props: Record<string, unknown>) => createElement("img", props) }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: vi.fn(),
  AuthActionSessionError: class AuthActionSessionError extends Error {},
}));

import PlanInviteRsvp from "@/components/plan/PlanInviteRsvp";
import { peekPendingPlanInviteRsvp } from "@/lib/planInviteRsvpReturn";

const token = "a".repeat(32);
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  doors.signIn.mockClear();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

function namedButton(name: string): HTMLButtonElement {
  const button = [...container!.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => {
      const label = candidate.cloneNode(true) as HTMLButtonElement;
      label.querySelectorAll('[aria-hidden="true"]').forEach((icon) => icon.remove());
      return label.textContent?.trim() === name;
    });
  if (!button) throw new Error(`Missing button: ${name}`);
  return button;
}

async function guestReply(name: string, choice: "Going" | "Maybe" | "Can't go", onlyStop = false) {
  const send = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
    summary: { counts: { going: 0, maybe: 0, declined: 0 }, guests: [] },
  }), { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", send);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(PlanInviteRsvp, {
    token,
    planId: "plan-1",
    initialRsvp: { counts: { going: 0, maybe: 0 }, guests: [] },
    title: "Friday",
    nextPub: { venueId: "venue-1yd70c7", venueName: "The Lamb", onlyStop },
    hostHandle: "@alder",
  })));
  expect(container.querySelector('a[href*="via=repeat"]')).toBeNull();
  await act(async () => namedButton(choice).click());
  const field = container.querySelector<HTMLInputElement>('input[autocomplete="given-name"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, name);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => namedButton("Send reply").click());
  return send;
}

it("offers to keep the night after a first-name reply, and keeps the reply on the way to sign-in", async () => {
  const send = await guestReply("Priya", "Going");
  expect(send).toHaveBeenCalledTimes(1);
  const sheet = container!.querySelector("dialog");
  expect(sheet?.textContent).toContain("Save this night");
  expect(sheet?.textContent).toContain("Friday");
  expect(sheet?.textContent).toContain("You’re going, Priya");
  expect(sheet?.textContent).toContain("Your reply is sent. Sign in to find this plan again.");
  await act(async () => namedButton("Sign in or join").click());
  expect(doors.signIn).toHaveBeenLastCalledWith(`/invite/${token}?rsvp=going`);
  expect(peekPendingPlanInviteRsvp("?rsvp=going", token, localStorage, Date.now())).toBe("going");
  expect(send).toHaveBeenCalledTimes(1);
});

it("continues as a guest without an account and does not ask a decline to keep the night", async () => {
  await guestReply("Priya", "Going", true);
  await act(async () => namedButton("Continue as a guest").click());
  expect(container!.querySelector("dialog")).toBeNull();
  expect(container!.querySelector("h1")?.textContent).toBe("You’re going, Priya");
  expect(document.activeElement).toBe(container!.querySelector("h1"));
  expect(doors.signIn).not.toHaveBeenCalled();
  const next = container!.querySelector('a[href*="via=repeat"]');
  expect(next?.textContent).toBe("Plan another night here");
  expect(next?.getAttribute("href")).toBe("/plan?build=1&via=repeat&add=venue-1yd70c7&addCity=london");
  await act(async () => namedButton("Change reply").click());
  expect(container!.querySelector('a[href*="via=repeat"]')).toBeNull();

  localStorage.clear();
  await act(async () => root!.unmount());
  container!.remove();
  root = null;
  await guestReply("Tom", "Can't go");
  expect(container!.querySelector("h1")?.textContent).toBe("You can’t go, Tom");
  expect(container!.querySelector('a[href*="via=repeat"]')?.textContent).toBe("Plan a night at The Lamb");
  expect(container!.querySelector("dialog")).toBeNull();
});
