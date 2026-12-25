// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import CrawlsYouCanJoin from "@/app/crawls/CrawlsYouCanJoin";
import { useOutListings } from "@/components/out/useOutListings";
import type { OutResponse } from "@/lib/out/types";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";

const auth = vi.hoisted(() => ({
  accountRevision: 1,
  friendsLaunchEnabled: true,
  providerAuthState: "signed-out" as "signed-out" | "authenticated" | "unavailable" | "unresolved",
}));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("@/lib/useSocialFriendsLaunch", () => ({ useSocialFriendsLaunch: () => auth.friendsLaunchEnabled }));
vi.mock("@/lib/authedFetch", () => ({
  authedActionFetch: (url: string, init: RequestInit) => fetch(url, init),
}));

const crawl = {
  crewId: "50000000-0000-4000-8000-000000000001",
  title: "Friday in Camden",
  startTime: new Date(Date.now() + 86_400_000).toISOString(),
  hostHandle: "host",
  memberCount: 1,
  capacity: 4,
  meetingVenueId: "pub",
  meetingVenueName: "Camden Arms",
  description: "Friday night",
};
const out: OutResponse = {
  status: "ready",
  listingsStatus: "ready",
  events: [{
    id: "gig", title: "Evening music", placeName: "Camden Arms", kind: "music",
    startsAt: crawl.startTime, observedAt: new Date().toISOString(), confidence: "listed",
    source: { label: "Venue", url: "https://example.com/gig" },
  }],
  openPlans: [{
    crewId: crawl.crewId, title: crawl.title, startTime: crawl.startTime,
    stopVenueId: "pub", stopVenueName: "Camden Arms", hostHandle: "host", memberCount: 1, meetingPoint: null,
  }],
  openPlansStatus: "ready",
  attribution: [], observedAt: {}, providers: [], venueMatch: "ready",
};

function OutProbe() {
  const answer = useOutListings("tonight", "london", { shareCurrentNight: true });
  return createElement("div", { "data-pending": answer.pending, "data-failed": answer.failed },
    answer.body?.events.map((event) => createElement("p", { key: event.id }, event.title)),
    answer.body?.openPlans?.map((plan) => createElement("a", { key: plan.crewId }, plan.title)),
    createElement("span", { "data-plans-status": answer.body?.openPlansStatus }),
    createElement("button", { onClick: answer.retry }, "Retry"),
  );
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  auth.providerAuthState = "signed-out";
  auth.accountRevision = 1;
  auth.friendsLaunchEnabled = true;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  clearSurfaceCache();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(
    url.startsWith("/api/out?") ? out : { status: "ready", crawls: [crawl] },
  )));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  clearSurfaceCache();
  vi.unstubAllGlobals();
});

async function render(component: typeof OutProbe | typeof CrawlsYouCanJoin) {
  await act(async () => root.render(createElement(component)));
}

describe("discovery identity failures", () => {
  it("settles unavailable Out reads and retries with events but no unfiltered crawls", async () => {
    auth.providerAuthState = "unavailable";
    await render(OutProbe);
    expect(container.querySelector('[data-pending="false"][data-failed="false"]')).not.toBeNull();
    expect(container.textContent).toContain("Evening music");
    expect(container.textContent).not.toContain(crawl.title);
    expect(container.querySelector('[data-plans-status="degraded"]')).not.toBeNull();
    await act(async () => container.querySelector("button")!.click());
    expect(container.querySelector('[data-pending="false"]')).not.toBeNull();
    expect(container.textContent).toContain("Evening music");
    expect(container.textContent).not.toContain(crawl.title);
  });

  it("keeps signed-out Out listings and hides a cached crawl when identity becomes unavailable", async () => {
    await render(OutProbe);
    expect(container.textContent).toContain("Evening music");
    expect(container.textContent).toContain(crawl.title);
    auth.providerAuthState = "unavailable";
    auth.accountRevision++;
    await render(OutProbe);
    expect(container.textContent).toContain("Evening music");
    expect(container.textContent).not.toContain(crawl.title);
    expect(container.querySelector('[data-pending="false"]')).not.toBeNull();
  });

  it("settles unavailable Crawls without a public read, then recovers after sign-out", async () => {
    auth.providerAuthState = "unavailable";
    await render(CrawlsYouCanJoin);
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    auth.providerAuthState = "signed-out";
    auth.accountRevision++;
    await render(CrawlsYouCanJoin);
    expect(container.querySelector("a")?.textContent).toBe("View crawl");
    expect(container.textContent).toContain(crawl.title);
  });

  it("keeps the crawl lane hidden when identity fails before Social launches", async () => {
    auth.providerAuthState = "unavailable";
    auth.friendsLaunchEnabled = false;
    await render(CrawlsYouCanJoin);
    expect(container.childElementCount).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("removes authenticated crawl listings immediately after identity becomes unavailable", async () => {
    auth.providerAuthState = "authenticated";
    await render(CrawlsYouCanJoin);
    expect(container.textContent).toContain(crawl.title);
    auth.providerAuthState = "unavailable";
    auth.accountRevision++;
    await render(CrawlsYouCanJoin);
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(container.querySelector('[role="status"]')).not.toBeNull();
  });
});
