// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// An account that has not claimed a handle has no Wanted list and no diary to
// open. Their reads answer the gate as data at 200, and each surface puts the
// door where its list would be: the sentence, and the way through. It used to
// say "Could not load Wanted places right now" and "We couldn't open your diary
// just now", with nothing to press.

const auth = vi.hoisted(() => ({
  current: {
    accountRevision: 0,
    supabaseAuthState: "authenticated",
    user: { id: "user-1" },
    getCurrentUserId: () => "user-1",
  },
}));
const authedFetch = vi.hoisted(() => vi.fn());
const authedActionFetch = vi.hoisted(() => vi.fn());

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => auth.current }));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({
    phase: "signed-in",
    signedIn: true,
    signedOut: false,
    unresolved: false,
  }),
}));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
vi.mock("@/lib/authedFetch", () => ({ authedFetch, authedActionFetch }));
vi.mock("@/lib/venueMapUrl", () => ({ venueMapUrl: (id: string) => `/map/${id}` }));
vi.mock("@/components/wanted/WantedPromotionControl", () => ({ default: () => null }));

import DiaryList from "@/components/diary/DiaryList";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
import WantedListBody from "@/components/wanted/WantedListBody";
import { setProviderIdentity } from "@/lib/authProviderRevision";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const gated = (status: string, error: string) =>
  new Response(JSON.stringify({ status, error }), { status: 200 });

beforeEach(() => {
  setProviderIdentity("supabase", "user-1");
  authedFetch.mockReset();
  authedActionFetch.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

describe("Wanted list behind the handle gate", () => {
  it("points an account with no handle at the claim door", async () => {
    authedFetch.mockResolvedValue(
      gated("onboarding_required", "Choose a public handle before contributing."),
    );

    await act(async () => {
      root.render(createElement(WantedListBody));
    });
    await settle();

    expect(container.textContent).toContain("Choose a handle to keep a list of pubs to try.");
    expect(container.querySelector("a")?.textContent).toBe("Choose a handle");
  });
});

describe("Diary list behind the handle gate", () => {
  it("shows the claim door instead of a load failure", async () => {
    authedFetch.mockResolvedValue(
      gated("onboarding_required", "Choose a public handle before contributing."),
    );

    await act(async () => {
      root.render(createElement(DiaryList));
    });
    await settle();

    expect(container.textContent).toContain("Choose a handle to keep a diary.");
    expect(container.textContent).not.toContain("We couldn't open your diary");
  });
});
