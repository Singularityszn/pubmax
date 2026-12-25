// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

const { getSession, viewer } = vi.hoisted(() => ({
  getSession: vi.fn(), viewer: { signedIn: true, identityResolved: true },
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getSession } }),
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({ signedIn: viewer.signedIn, signedOut: !viewer.signedIn, unresolved: false }),
}));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({ identityResolved: viewer.identityResolved }),
}));

import MatesPricesLine from "@/components/map/MatesPricesLine";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { publishAuthActionState } from "@/lib/authedFetch";
import { ensureSupabaseBrowser } from "@/lib/authClient";

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
  getSession.mockReset();
  await ensureSupabaseBrowser();
  viewer.signedIn = true;
  viewer.identityResolved = true;
  setProviderIdentity("clerk", null);
  publishAuthActionState({ status: "signed-in", identityResolved: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

it("leaves mates prices empty when the SDK never supplies the current account's token", async () => {
  setProviderIdentity("supabase", "account-b");
  getSession.mockResolvedValue({ data: { session: { user: { id: "account-a" }, access_token: "previous-token" } } });
  const fetchSpy = vi.fn(async () => Response.json({ prices: [] }));
  vi.stubGlobal("fetch", fetchSpy);

  await act(async () => root.render(createElement(MatesPricesLine, { venueId: "venue-harp" })));
  await act(async () => vi.advanceTimersByTimeAsync(2_000));

  expect(fetchSpy).not.toHaveBeenCalled();
  expect(host.textContent).toBe("");
});
