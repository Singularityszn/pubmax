// @vitest-environment jsdom

import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ user: null as { id: string } | null, identityResolved: false }));
const keepGuestPlansAskedFor = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ ...auth, loading: false }) }));
vi.mock("@/lib/guestPlanClaim", () => ({ keepGuestPlansAskedFor }));
vi.mock("@/components/native/NativeBackGesture", () => ({ default: () => null }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/near",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import DeferredShellExtras from "@/components/DeferredShellExtras";
import FirstRunOnboarding from "@/components/onboarding/FirstRunOnboarding";
import { hasSeenTour } from "@/lib/firstRunTour";

let host: HTMLDivElement;
let root: Root;

/** Provider sign-in replaces the document, so every page here is a new root. */
async function openPage(page: ReactNode) {
  await act(async () => root?.unmount());
  root = createRoot(host);
  await act(async () => root.render(page));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollTo = vi.fn();
  localStorage.clear();
  auth.user = null;
  auth.identityResolved = false;
  keepGuestPlansAskedFor.mockClear();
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

it("keeps the Plans whose line started the sign-in when the account's identity is ready, not before", async () => {
  auth.user = { id: "new-account" };
  await openPage(createElement(DeferredShellExtras));
  await vi.dynamicImportSettled();
  // The claim gives up when it is sent before the identity is ready, and nothing would send it again.
  expect(keepGuestPlansAskedFor).not.toHaveBeenCalled();

  auth.identityResolved = true;
  await act(async () => root.render(createElement(DeferredShellExtras)));
  await vi.waitFor(() => expect(keepGuestPlansAskedFor).toHaveBeenCalledOnce());
});
