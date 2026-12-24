import { randomUUID } from "node:crypto";
import { mkdtempSync, promises as fs, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AUTH_READ_COOKIE, mintAuthReadCredential } from "@/lib/authReadCredential.server";
import { AUTH_RESUME_COOKIE } from "@/lib/authSessionResume";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import {
  __resetMemoryProfileWithdrawals,
  __setMemoryAuthUserBanned,
  __setMemoryProfileWithdrawn,
} from "@/lib/accountPublicAccess.server";
import { __resetMemoryProfiles, __seedMemoryOwnedProfile, profileStore } from "@/lib/profileStore";

const request = vi.hoisted(() => ({ cookie: "" }));
const loads = vi.hoisted(() => ({
  pricedVenues: vi.fn(async () => []),
  whatsOn: vi.fn(async () => ({ body: null })),
  out: vi.fn(async () => ({ body: null })),
  rivalry: vi.fn(async () => []),
  heritage: vi.fn(async () => []),
  pints: vi.fn(async () => []),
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
vi.mock("@/lib/londonPintRanking.server", () => ({ loadLondonPintRanking: loads.pints }));
vi.mock("@/lib/socialAlternatives.server", () => ({ loadSocialAlternatives: loads.alternatives }));

import SocialAccountGate from "@/components/social/SocialAccountGate";
import SocialPage from "@/app/social/page";
import SocialClientShell from "@/app/social/SocialClientShell";
import TodayClient from "@/app/today/TodayClient";
import TodayPage from "@/app/today/page";
import TonightClient from "@/app/tonight/TonightClient";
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

describe("the server's account answer for Vibes and Social", () => {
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
  it("keeps public Vibes and Today pages open to guests without an upfront sign-in gate", async () => {
    const tonight = await TonightPage({});
    const today = await TodayPage();
    expect(isValidElement(tonight)).toBe(true);
    expect((tonight as ReactElement).type).toBe(TonightClient);
    expect(isValidElement(today)).toBe(true);
    expect((today as ReactElement).type).toBe(TodayClient);
  });

  it("never treats a fabricated resume cookie as a signed-in Social viewer", async () => {
    request.cookie = `${AUTH_RESUME_COOKIE}=fabricated`;
    const result = await SocialPage({ searchParams: Promise.resolve({}) });
    const page = gate(result);
    expect(page.props.server).toBe("signed_out");
    expect(page.props.children).toBeDefined();
    expect(loads.rivalry).not.toHaveBeenCalled();
    expect(loads.alternatives).not.toHaveBeenCalled();
  });

  const GATED_SOCIAL_PAGES: ReadonlyArray<[string, () => unknown]> = [
    ["/activity", () => ActivityPage()],
    ["/messages", () => MessagesInboxPage({ searchParams: Promise.resolve({}) })],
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

  it("sends a sign-in gate before loading Social content", async () => {
    const result = await SocialPage({ searchParams: Promise.resolve({}) });

    const page = gate(result);
    expect(page.props.server).toBe("signed_out");
    expect(page.props.returnTo).toBe("/social");
    const shell = page.props.children as ReactElement<{ rivalry: unknown[]; heritageCrawls: unknown[]; publicFeed?: Promise<unknown> }>;
    expect(shell.type).toBe(SocialClientShell);
    expect(shell.props).toMatchObject({ rivalry: [], heritageCrawls: [] });
    expect(shell.props.publicFeed).toBeUndefined();
    expect(loads.rivalry).not.toHaveBeenCalled();
    expect(loads.alternatives).not.toHaveBeenCalled();
    expect(loads.heritage).not.toHaveBeenCalled();
    expect(loads.pints).not.toHaveBeenCalled();
  });

  it("shares prepared prices only until London midnight without loading the UK catalogue", async () => {
    vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "1");
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-07-18T22:59:59Z"));
    __seedMemoryOwnedProfile("karan", USER_ID);
    request.cookie = signedInCookie();
    const alternatives = { prices: [], crawls: [], priceRead: "ready" };
    const read = vi.spyOn(fs, "readFile").mockResolvedValue(JSON.stringify({
      revision: MAP_DATA_REVISION,
      candidates: [
        { id: "older", name: "The Oak", primaryBorough: "Camden", cheapestPrice: 3, observedAt: "2025-07-18" },
        { id: "newer", name: "The Bell", primaryBorough: "Camden", cheapestPrice: 4, observedAt: "2025-07-19" },
      ],
      alternatives,
    }));

    const render = async () => {
      const page = gate(await SocialPage({ searchParams: Promise.resolve({}) }));
      expect(page.props.server).toBe("ready");
      const shell = page.props.children as ReactElement<{ publicFeed: Promise<unknown> }>;
      expect(shell.props.publicFeed).toBeInstanceOf(Promise);
      return shell.props.publicFeed;
    };
    const [first, concurrent] = await Promise.all([render(), render()]);
    for (const result of [first, concurrent]) {
      expect(result).toMatchObject({
        publicPints: [{ venueId: "older" }, { venueId: "newer" }],
        publicAlternatives: alternatives,
      });
    }
    expect(read).toHaveBeenCalledOnce();
    expect(loads.heritage).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledWith(join(process.cwd(), "data/generated/social_feed_prices.json"), "utf8");

    now.mockReturnValue(Date.parse("2026-07-18T23:00:00Z"));
    expect(await render()).toMatchObject({ publicPints: [{ venueId: "newer" }] });
    expect(loads.pints).not.toHaveBeenCalled();
    expect(loads.alternatives).not.toHaveBeenCalled();
  });

  it("sends an empty shell when the server account needs a handle", async () => {
    request.cookie = signedInCookie();
    const page = gate(await SocialPage({ searchParams: Promise.resolve({}) }));
    expect(page.props.server).toBe("needs_handle");
    const shell = page.props.children as ReactElement<{ publicFeed?: Promise<unknown> }>;
    expect(shell.type).toBe(SocialClientShell);
    expect(shell.props.publicFeed).toBeUndefined();
    expect(loads.heritage).not.toHaveBeenCalled();
    expect(loads.pints).not.toHaveBeenCalled();
  });

  it("renders Social Discover for a claimed account with no browser check first", async () => {
    __seedMemoryOwnedProfile("karan", USER_ID);
    request.cookie = signedInCookie();
    const page = await SocialPage({ searchParams: Promise.resolve({ tab: "discover" }) });

    expect(isValidElement(page)).toBe(true);
    expect((page as ReactElement).type).toBe(SocialClientShell);
    expect(loads.rivalry).toHaveBeenCalledOnce();
  });

  it("renders the Social hub cleanly when friends launch is off", async () => {
    vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");
    const page = await SocialPage({ searchParams: Promise.resolve({}) });

    expect(gate(page).props.server).toBe("signed_out");
  });
});
