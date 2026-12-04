// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = vi.hoisted(() => ({
  user: { id: "account-a" } as { id: string } | null,
  handle: "alice" as string | null,
  identityResolved: true,
  identityUnavailable: false,
  providerAuthState: "authenticated",
  retryIdentity: vi.fn(),
}));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => auth }));

import PlanAccountGate from "@/components/plan/PlanAccountGate";
import { bindDeviceAccountOwner, emitDeviceIdentityChanged, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

it("keeps an open draft during recovery only for its owner", async () => {
  bindDeviceAccountOwner("account-a", localStorage, sessionStorage);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = () => root.render(createElement(PlanAccountGate, null, createElement("input", { defaultValue: "Private plan" })));
  await act(async () => { render(); });
  const draft = host.querySelector("input");
  expect(draft?.value).toBe("Private plan");

  auth.user = null;
  auth.handle = null;
  auth.identityUnavailable = true;
  auth.providerAuthState = "unavailable";
  await act(async () => { render(); });
  expect(host.querySelector("input")).toBe(draft);

  await act(async () => {
    bindDeviceAccountOwner("account-b", localStorage, sessionStorage);
    emitDeviceIdentityChanged();
    render();
  });
  expect(host.querySelector("input")).toBeNull();

  auth.user = { id: "account-b" };
  auth.handle = "bob";
  auth.identityUnavailable = false;
  auth.providerAuthState = "authenticated";
  await act(async () => { render(); });
  expect(host.querySelector("input")).not.toBeNull();

  await act(async () => {
    releaseDeviceAccountOwner(localStorage, sessionStorage);
    auth.user = null;
    auth.handle = null;
    auth.providerAuthState = "signed-out";
    emitDeviceIdentityChanged();
    render();
  });
  expect(host.querySelector("input")).toBeNull();
  await act(async () => { root.unmount(); });
  host.remove();
});
