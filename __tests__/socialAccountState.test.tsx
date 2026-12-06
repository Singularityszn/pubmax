import { randomUUID } from "node:crypto";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AUTH_READ_COOKIE, mintAuthReadCredential } from "@/lib/authReadCredential.server";
import { AUTH_RESUME_COOKIE } from "@/lib/authSessionResume";
import {
  __resetMemoryProfileWithdrawals,
  __setMemoryAuthUserBanned,
  __setMemoryProfileWithdrawn,
} from "@/lib/accountPublicAccess.server";
import { __resetMemoryProfiles, __seedMemoryOwnedProfile, profileStore } from "@/lib/profileStore";

const request = vi.hoisted(() => ({ cookie: "" }));
const loads = vi.hoisted(() => ({
  pricedVenues: vi.fn(async () => []),
  whatsOn: vi.fn(),
  out: vi.fn(),
  rivalry: vi.fn(async () => []),
  heritage: vi.fn(async () => []),
  alternatives: vi.fn(async () => undefined),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(request.cookie ? { cookie: request.cookie } : {}),
}));
vi.mock("@/lib/venuePriceIndex", () => ({ getPricedVenues: loads.pricedVenues }));
vi.mock("@/lib/todayListings.server", () => ({
  loadTodayWhatsOnAnswer: loads.whatsOn,
  loadTodayOutAnswer: loads.out,
}));
vi.mock("@/lib/cityRivalry", () => ({ buildCityRivalrySnapshot: loads.rivalry }));
vi.mock("@/lib/heritageCrawls", () => ({ loadHeritageCrawls: loads.heritage }));
vi.mock("@/lib/socialAlternatives.server", () => ({ loadSocialAlternatives: loads.alternatives }));

import SocialAccountGate from "@/components/social/SocialAccountGate";
import SocialPage from "@/app/social/page";
import SocialPageClient from "@/app/social/SocialPageClient";
import TodayPage from "@/app/today/page";
import TonightPage from "@/app/tonight/page";
import { readSocialAccountState } from "@/lib/socialAccountState.server";
import ActivityPage from "@/app/activity/page";
import MessagesInboxPage from "@/app/messages/page";
import MessageThreadPage from "@/app/messages/[id]/page";
import MatesBoardPage from "@/app/social/leaderboard/page";
import LeaguesPage from "@/app/social/leagues/page";
import LeaguePage from "@/app/social/leagues/[id]/page";
import JoinLeaguePage from "@/app/social/leagues/join/[code]/page";
import ProfilePeoplePage from "@/app/u/[handle]/people/[relation]/page";

const USER_ID = "00000000-0000-4000-8000-0000000000a1";

function signedInCookie(userId = USER_ID): string {
  return `${AUTH_READ_COOKIE}=${encodeURIComponent(mintAuthReadCredential(userId)!)}; ${AUTH_RESUME_COOKIE}=resume`;
}

function gate(element: unknown): ReactElement<{ server?: string; children?: unknown; returnTo?: string }> {
  expect(isValidElement(element)).toBe(true);
  const gated = element as ReactElement<{ server?: string; children?: unknown; returnTo?: string }>;
  expect(gated.type).toBe(SocialAccountGate);
  return gated;
}

beforeEach(() => {
  request.cookie = "";
  __resetMemoryProfiles();
  __resetMemoryProfileWithdrawals();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the server's account answer for Tonight and Social", () => {
  it("calls a browser with no session cookie signed out", async () => {
    expect(await readSocialAccountState()).toBe("signed_out");
  });

  it("rejects a fabricated resume cookie", async () => {
    request.cookie = `${AUTH_RESUME_COOKIE}=resume`;
    expect(await readSocialAccountState()).toBe("signed_out");
  });

  it("refuses a read credential the server did not sign", async () => {
    const [claims] = mintAuthReadCredential(USER_ID)!.split(".");
    request.cookie = `${AUTH_READ_COOKIE}=${claims}.forged`;
    expect(await readSocialAccountState()).toBe("signed_out");
  });

  it("asks a verified account without a claimed handle to create one", async () => {
    request.cookie = signedInCookie();
    expect(await readSocialAccountState()).toBe("needs_handle");
  });

  it("lets a verified account in only through the handle it owns", async () => {
    __seedMemoryOwnedProfile("karan", "someone-else");
    request.cookie = signedInCookie();
    expect(await readSocialAccountState()).toBe("needs_handle");

    __seedMemoryOwnedProfile("karan2", USER_ID);
    expect(await readSocialAccountState()).toBe("ready");
  });

  it("seeds the browser fixture only in the isolated keyless test environment", async () => {
    vi.stubEnv("PUBMAX_E2E_KEYLESS", "1");
    vi.stubEnv("PUBMAX_E2E_SOCIAL_FIXTURE", "1");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://pubmaxx-e2e.supabase.co");
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("VERCEL", "");
    request.cookie = signedInCookie();
    expect(await readSocialAccountState()).toBe("ready");
    request.cookie = signedInCookie("00000000-0000-4000-8000-0000000000b2");
    expect(await readSocialAccountState()).toBe("ready");
  });

  it.each([
    ["PUBMAX_E2E_SOCIAL_FIXTURE", "0"],
    ["PUBMAX_E2E_KEYLESS", "0"],
    ["NEXT_PUBLIC_SUPABASE_URL", "https://production.supabase.co"],
    ["SUPABASE_URL", "https://production.supabase.co"],
    ["SUPABASE_SERVICE_ROLE_KEY", "service-key"],
    ["VERCEL_ENV", "production"],
    ["VERCEL", "1"],
  ])("does not seed the browser profile when %s is %s", async (key, value) => {
    vi.stubEnv("PUBMAX_E2E_KEYLESS", "1");
    vi.stubEnv("PUBMAX_E2E_SOCIAL_FIXTURE", "1");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://pubmaxx-e2e.supabase.co");
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv(key, value);
    request.cookie = signedInCookie();
    expect(await readSocialAccountState()).not.toBe("ready");
  });

  it("only reads an isolated claim fixture in the keyless test environment", async () => {
    const directory = mkdtempSync(join(tmpdir(), "pubmax-claim-test-"));
    const userId = randomUUID();
    const handle = `night_${userId.slice(0, 8)}`;
    const fixture = join(directory, userId);
    try {
      writeFileSync(fixture, handle);
      vi.stubEnv("PUBMAX_E2E_KEYLESS", "1");
      vi.stubEnv("PUBMAX_E2E_SOCIAL_FIXTURE", "1");
      vi.stubEnv("PUBMAX_E2E_SOCIAL_PROFILE_DIR", directory);
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://pubmaxx-e2e.supabase.co");
      vi.stubEnv("SUPABASE_URL", "");
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
      vi.stubEnv("VERCEL_ENV", "");
      vi.stubEnv("VERCEL", "");
      request.cookie = signedInCookie(userId);
      expect(await readSocialAccountState()).toBe("ready");
      __resetMemoryProfiles();
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://production.supabase.co");
      expect(await readSocialAccountState()).toBe("needs_handle");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://pubmaxx-e2e.supabase.co");
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "production-key");
      expect(await readSocialAccountState()).toBe("needs_handle");
    } finally {
      unlinkSync(fixture);
      rmdirSync(directory);
    }
  });

  it.each([
    ["suspended from Social", (profileId: string) => __setMemoryProfileWithdrawn(profileId, true)],
    ["banned", () => __setMemoryAuthUserBanned(USER_ID, true)],
  ])("keeps an account %s out, though it owns a handle", async (_, withdraw) => {
    withdraw(__seedMemoryOwnedProfile("karan", USER_ID).id);
    request.cookie = signedInCookie();
    expect(await readSocialAccountState()).toBe("suspended");
  });

  it("never lets a deleted profile in", async () => {
    const owned = __seedMemoryOwnedProfile("karan", USER_ID);
    vi.spyOn(profileStore(), "getByUserId").mockResolvedValue({ ...owned, tombstonedAt: new Date().toISOString() });
    request.cookie = signedInCookie();
    expect(await readSocialAccountState()).toBe("signed_out");
  });

  it("says it could not check when the profile read fails", async () => {
    request.cookie = signedInCookie();
    vi.spyOn(profileStore(), "getByUserId").mockRejectedValue(new Error("storage down"));
    expect(await readSocialAccountState()).toBe("unavailable");
  });
});

describe("the account-only pages", () => {
  it("keeps valid Tonight selections at the account gate", async () => {
    const page = gate(await TonightPage({ searchParams: Promise.resolve({ day: "weekend", occasion: "coffee", mode: "last-orders", next: "https://evil.test" }) }));
    expect(page.props.returnTo).toBe("/tonight?day=weekend&occasion=coffee&mode=last-orders");
  });
  it.each(["social", "today", "tonight"])("withholds %s from a fabricated resume cookie", async (surface) => {
    request.cookie = `${AUTH_RESUME_COOKIE}=fabricated`;
    const result = surface === "today" ? await TodayPage()
      : surface === "tonight" ? await TonightPage()
      : await SocialPage({ searchParams: Promise.resolve({}) });
    const page = gate(result);

    expect(page.props.server).toBe("signed_out");
    expect(page.props.children).toBeUndefined();
    expect(loads.pricedVenues).not.toHaveBeenCalled();
    expect(loads.whatsOn).not.toHaveBeenCalled();
    expect(loads.out).not.toHaveBeenCalled();
    expect(loads.rivalry).not.toHaveBeenCalled();
    expect(loads.heritage).not.toHaveBeenCalled();
    expect(loads.alternatives).not.toHaveBeenCalled();
  });

  it("sends a signed-out visitor the Tonight gate without reading tonight's listings", async () => {
    const page = gate(await TonightPage());

    expect(page.props.server).toBe("signed_out");
    expect(page.props.children).toBeUndefined();
    expect(loads.pricedVenues).not.toHaveBeenCalled();
    expect(loads.whatsOn).not.toHaveBeenCalled();
    expect(loads.out).not.toHaveBeenCalled();
  });

  it("sends a visitor without a handle the Tonight gate without reading tonight's listings", async () => {
    request.cookie = signedInCookie();
    const page = gate(await TonightPage());

    expect(page.props.server).toBe("needs_handle");
    expect(page.props.children).toBeUndefined();
    expect(loads.whatsOn).not.toHaveBeenCalled();
  });

  it.each([
    ["signed out", "", "signed_out"],
    ["without a handle", "claimed-cookie", "needs_handle"],
  ])("sends a visitor %s the daytime Tonight gate without reading the day's prices", async (_, cookie, state) => {
    if (cookie) request.cookie = signedInCookie();
    const page = gate(await TodayPage());

    expect(page.props.server).toBe(state);
    expect(page.props.children).toBeUndefined();
    expect(loads.pricedVenues).not.toHaveBeenCalled();
  });

  const GATED_SOCIAL_PAGES: ReadonlyArray<[string, () => unknown]> = [
    ["/activity", () => ActivityPage()],
    ["/messages", () => MessagesInboxPage()],
    ["/messages/[id]", () => MessageThreadPage({ params: Promise.resolve({ id: "thread-1" }) })],
    ["/social/leaderboard", () => MatesBoardPage({ searchParams: Promise.resolve({}) } as Parameters<typeof MatesBoardPage>[0])],
    ["/social/leagues", () => LeaguesPage()],
    ["/social/leagues/[id]", () => LeaguePage({ params: Promise.resolve({ id: "league-1" }) })],
    ["/social/leagues/join/[code]", () => JoinLeaguePage({ params: Promise.resolve({ code: "ABCD2345" }) })],
    ["/u/[handle]/people/[relation]", () => ProfilePeoplePage({ params: Promise.resolve({ handle: "karan", relation: "followers" }) })],
  ];

  it.each(GATED_SOCIAL_PAGES)("sends a signed-out visitor %s's sign-in wall in the first response", async (_, render) => {
    const page = gate(await render());

    expect(page.props.server).toBe("signed_out");
    expect(page.props.children).toBeUndefined();
  });

  it.each(GATED_SOCIAL_PAGES)("sends a claimed account %s in the first response", async (_, render) => {
    __seedMemoryOwnedProfile("karan", USER_ID);
    request.cookie = signedInCookie();
    const page = gate(await render());

    expect(page.props.server).toBe("ready");
    expect(page.props.children).toBeDefined();
  });

  it("sends a signed-out visitor the Social gate without loading it", async () => {
    const page = gate(await SocialPage({ searchParams: Promise.resolve({}) }));

    expect(page.props.server).toBe("signed_out");
    expect(page.props.children).toBeUndefined();
    expect(loads.rivalry).not.toHaveBeenCalled();
    expect(loads.heritage).not.toHaveBeenCalled();
    expect(loads.alternatives).not.toHaveBeenCalled();
  });

  it("renders Social Discover for a claimed account with no browser check first", async () => {
    __seedMemoryOwnedProfile("karan", USER_ID);
    request.cookie = signedInCookie();
    const page = await SocialPage({ searchParams: Promise.resolve({ tab: "discover" }) });

    expect(isValidElement(page)).toBe(true);
    expect((page as ReactElement).type).toBe(SocialPageClient);
    expect(loads.rivalry).toHaveBeenCalledOnce();
  });

  it("keeps the emergency rollback page open without reading the session", async () => {
    vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");
    const page = await SocialPage({ searchParams: Promise.resolve({}) });

    expect(isValidElement(page)).toBe(true);
    expect((page as ReactElement).type).toBe(SocialPageClient);
  });
});
