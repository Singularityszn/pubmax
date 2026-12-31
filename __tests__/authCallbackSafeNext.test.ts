import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { GET } from "@/app/auth/callback/route";
import { safeMomentReturnTo } from "@/components/nav/navigationModel";
import {
  accountClaimReturnToFromUrl,
  crawlJoinSignInHref,
  safePalChatReturnTo,
  safePintDropDoorReturnTo,
  safePlanComposerReturnTo,
  safePlanReturnTo,
  safeSocialReturnTo,
  socialHandleClaimHref,
} from "@/lib/accountClaimReturnTo";
import { arrivalDestination } from "@/lib/arrivalWelcome";
import { buildAuthCallbackUrl, safeAuthNext as safeNext } from "@/lib/authRedirect";
import { safeInviteReturnTo } from "@/lib/inviteReturnTo";
import { safeLeagueInviteReturnTo } from "@/lib/leagueInvite";
import { safeMessagesViewReturnTo } from "@/lib/messageVenueId";
import { safeNearReturnTo } from "@/lib/nearReturn";
import { safePlanInvitePath } from "@/lib/planCrewInviteUrl";
import { safePlanInviteRsvpReturnTo } from "@/lib/planInviteRsvpReturn";
import { safePlanShortlistVoteReturnTo } from "@/lib/planShortlistVoteReturn";
import { safePlanActionReturnTo } from "@/lib/planSignIn";
import { safePriceAlertReturnTo } from "@/lib/priceAlertIntent";
import { safePriceContributionReturnTo } from "@/lib/priceContributionIntent";
import { safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import { safePubSectionReturnTo } from "@/lib/pubSectionReturn";
import { safePubVisitReturnTo } from "@/lib/pubVisitReturn";
import { mintReferralSignupProof } from "@/lib/referralSignupProof.server";
import { safeSocialPostPermalink } from "@/lib/socialPostPermalink";
import { safeTableRequestReturnTo } from "@/lib/tableRequestIntent";
import { safeVibesListingReturnTo } from "@/lib/vibesHref";

const ORIGIN = "https://pubmaxxing.com";
const ATTEMPT = "a".repeat(32);

describe("safeNext (auth callback open-redirect guard)", () => {
  it("allows same-origin absolute paths", () => {
    expect(safeNext("/", ORIGIN)).toBe("/");
    expect(safeNext("/map", ORIGIN)).toBe("/map");
    expect(safeNext("/u/ken?tab=drops", ORIGIN)).toBe("/u/ken?tab=drops");
    expect(safeNext("/feed#top", ORIGIN)).toBe("/feed#top");
  });

  it("rejects protocol-relative URLs", () => {
    expect(safeNext("//evil.com", ORIGIN)).toBe("/");
    expect(safeNext("//evil.com/phish", ORIGIN)).toBe("/");
  });

  it("rejects backslash host overrides that WHATWG would resolve off-origin", () => {
    // Encoded `\`: URLSearchParams yields "/\\evil.com"; new URL would → https://evil.com/
    expect(safeNext("/\\evil.com", ORIGIN)).toBe("/");
    expect(safeNext("/\\\\evil.com", ORIGIN)).toBe("/");
    expect(safeNext("/\\evil.com/steal", ORIGIN)).toBe("/");
  });

  it("trims whitespace before validating paths", () => {
    expect(safeNext("  /map  ", ORIGIN)).toBe("/map");
    expect(safeNext("\t/u/ken?tab=drops\n", ORIGIN)).toBe("/u/ken?tab=drops");
    expect(safeNext("  //evil.com  ", ORIGIN)).toBe("/");
    expect(safeNext("  /\\evil.com  ", ORIGIN)).toBe("/");
  });

  it("rejects absolute and non-path values", () => {
    expect(safeNext("https://evil.com", ORIGIN)).toBe("/");
    expect(safeNext("evil.com", ORIGIN)).toBe("/");
    expect(safeNext("", ORIGIN)).toBe("/");
    expect(safeNext(null, ORIGIN)).toBe("/");
  });

  it("rejects dot-segment paths that normalise to a protocol-relative URL", () => {
    const hostile = [
      "/..//evil.example",
      "/.//evil.example",
      "/%2e%2e//evil.example",
      "/a/..//evil.example/phish?x=1",
    ];
    for (const next of hostile) {
      expect(safeNext(next, ORIGIN), next).toBe("/");
    }
    expect(safeNext("//evil.example", ORIGIN)).toBe("/");
    expect(safeNext("/map", ORIGIN)).toBe("/map");
    expect(safeNext("/area/soho/../map", ORIGIN)).toBe("/area/map");
  });
});

const PLAN_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const POST_ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const TOKEN = "0123456789abcdef0123456789abcdef";

/** The address that a sign-in or claim link carries for the app to follow afterwards. */
const carried = (href: string | null, key: string) => href && new URL(href, ORIGIN).searchParams.get(key);

/**
 * Every function that turns a `returnTo`, `from` or `next` value into an address the app then follows,
 * with one address that it admits. The hostile values are built from those admitted addresses.
 */
const RETURN_CHECKS: readonly (readonly [name: string, check: (raw: string) => string | null, admits: string])[] = [
  ["safeAuthNext", (raw) => safeNext(raw, ORIGIN), "/plan?query=cheap%20pints&occasion=birthday"],
  ["safeMomentReturnTo", safeMomentReturnTo, "/u/some_handle/people/followers"],
  ["arrivalDestination", (raw) => arrivalDestination("signin", raw, "/u/you"), "/tonight?mode=last-orders"],
  ["accountClaimReturnToFromUrl", (raw) => accountClaimReturnToFromUrl(`${ORIGIN}/u/you?returnTo=${encodeURIComponent(raw)}`), "/plan"],
  ["crawlJoinSignInHref, crew", (raw) => carried(crawlJoinSignInHref(raw), "from"), PLAN_ID],
  ["crawlJoinSignInHref, query", (raw) => carried(crawlJoinSignInHref(PLAN_ID, raw), "from"), "there=1"],
  ["socialHandleClaimHref", (raw) => carried(socialHandleClaimHref(raw), "returnTo"), `/social/crews/${PLAN_ID}?there=1`],
  ["safeInviteReturnTo", safeInviteReturnTo, `/add/some_handle?auto=1&t=${TOKEN}${TOKEN}`],
  ["safeLeagueInviteReturnTo", safeLeagueInviteReturnTo, "/social/leagues/join/ABCDEFGH"],
  ["safeMessagesViewReturnTo", safeMessagesViewReturnTo, "/messages?view=friends"],
  ["safeNearReturnTo", safeNearReturnTo, "/near?patch=soho"],
  ["safePalChatReturnTo", safePalChatReturnTo, "/pal/chat?draft=where%20is%20cheap"],
  ["safePintDropDoorReturnTo", safePintDropDoorReturnTo, "/map/london?sel=venue-abc123&log=1"],
  ["safePlanActionReturnTo", safePlanActionReturnTo, `/plan/${PLAN_ID}?resumePlanAction=${PLAN_ID}#share`],
  ["safePlanComposerReturnTo", safePlanComposerReturnTo, `/plan?planAction=${PLAN_ID}`],
  ["safePlanInvitePath", safePlanInvitePath, `/invite/${TOKEN}`],
  ["safePlanInviteRsvpReturnTo", safePlanInviteRsvpReturnTo, `/invite/${TOKEN}?rsvp=going`],
  ["safePlanReturnTo", safePlanReturnTo, `/plan/${PLAN_ID}`],
  ["safePlanShortlistVoteReturnTo", safePlanShortlistVoteReturnTo, `/invite/${TOKEN}?vote=venue-abc123`],
  ["safePriceAlertReturnTo", safePriceAlertReturnTo, "/map?sel=venue-abc123&priceAlert=1&priceAlertArea=camden"],
  ["safePriceContributionReturnTo", safePriceContributionReturnTo, "/map?sel=venue-abc123&drink=wine&contribute=price"],
  ["safePubSaveReturnTo", safePubSaveReturnTo, `/pubs/venue-abc123?savePub=${POST_ID}`],
  ["safePubSectionReturnTo", safePubSectionReturnTo, "/pubs/venue-abc123#rank"],
  ["safePubVisitReturnTo", safePubVisitReturnTo, `/pubs/venue-abc123?wantToVisit=${POST_ID}`],
  ["safeSocialPostPermalink", safeSocialPostPermalink, `/social?post=${POST_ID}&view=gallery`],
  ["safeSocialReturnTo", safeSocialReturnTo, `/social/leaderboard?crew=${PLAN_ID}`],
  ["safeTableRequestReturnTo", safeTableRequestReturnTo, "/map?sel=venue-abc123&table=6"],
  ["safeVibesListingReturnTo", safeVibesListingReturnTo, "/tonight/listing/abc_DEF-123?on=2026-12-31"],
];
const ADMITTED = RETURN_CHECKS.map(([, , admits]) => admits);

const SPLICE = [
  "/", "//", "///", "\\", "/\\", "\\/", "/\t/", "/\n/", "\t", "%2f", "%5c", "%09", "/./", "/../", "/.//", "/..//", "/%2e%2e//",
  "/.%2e//", "@", "?", "#", "https:", "HTTPS://", "javascript:", "evil.example", "pubmaxxing.com.evil.example", "pubmaxxing.com@evil.example",
] as const;
const cutAt = fc.tuple(fc.constantFrom(...ADMITTED), fc.nat()).map(([seed, at]) => [seed, at % (seed.length + 1)] as const);
const hostileReturn = fc.oneof(
  fc.array(fc.constantFrom(...SPLICE), { minLength: 1, maxLength: 5 }).map((parts) => parts.join("")),
  fc.tuple(cutAt, fc.array(fc.constantFrom(...SPLICE), { minLength: 1, maxLength: 4 }))
    .map(([[seed, cut], parts]) => seed.slice(0, cut) + parts.join("") + seed.slice(cut)),
  // An admitted start, a climb above the root, then a second slash: `/pubs/..//evil.example`.
  fc.tuple(
    cutAt,
    fc.array(fc.constantFrom("/..", "/%2e%2e", "/.%2e"), { minLength: 1, maxLength: 6 }),
    fc.constantFrom("//evil.example", "///evil.example", "/\\evil.example", "//"),
    fc.boolean(),
  ).map(([[seed, cut], climb, tail, keepRest]) => seed.slice(0, cut) + climb.join("") + tail + (keepRest ? seed.slice(cut) : "")),
  fc.string({ unit: "binary", maxLength: 40 }).map((text) => `/${text}`),
);

/** True when a browser on this site stays on this site after it follows `path` as a link. */
function staysOnSite(path: string): boolean {
  const asBrowser = path.replace(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020]+/, "");
  if (!asBrowser.startsWith("/") || asBrowser.startsWith("//") || asBrowser.startsWith("/\\")) return false;
  try {
    return new URL(asBrowser, ORIGIN).origin === ORIGIN;
  } catch {
    return false;
  }
}

describe("every return address stays on the site", () => {
  it.each(["/auth/email-link", "/auth/email-link/?x=1", "/auth/reset-password", "/x/../auth/reset-password#a"])(
    "never returns a sign-in to a page that reads its own one-use link: %s", (path) => {
      expect(safeNext(path, ORIGIN)).toBe("/");
      expect(arrivalDestination("signin", path, "/u/you")).toBe("/u/you");
      // The header's provider buttons return to the page they were pressed on.
      expect(buildAuthCallbackUrl(`${ORIGIN}${path}`)).not.toContain("next=");
    },
  );

  it("answers nothing or an address a browser follows without leaving", async () => {
    for (const [name, check, admits] of RETURN_CHECKS) expect(check(admits), `${name} admits its own example`).not.toBeNull();
    await fc.assert(fc.property(hostileReturn, (raw) => {
      for (const [name, check] of RETURN_CHECKS) {
        const out = check(raw);
        if (out !== null) expect(staysOnSite(out), `${name}: ${JSON.stringify(raw)} -> ${JSON.stringify(out)}`).toBe(true);
      }
    }), { seed: 20261203, numRuns: 5_000 });
  });
});

describe("auth callback flow", () => {
  // The implicit-flow token fragment never reaches this server route; the
  // browser carries it across the redirect. So the route forwards every valid
  // attempt with the callback marker and lets the client decide success.
  it("forwards a valid attempt to an allowlisted deep link", async () => {
    const response = await GET(
      new Request(
        `${ORIGIN}/auth/callback?next=%2Fmap%3Farea%3Dsoho&_authAttempt=${ATTEMPT}`,
      ),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location"))
      .toBe(
        `${ORIGIN}/map?area=soho&_authCallback=1&_authAttempt=${ATTEMPT}`,
      );
  });

  it("forwards the signup proof with the matching callback attempt", async () => {
    const signupProof = mintReferralSignupProof(ATTEMPT);
    const response = await GET(
      new Request(
        `${ORIGIN}/auth/callback?_authAttempt=${ATTEMPT}&_referralSignupProof=${signupProof}`,
      ),
    );

    expect(response.headers.get("location")).toBe(
      `${ORIGIN}/?_authCallback=1&_authAttempt=${ATTEMPT}&_referralSignupProof=${signupProof}`,
    );
  });

  it("drops a hostile destination while still completing the callback", async () => {
    const response = await GET(
      new Request(
        `${ORIGIN}/auth/callback?next=${encodeURIComponent("//evil.com")}&_authAttempt=${ATTEMPT}`,
      ),
    );

    expect(response.headers.get("location"))
      .toBe(`${ORIGIN}/?_authCallback=1&_authAttempt=${ATTEMPT}`);
  });

  it("never sends a Location fragment that would replace the token fragment", async () => {
    const response = await GET(
      new Request(
        `${ORIGIN}/auth/callback?next=${encodeURIComponent("/feed#top")}&_authAttempt=${ATTEMPT}`,
      ),
    );

    expect(response.headers.get("location"))
      .toBe(`${ORIGIN}/feed?_authCallback=1&_authAttempt=${ATTEMPT}`);
  });

  it("returns safely to anonymous browsing when the link is invalid or rejected", async () => {
    const missing = await GET(new Request(`${ORIGIN}/auth/callback`));
    const rejected = await GET(
      new Request(`${ORIGIN}/auth/callback?error=access_denied&next=%2Fmap`),
    );

    expect(missing.headers.get("location")).toBe(`${ORIGIN}/?_authCallback=1&authError=1`);
    expect(rejected.headers.get("location"))
      .toBe(`${ORIGIN}/map?_authCallback=1&authError=1`);
  });
});
