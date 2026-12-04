// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: false }),
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) =>
    createElement("a", { href, ...props }, children),
}));

// SocialPageClient's view switcher renders IntentLink, which calls useRouter
// to warm the destination on intent. renderToStaticMarkup has no app router,
// so the hook needs a stand-in here the way the other client-render suites do.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: () => Promise.resolve() }),
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ identityResolved: true, user: null }),
}));

vi.mock("@/components/nav/SiteNav", () => ({
  default: () => createElement("nav", null, "Navigation"),
}));

vi.mock("@/app/discover/DiscoverPageClient", () => ({
  DiscoverBody: () => createElement("div", null, "Discover body"),
}));

vi.mock("@/components/profile/HandleAvatar", () => ({
  default: () => null,
}));

vi.mock("@/components/social/CrewsPanel", () => ({
  default: () => createElement("div", null, "Crews panel"),
}));

vi.mock("@/components/social/CreatorListsLane", () => ({
  default: () => createElement("div", null, "Creator lists"),
}));

vi.mock("@/components/social/FindYourLot", () => ({
  default: () => createElement("div", null, "Find your lot"),
}));

vi.mock("@/components/social/PeopleDirectory", () => ({
  default: () => createElement("div", null, "People directory"),
}));

vi.mock("@/components/social/StarterPacks", () => ({
  default: () => createElement("div", null, "Starter packs"),
}));

vi.mock("@/components/social/SocialViewerState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/social/SocialViewerState")>()),
  SocialViewerState: () => createElement("div", null, "Viewer state"),
}));

vi.mock("@/lib/authedFetch", () => ({
  authedFetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
  authedActionFetch: vi.fn(),
}));

vi.mock("@/lib/deviceAccountIdentity", () => ({
  subscribeDeviceIdentity: () => () => {},
}));

import SocialPageClient from "@/app/social/SocialPageClient";

const postsState = {
  valid: true as const,
  tab: "posts" as const,
  feed: "following" as const,
  area: null,
};

const discoverState = {
  valid: true as const,
  tab: "discover" as const,
  feed: null,
  area: null,
};

function renderRollback(initialState: typeof postsState | typeof discoverState): string {
  return renderToStaticMarkup(
    createElement(SocialPageClient, {
      initialState,
      rivalry: [],
      heritageCrawls: [],
      friendsLaunchEnabled: false,
    }),
  );
}

describe("Social emergency rollback rendering", () => {
  it("shows the preview for posts", () => {
    const html = renderRollback(postsState);

    expect(html).toContain(
      "Social preview is invite-only for now. It opens more widely soon.",
    );
    expect(html).not.toContain("Sign in to use Social.");
    expect(html).not.toContain("Discover body");
    expect(html).not.toContain("socialDiscoverBody");
    expect(html).not.toContain("Starter packs");
    expect(html).not.toContain("Find your lot");
    expect(html).not.toContain("Crews panel");
  });

  it("shows public discovery when Social is rolled back", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(createElement(SocialPageClient, {
        initialState: discoverState, rivalry: [], heritageCrawls: [], friendsLaunchEnabled: false,
      })); });
      await vi.waitFor(() => expect(container.textContent).toContain("Discover body"));
      expect(container.textContent).not.toContain("Social preview is invite-only for now.");
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it.each([postsState, discoverState])(
    "paints no primary action into the preview wall for %s",
    (initialState) => {
      const html = renderRollback(initialState);
      const primary = html.match(/data-primary-action=""><a href="([^"]+)"[^>]*>([^<]+)</);
      expect(primary, "the rollback still paints one primary action").not.toBeNull();
      expect(primary?.[1], "the rollback primary is not a link back to /social").not.toMatch(
        /^\/social/,
      );
      expect(primary?.[1]).toBe("/map");
      expect(primary?.[2]).toBe("Open the map");
    },
  );
});
