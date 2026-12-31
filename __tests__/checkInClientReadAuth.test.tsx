// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const identity = vi.hoisted(() => ({
  user: { id: "account-a" }, handle: "ben", accountRevision: 0, identityResolved: true,
}));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => identity }));
vi.mock("@/lib/authClient", () => ({ getAccessToken: async () => "verified-reader-token" }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({
  accountRevision: 0,
  user: { id: "account-a" },
  contributionAuth: { userId: "account-a", accessToken: "verified-reader-token" },
  identityResolved: true,
  identityUnavailable: false,
  invalidateContributionAuth: vi.fn(),
}) }));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
vi.mock("@/lib/nativeHaptics", () => ({ haptic: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/useSocialFriendsLaunch", () => ({ useSocialFriendsLaunch: () => true }));

import { FriendAvailability, FriendsFreeTonight } from "@/components/profile/FriendsFreeTonight";
import { londonDayKey } from "@/lib/londonHour";
import { nextLondonMidnight } from "@/lib/dealSchedule";
import OutTonightBoard from "@/components/profile/OutTonightBoard";
import OutTonightCrewLine from "@/components/profile/OutTonightCrewLine";
import OutTonightToggle from "@/components/profile/OutTonightToggle";
import { publishAuthActionState } from "@/lib/authedFetch";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(identity, { user: { id: "account-a" }, handle: "ben", accountRevision: 0 });
  publishAuthActionState({ status: "signed-in", identityResolved: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  // GET /api/check-ins permits private rows only for a bearer-authenticated
  // reader. An anonymous 200 is intentionally empty, even with ?viewer=.
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const authorised = new Headers(init?.headers).get("authorization") === "Bearer verified-reader-token";
    const checkIn = {
      handle: "alice",
      areaSlug: "piccadilly-soho",
      note: "Meeting the crew",
      createdAt: new Date().toISOString(),
    };
    return String(input) === "/api/check-ins?mine=1"
      ? Response.json({ mine: authorised ? checkIn : null })
      : Response.json({ checkIns: authorised ? [checkIn] : [] });
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("private check-in client reads", () => {
  it("restores the signed-in owner's active mark instead of offering to turn it on again", async () => {
    await act(async () => root.render(createElement(OutTonightToggle, { handle: "alice" })));
    expect(container.querySelector(".beaconOnLine")?.textContent).toContain("You're out tonight");
    expect(container.textContent).not.toContain("I'm out tonight");
  });

  it("does not offer Turn on when owned status is unknown", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ retryable: true }, { status: 503 }));
    await act(async () => root.render(createElement(OutTonightToggle, { handle: "alice" })));
    expect(container.querySelector(".beaconButton")).toBeNull();
    expect(container.textContent).not.toContain("I'm out tonight");
  });

  it("shows the verified reader's friend board rather than a false empty state", async () => {
    await act(async () => root.render(createElement(OutTonightBoard, { viewerHandle: "ben" })));
    expect(container.querySelector('a[href="/u/alice"]')).not.toBeNull();
    expect(container.textContent).toContain("Meeting the crew");
  });

  it("counts only friends who shared the date shown in Social", async () => {
    const today = londonDayKey(Date.now());
    const tomorrow = londonDayKey(nextLondonMidnight(Date.now()));
    const friends = [{ handle: "amy", free: { days: [today] } }, { handle: "liz", free: { days: [tomorrow] } }];
    vi.stubGlobal("fetch", async () => Response.json({ status: "ready", viewer: "ben", today, mine: null, friends }));
    await act(async () => root.render(createElement(FriendAvailability, { viewerHandle: "ben" })));
    expect(container.textContent).toContain("@amy is free tonight");
    expect(container.textContent).not.toContain("Plan together");
  });

  it("removes the match at London midnight and ignores the previous account's late reply", async () => {
    vi.useFakeTimers({ now: new Date("2027-03-26T23:59:59.000Z") });
    const dates = { days: ["2027-03-26", "2027-03-27", "2027-03-28"], areaSlug: null, revision: "first" };
    const board = {
      status: "ready", viewer: "ben", today: dates.days[0],
      mine: { ...dates, audience: ["amy"] }, friends: [{ handle: "amy", free: dates }],
    };
    let finish!: (reply: Response) => void;
    const late = new Promise<Response>(resolve => { finish = resolve; });
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(board)).mockReturnValueOnce(late)
      .mockResolvedValue(Response.json({ status: "off" }));
    vi.stubGlobal("fetch", fetch);
    const render = () => act(async () => root.render(createElement(FriendsFreeTonight)));
    await render();
    expect(container.textContent).toContain("Plan together");
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(container.textContent).toBe("");
    expect(fetch).toHaveBeenCalledTimes(2);
    Object.assign(identity, { user: { id: "account-b" }, handle: "bea", accountRevision: 1 });
    await render();
    await act(async () => finish(Response.json({ ...board, today: "2027-03-27" })));
    expect(container.textContent).toBe("");
  });

  it("shows a friend's current mark on their profile", async () => {
    await act(async () => root.render(createElement(OutTonightCrewLine, { ownerHandle: "alice", viewerHandle: "ben" })));
    expect(container.textContent).toContain("Piccadilly & Soho");
  });
});
