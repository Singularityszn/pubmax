// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import OpenToNewPeoplePref from "@/components/profile/OpenToNewPeoplePref";
import { OPEN_TO_NEW_PEOPLE_CHANGED } from "@/lib/openToNewPeople";

const state = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), signal: new AbortController(), accountRevision: 1, providerAuthState: "authenticated" }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => state }));
vi.mock("@/lib/authedFetch", () => ({ authedFetch: state.get, authedActionFetch: state.patch }));
vi.mock("@/lib/authProviderRevision", () => ({ readProviderAccountSignal: () => state.signal.signal }));
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  state.signal = new AbortController();
  state.accountRevision = 1;
  state.providerAuthState = "authenticated";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
it("discards a save response after an account switch", async () => {
  state.get.mockResolvedValue(Response.json({ openToNewPeople: false }));
  let resolve!: (value: Response) => void;
  state.patch.mockReturnValue(new Promise<Response>(done => { resolve = done; }));
  const changed = vi.fn();
  window.addEventListener(OPEN_TO_NEW_PEOPLE_CHANGED, changed);
  try {
    await act(async () => root.render(createElement(OpenToNewPeoplePref)));
    await act(async () => container.querySelector("button")!.click());
    await act(async () => { state.signal.abort(); resolve(Response.json({ openToNewPeople: true })); });
    expect(changed).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("Open to new people is on.");
  } finally { window.removeEventListener(OPEN_TO_NEW_PEOPLE_CHANGED, changed); }
});
