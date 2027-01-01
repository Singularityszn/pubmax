// @vitest-environment jsdom

import { act, StrictMode, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlanMapNavigationProvider, usePlanMapHref, usePlanMapScope, useRegisterPlanMapRoute } from "@/components/nav/PlanMapNavigation";
import { clearPlanCapability, writePlanCapability } from "@/lib/planSessionCapability";
import type { PlanPrivacyPreviewDTO } from "@/lib/planPrivacy";
import PlanSummary from "@/components/plan/PlanSummary";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { buildCrawlMapHref } from "@/lib/crawlUrl";
import { resetPlanMemberReadsForTests } from "@/lib/planMemberRead";

const viewer = vi.hoisted(() => ({ pathname: "/plan/saved", auth: { identityResolved: true, providerAuthState: "signed-out", user: null as { id: string } | null } }));
vi.mock("next/navigation", () => ({ usePathname: () => viewer.pathname }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => viewer.auth }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => viewer.auth }));
vi.mock("@/components/plan/PlanRoute", () => ({ default: ({ stops }: { stops: { venueId: string }[] }) => <ol>{stops.map((stop) => <li key={stop.venueId}>{stop.venueId}</li>)}</ol> }));
vi.mock("@/components/plan/PlanCollaborationPanel", () => ({ default: () => null }));
vi.mock("@/components/round/RoundStarter", () => ({ default: () => null }));

let root: Root;
let host: HTMLDivElement;
let capturedScope = "";
function SavedRoute({ ids = ["third", "first", "second"], savedScope }: { ids?: string[]; savedScope?: string }) {
  const scope = usePlanMapScope("saved");
  useEffect(() => { capturedScope = scope; }, [scope]);
  useRegisterPlanMapRoute("saved", savedScope ?? scope, buildCrawlMapHref(ids));
  return null;
}
function MapLink() {
  return <a data-testid="map-link" href={usePlanMapHref("/map?city=london")}>Map</a>;
}
async function render({ show = true, scope, ids }: { show?: boolean; scope?: string; ids?: string[] } = {}) {
  await act(async () => root.render(<StrictMode><PlanMapNavigationProvider>{show && <SavedRoute ids={ids} savedScope={scope} />}<MapLink /></PlanMapNavigationProvider></StrictMode>));
}
const href = () => host.querySelector('[data-testid="map-link"]')?.getAttribute("href");
beforeEach(() => {
  resetPlanMemberReadsForTests();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  viewer.pathname = "/plan/saved";
  viewer.auth = { identityResolved: true, providerAuthState: "signed-out", user: null };
  localStorage.clear();
  sessionStorage.clear();
  writePlanCapability("saved", { token: "member", role: "host", collaborationAuthorized: true });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearPlanCapability("saved");
  resetPlanMemberReadsForTests();
  vi.unstubAllGlobals();
});

describe("saved plan Map navigation", () => {
  it("rejects stale member data when the capability changes or disappears", async () => {
    await render();
    const oldScope = capturedScope;
    await act(async () => writePlanCapability("saved", { token: "replacement", role: "host", collaborationAuthorized: false }));
    await render({ scope: oldScope });
    expect(href()).toBe("/map?city=london");
    await act(async () => clearPlanCapability("saved"));
    expect(href()).toBe("/map?city=london");
  });
});

const preview: PlanPrivacyPreviewDTO = { hostDisplayName: "Sam", areaName: "Soho", startLabel: "18:00", stopCount: 3, vibeLabel: null, accessibilitySummary: null, routeReady: true, visibility: "preview" as const };
function memberState(ids: string[]) {
  return { plan: { id: "saved", title: "Tonight", startTime: "2026-10-26T18:00:00.000Z", createdAt: "2026-10-26T08:00:00.000Z", routeRevision: 1 }, stops: ids.map((venueId, position) => ({ venueId, venueName: venueId, position })), crew: [], context: { nightArea: "soho", stopCount: 3 } };
}
const SESSION_URL = "/api/plans/saved/session";
const activeHost = () => Response.json({ active: true, role: "host", collaborationAuthorized: true });
async function renderSummary() {
  await act(async () => root.render(<PlanMapNavigationProvider><PlanSummary planId="saved" initialPreview={preview} /><MapLink /></PlanMapNavigationProvider>));
}

it("keeps unopened stops off the map until a guest reveals the route", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input) === SESSION_URL ? activeHost()
    : String(input).endsWith("/presentation")
      ? Response.json({ memberId: "guest-seat", canEdit: false, mysteryEnabled: true, routeRevision: 1 })
      : Response.json(memberState(["first", "next", "last"]))));
  await renderSummary();
  expect(href()).toBe("/map?city=london");
  const reveal = Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Show full route");
  expect(reveal).toBeDefined();
  await act(async () => reveal!.click());
  expect(href()).toBe("/map?mode=build&pubs=first%2Cnext%2Clast");
});

it("does not reuse a delayed previous account read for the next account", async () => {
  const reads: Array<(response: Response) => void> = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => String(input) === SESSION_URL
    ? Promise.resolve(activeHost())
    : String(input).endsWith("/presentation")
      ? Promise.resolve(Response.json({ memberId: "current", canEdit: true, mysteryEnabled: false, routeRevision: 1 }))
    : new Promise<Response>((resolve) => { reads.push(resolve); })));
  await renderSummary();
  const [resolveOld] = reads;
  await act(async () => setProviderIdentity("supabase", "delayed-next-account"));
  expect(reads.length).toBeGreaterThan(1);
  await act(async () => resolveOld!(Response.json(memberState(["old-a", "old-b", "old-c"]))));
  expect(href()).toBe("/map?city=london");
  await act(async () => { for (const resolve of reads.slice(1)) resolve(Response.json(memberState(["new-a", "new-b", "new-c"]))); });
  expect(href()).toBe("/map?mode=build&pubs=new-a%2Cnew-b%2Cnew-c");
});

describe("the member view across the session answer", () => {
  const route = () => host.querySelector("section.planSummary");
  async function signIn(userId: string | null) {
    await act(async () => {
      viewer.auth = { identityResolved: true, providerAuthState: userId ? "authenticated" : "signed-out", user: userId ? { id: userId } : null };
      setProviderIdentity("supabase", userId);
    });
  }

  it.each([["directly", []], ["through a sign-out", [null]]] as const)("mounts a fresh route when one account hands the device to another %s", async (_via, between) => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input) === SESSION_URL ? activeHost()
      : String(input).endsWith("/presentation") ? Response.json({ memberId: viewer.auth.user?.id, canEdit: true, mysteryEnabled: false, routeRevision: 1 })
      : String(input) === "/api/plans/saved"
        ? Response.json(memberState(viewer.auth.user?.id === "account-a" ? ["old-a", "old-b", "old-c"] : ["new-a", "new-b", "new-c"]))
        : Response.json({ error: "not_found" }, { status: 404 })));
    await signIn("account-a");
    await renderSummary();
    const accountARoute = route();
    expect(href()).toBe("/map?mode=build&pubs=old-a%2Cold-b%2Cold-c");
    for (const account of between) {
      await signIn(account);
      await renderSummary();
    }
    await signIn("account-b");
    await renderSummary();
    expect(accountARoute?.isConnected).toBe(false);
    expect(route()).not.toBeNull();
    expect(Array.from(host.querySelectorAll("li"), (item) => item.textContent)).toEqual(["new-a", "new-b", "new-c"]);
  });
});
