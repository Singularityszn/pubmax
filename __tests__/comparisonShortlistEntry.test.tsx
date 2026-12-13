// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: null as { id: string } | null, accountRevision: 0, providerAuthState: "signed-out" }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => state }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => state }));
vi.mock("@/lib/useClientReady", () => ({ useClientReady: () => true }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("next/dynamic", () => ({ default: () => () => <p>Vote form</p> }));
vi.mock("@/components/plan/PlanAccountGate", () => ({ default: ({ children }: { children: React.ReactNode }) => children }));

import PlanShortlistEntry from "@/components/plan/PlanShortlistEntry";

it("retains guest choices for sign-in and clears them when that account leaves", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState(null, "", "/plan?shortlist=1&comparison=pub-a%2Cpub-b");
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const render = () => root.render(<PlanShortlistEntry areas={[]}><p>Planner</p></PlanShortlistEntry>);
  try {
    await act(async () => render());
    expect(node.textContent).toContain("Vote form");
    state.user = { id: "account-a" };
    state.providerAuthState = "authenticated";
    state.accountRevision++;
    await act(async () => render());
    expect(node.textContent).toContain("Vote form");
    expect(window.location.search).toContain("comparison=");
    state.user = null;
    state.providerAuthState = "unresolved";
    await act(async () => render());
    expect(node.textContent).toContain("Vote form");
    expect(window.location.search).toContain("comparison=");
    state.user = { id: "account-b" };
    state.providerAuthState = "authenticated";
    state.accountRevision++;
    await act(async () => render());
    expect(node.textContent).toContain("Planner");
    expect(window.location.search).not.toContain("comparison=");
    await act(async () => render());
    window.history.pushState(null, "", "/plan?shortlist=1&comparison=pub-b%2Cpub-c");
    await act(async () => render());
    expect(node.textContent).toContain("Vote form");
    state.user = null;
    state.providerAuthState = "signed-out";
    state.accountRevision++;
    await act(async () => render());
    expect(node.textContent).toContain("Planner");
    expect(window.location.search).toBe("");
    await act(async () => render());
    window.history.pushState(null, "", "/plan?shortlist=1&comparison=pub-b%2Cpub-c");
    await act(async () => render());
    expect(node.textContent).toContain("Vote form");
  } finally {
    await act(async () => root.unmount());
    node.remove();
    state.user = null;
    state.providerAuthState = "signed-out";
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
  }
});
