// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useOpenToNewPeople } from "@/components/profile/useOpenToNewPeople";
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
it("waits for the private read and invalidates listings only after a successful save", async () => {
  let resolve!: (value: Response) => void;
  state.get.mockReturnValue(new Promise<Response>(done => { resolve = done; }));
  state.patch.mockResolvedValue(Response.json({ openToNewPeople: true }));
  const changed = vi.fn();
  window.addEventListener(OPEN_TO_NEW_PEOPLE_CHANGED, changed);
  try {
    await act(async () => root.render(createElement(OpenToNewPeoplePref)));
    expect(container.querySelector("button")?.disabled).toBe(true);
    await act(async () => resolve(Response.json({ openToNewPeople: false })));
    expect(container.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("false");
    expect(container.querySelector("button")?.textContent).toContain("Off");
    await act(async () => container.querySelector("button")!.click());
    expect(state.patch).toHaveBeenCalledWith("/api/account", expect.objectContaining({
      method: "PATCH", body: JSON.stringify({ openToNewPeople: true }),
    }), { requiresIdentity: true });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector("button")?.textContent).toContain("On");
  } finally { window.removeEventListener(OPEN_TO_NEW_PEOPLE_CHANGED, changed); }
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

function WelcomeProbe() {
  const enabled = useOpenToNewPeople(true);
  return <input aria-label="New faces welcome" type="checkbox" disabled={!enabled} />;
}
it("disables host welcome choices while consent is stale and across account changes", async () => {
  state.get.mockResolvedValueOnce(Response.json({ openToNewPeople: true }));
  await act(async () => root.render(createElement(WelcomeProbe)));
  expect(container.querySelector("input")?.disabled).toBe(false);
  let resolve!: (value: Response) => void;
  state.get.mockReturnValueOnce(new Promise<Response>(done => { resolve = done; }));
  await act(async () => window.dispatchEvent(new Event(OPEN_TO_NEW_PEOPLE_CHANGED)));
  expect(container.querySelector("input")?.disabled).toBe(true);
  state.get.mockResolvedValueOnce(Response.json({ openToNewPeople: false }));
  state.accountRevision++;
  await act(async () => root.render(createElement(WelcomeProbe)));
  await act(async () => resolve(Response.json({ openToNewPeople: true })));
  expect(container.querySelector("input")?.disabled).toBe(true);
  expect(state.patch).not.toHaveBeenCalled();
});
