// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authedActionFetch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch,
  authedFetch: vi.fn(),
}));
// Signed in by default, so the save reaches the server and its 401 is the reply.
const signedIn = {
  user: { id: "user-1" },
  contributionAuth: { userId: "user-1" },
  invalidateContributionAuth: () => {},
};
const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => auth.current }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => auth.current }));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => "[sign-in control]" }));

import SaveForNightButton from "@/components/wanted/SaveForNightButton";

// One prompt at a time on the venue sheet: the list picker, the save-for-a-night
// reply and the check-in reply took turns at nothing and stacked. Each control
// now yields its prompt when a sibling owns the slot, and a save with no handle
// says it lives on this device rather than reading like a synced save.

let container: HTMLDivElement;
let root: Root;

async function flush(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  auth.current = signedIn;
  authedActionFetch.mockReset().mockResolvedValue(
    Response.json({ status: "sign_in_required" }, { status: 401 }),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function renderNight(active: boolean, onActivate?: () => void): Promise<void> {
  return act(async () => {
    root.render(
      createElement(SaveForNightButton, {
        venueId: "venue-1",
        venueName: "The Lamb",
        active,
        onActivate,
      }),
    );
  });
}

describe("SaveForNightButton prompt slot", () => {
  it("explains a session failure and lets the viewer retry the save", async () => {
    auth.current = {
      user: null,
      identityResolved: false,
      handle: null,
      providerAuthState: "unresolved",
    };
    authedActionFetch.mockRejectedValueOnce(new Error("Still waking your session. Try again."));
    await renderNight(true);
    await act(async () => {
      container.querySelector<HTMLButtonElement>(".wantedSaveBtn")!.click();
    });
    await flush();
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "Could not save. Check your connection and try again.",
    );
    expect(container.textContent).not.toContain("[sign-in control]");
    const retry = Array.from(container.querySelectorAll("button"))
      .find((button) => button.textContent === "Try again");
    expect(retry).toBeDefined();

    auth.current = { ...signedIn, identityResolved: true, handle: "mia" };
    authedActionFetch.mockResolvedValueOnce(Response.json({ wanted: { venueKind: "curated" } }));
    await renderNight(true);
    await act(async () => retry!.click());
    await flush();
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Saved for a night.");
    expect(container.textContent).not.toContain("Try again");
  });
});
