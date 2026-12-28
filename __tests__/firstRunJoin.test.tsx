// @vitest-environment jsdom

import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ user: null as { id: string } | null, identityResolved: false }));
/** The claims the browser sent, by Plan address. */
const claims = vi.hoisted(() => [] as string[]);
const viewer = vi.hoisted(() => () => ({ ...auth, loading: false, providerAuthState: auth.user ? "authenticated" : "signed-out" }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: viewer }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: viewer }));
vi.mock("@/lib/authedFetch", async (original) => ({
  ...await original<typeof import("@/lib/authedFetch")>(),
  signedInActionFetch: async (url: string) => { claims.push(url); return Response.json({ claimed: true, role: "host" }); },
}));
vi.mock("@/components/native/NativeBackGesture", () => ({ default: () => null }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => location.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import DeferredShellExtras from "@/components/DeferredShellExtras";
import FirstRunOnboarding from "@/components/onboarding/FirstRunOnboarding";
import GuestPlanInvitation from "@/components/plan/GuestPlanInvitation";
import { hasSeenTour } from "@/lib/firstRunTour";
import { markGuestPlanShared, rememberGuestPlan } from "@/lib/guestPlanDevice";

const PLAN = "11111111-1111-4111-8111-111111111111";
const PLAN_LOGIN = `/login?from=${encodeURIComponent(`/plan/${PLAN}`)}`;

let host: HTMLDivElement;
let root: Root;

/** Provider sign-in replaces the document, so every page here is a new root. */
async function openPage(page: ReactNode, url = "/near") {
  await act(async () => root?.unmount());
  window.history.replaceState({}, "", url);
  root = createRoot(host);
  await act(async () => root.render(page));
}

/** A provider's return, an emailed link and a reload load the document afresh. Its memory is empty, and storage is as the last page left it. */
async function loadAfresh(url: string) {
  vi.resetModules();
  const shell = (await import("@/components/DeferredShellExtras")).default;
  await openPage(createElement(shell), url);
  return shell;
}

/** A person with no account taps "Sign in" on the line of a Plan this browser saved, and the login opens. */
async function tapSignInOnThePlanLine() {
  rememberGuestPlan(PLAN);
  markGuestPlanShared(PLAN);
  await openPage(createElement(GuestPlanInvitation, { planId: PLAN }), `/plan/${PLAN}`);
  await act(async () => host.querySelector<HTMLAnchorElement>(`a[href="${PLAN_LOGIN}"]`)!.click());
  await openPage(createElement(DeferredShellExtras), PLAN_LOGIN);
}

/** An account signs in on this browser and its identity is ready. Every claim that can start has started. */
async function signIn(userId: string, url: string) {
  auth.user = { id: userId };
  auth.identityResolved = true;
  await loadAfresh(url);
  await vi.dynamicImportSettled();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollTo = vi.fn();
  localStorage.clear();
  auth.user = null;
  auth.identityResolved = false;
  claims.length = 0;
  host = document.body.appendChild(document.createElement("div"));
  host.addEventListener("click", (event) => event.preventDefault());
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("ends the first run when Join free comes back signed in on another page", async () => {
  await openPage(<FirstRunOnboarding pub={null} skipHref="/near" />);
  const join = [...host.querySelectorAll("a")].find((link) => link.textContent?.includes("Join free"));
  await act(async () => join!.click());

  await openPage(createElement(DeferredShellExtras));
  expect(hasSeenTour()).toBe(false);

  auth.user = { id: "new-account" };
  await openPage(createElement(DeferredShellExtras));
  await vi.waitFor(() => expect(hasSeenTour()).toBe(true));
});

it("keeps the Plan whose line opened the login when the account's identity is ready, not before", async () => {
  await tapSignInOnThePlanLine();
  auth.user = { id: "new-account" };
  const shell = await loadAfresh(`/plan/${PLAN}`);
  await vi.dynamicImportSettled();
  // The claim gives up when it is sent before the identity is ready, and nothing would send it again.
  expect(claims).toEqual([]);

  auth.identityResolved = true;
  await act(async () => root.render(createElement(shell)));
  await vi.waitFor(() => expect(claims).toEqual([`/api/plans/${PLAN}/session`]));
});

it.each([
  ["went back to the Plan", () => openPage(createElement(DeferredShellExtras), `/plan/${PLAN}`)],
  ["opened another page", () => openPage(createElement(DeferredShellExtras), "/near")],
  ["opened a login that the Plan's line did not open", () => openPage(createElement(DeferredShellExtras), "/login?from=%2Fmap")],
  // AuthProvider has taken the error out of the address by the time the session says that nobody is signed in.
  ["was refused by the sign-in provider, which sent them back to that login", () => loadAfresh(PLAN_LOGIN)],
])("gives the Plan to nobody when the person who tapped Sign in %s and somebody else signs in there next", async (_name, leave) => {
  await tapSignInOnThePlanLine();
  // The login ends with nobody signed in.
  await leave();
  await signIn("somebody-else", PLAN_LOGIN);
  expect(claims).toEqual([]);
});
