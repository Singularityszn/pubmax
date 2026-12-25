// What the new surfaces render, and what they refuse to render.
//
// Three separate promises are pinned here:
//  1. Crews are behind the Social gate. With PUBMAX_SOCIAL_FRIENDS_LAUNCH off,
//     nothing user-reachable about a crew may exist on any page.
//  2. The follow control says where a friendship stands, so "Mates" and
//     "Following" are never the same pixels.
//  3. A profile statistic is a way in, not a number in a box.

// @vitest-environment jsdom

import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  identityResolved: false,
  accountRevision: 1,
  user: null as { id: string } | null,
}));
const transport = vi.hoisted(() => ({ action: vi.fn(), identity: vi.fn() }));

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("@/lib/authedFetch", () => ({
  authedFetch: transport.action,
  authedActionFetch: transport.action,
}));
vi.mock("@/lib/currentIdentityRead", () => ({ readAuthedIdentity: transport.identity }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/lib/useSocialFriendsLaunch", () => ({ useSocialFriendsLaunch: () => true }));

import CrewsPanel from "@/components/social/CrewsPanel";
import FollowButton from "@/components/profile/FollowButton";
import { usePassportRead, type PassportOverlapRead } from "@/components/profile/PassportData";

import CrewDetailClient from "@/app/social/crews/[crewId]/CrewDetailClient";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  auth.identityResolved = false;
  auth.user = null;
  transport.action.mockReset();
  transport.identity.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function mount(element: ReactElement): Promise<void> {
  await act(async () => { root.render(element); });
}

describe("crews stay behind the Social gate", () => {
  it("waits for live identity before reading access or crews", async () => {
    auth.user = { id: "account-a" };
    await mount(createElement(CrewsPanel, { resolveAccess: true }));
    expect(host.querySelector('[role="status"]')?.getAttribute("aria-label")).toBe("Loading your crews");
    expect(host.querySelector('[role="status"]')?.getAttribute("aria-busy")).toBe("true");
    expect(host.textContent).not.toContain("Try again");
    expect(transport.action).not.toHaveBeenCalled();
  });

  it("offers signed-out readers sign-in without reading protected data", async () => {
    auth.identityResolved = true;
    await mount(createElement(CrewsPanel, { resolveAccess: true }));
    expect(host.querySelector("a")?.textContent).toBe("Sign in");
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/login?mode=signin&from=%2Fsocial");
    expect(host.querySelector("button")).toBeNull();
    expect(transport.action).not.toHaveBeenCalled();
  });

  it.each(["preview", "refused"])("hides crews when Social answers %s", async (state) => {
    auth.identityResolved = true;
    auth.user = { id: "account-a" };
    transport.action.mockResolvedValue(Response.json({ state }, { status: state === "refused" ? 403 : 200 }));
    await mount(createElement(CrewsPanel, { resolveAccess: true }));
    expect(host.textContent).toBe("");
    expect(transport.action.mock.calls.map(([url]) => url)).toEqual(["/api/social/access"]);
  });

  it("holds the crew detail read until identity resolves and preserves a refusal", async () => {
    transport.action.mockResolvedValue(Response.json({}, { status: 403 }));
    const detail = () => createElement(CrewDetailClient, { crewId: "50000000-0000-4000-8000-000000000001", invitationId: null });
    await mount(detail());
    expect(transport.action).not.toHaveBeenCalled();
    auth.identityResolved = true;
    await mount(detail());
    expect(transport.action).toHaveBeenCalled();
    expect(host.textContent).not.toContain("Who is in");
    expect(host.textContent).not.toContain("Leave this crew");
  });
});

describe("the follow control says where the friendship stands", () => {
  it("withdraws the shared list on confirmed unfollow and rejects a late read after following back", async () => {
    auth.identityResolved = true;
    auth.user = { id: "viewer" };
    function Profile() {
      const overlap = usePassportRead<PassportOverlapRead>("overlap", "sam");
      return createElement("div", null,
        createElement(FollowButton, { targetHandle: "sam", followerHandle: "alice", initialFollowing: true, followsViewer: true }),
        createElement("output", null, overlap.body?.wantToTry[0]?.venueName),
      );
    }
    const shared = (venueName: string) => Response.json({ topFive: [], wantToTry: [{ venueId: "venue-1", venueName }] });
    let finish!: (response: Response) => void;
    const late = new Promise<Response>((resolve) => { finish = resolve; });
    const reads = vi.fn().mockResolvedValueOnce(shared("Ship Inn")).mockReturnValueOnce(late).mockResolvedValueOnce(shared("The Bell"));
    transport.action.mockImplementation((url: string, init: RequestInit) => url.endsWith("/overlap") ? reads()
      : Promise.resolve(Response.json({ following: JSON.parse(String(init.body)).action === "follow" })));
    await mount(createElement(Profile));
    const toggle = () => act(async () => host.querySelector("button")!.click());
    const sharedPub = () => host.querySelector("output")!.textContent;
    expect(sharedPub()).toBe("Ship Inn");
    await toggle();
    expect(sharedPub()).toBe("");
    expect(reads).toHaveBeenCalledTimes(1);
    await toggle();
    expect(reads).toHaveBeenCalledTimes(2);
    await toggle();
    await toggle();
    expect(sharedPub()).toBe("The Bell");
    await act(async () => finish(shared("Ship Inn")));
    expect(sharedPub()).toBe("The Bell");
    expect(reads).toHaveBeenCalledTimes(3);
  });
});
