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
import { safeAuthNext as safeNext } from "@/lib/authRedirect";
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
const TOKEN = "0123456789abcdef0123456789abcdef";

/** Every function that turns a `returnTo`, `from` or `next` value into an address the app then follows. */
const RETURN_CHECKS: readonly (readonly [string, (raw: string) => string | null])[] = [
  ["safeAuthNext", (raw) => safeNext(raw, ORIGIN)],
  ["safeMomentReturnTo", safeMomentReturnTo],
  ["arrivalDestination", (raw) => arrivalDestination("signin", raw, "/u/you")],
  ["accountClaimReturnToFromUrl", (raw) => accountClaimReturnToFromUrl(`${ORIGIN}/u/you?returnTo=${encodeURIComponent(raw)}`)],
  ["crawlJoinSignInHref", (raw) => crawlJoinSignInHref(PLAN_ID, raw)],
  ["socialHandleClaimHref", socialHandleClaimHref],
  ["safeInviteReturnTo", safeInviteReturnTo],
  ["safeLeagueInviteReturnTo", safeLeagueInviteReturnTo],
  ["safeMessagesViewReturnTo", safeMessagesViewReturnTo],
  ["safeNearReturnTo", safeNearReturnTo],
  ["safePalChatReturnTo", safePalChatReturnTo],
  ["safePintDropDoorReturnTo", safePintDropDoorReturnTo],
  ["safePlanActionReturnTo", safePlanActionReturnTo],
  ["safePlanComposerReturnTo", safePlanComposerReturnTo],
  ["safePlanInvitePath", safePlanInvitePath],
  ["safePlanInviteRsvpReturnTo", safePlanInviteRsvpReturnTo],
  ["safePlanReturnTo", safePlanReturnTo],
  ["safePlanShortlistVoteReturnTo", safePlanShortlistVoteReturnTo],
  ["safePriceAlertReturnTo", safePriceAlertReturnTo],
  ["safePriceContributionReturnTo", safePriceContributionReturnTo],
  ["safePubSaveReturnTo", safePubSaveReturnTo],
  ["safePubSectionReturnTo", safePubSectionReturnTo],
  ["safePubVisitReturnTo", safePubVisitReturnTo],
  ["safeSocialPostPermalink", safeSocialPostPermalink],
  ["safeSocialReturnTo", safeSocialReturnTo],
  ["safeTableRequestReturnTo", safeTableRequestReturnTo],
  ["safeVibesListingReturnTo", safeVibesListingReturnTo],
];

/** One address per family that a check admits, so the hostile text is spliced into an accepted shape. */
const ADMITTED = [
  "/", "/map", "/map?sel=venue-abc123&log=1&price=5.50", "/map?sel=venue-abc123&table=4", "/pubs/venue-abc123#rank",
  "/plan", `/plan/${PLAN_ID}`, `/plan?planAction=${PLAN_ID}`, `/invite/${TOKEN}?rsvp=going`, `/add/some_handle?auto=1&t=${TOKEN}${TOKEN}`,
  "/social", `/social/crews/${PLAN_ID}?there=1`, "/social/leagues/join/ABCDEFGH", "/messages?view=friends",
  "/tonight/listing/abc_DEF-123", "/near", "/pal/chat?draft=cheap", "/u/you?returnTo=%2Fplan", "/moment",
] as const;
const SPLICE = [
  "/", "//", "///", "\\", "/\\", "\\/", "/\t/", "/\n/", "\t", "%2f", "%5c", "%09", "/./", "/../", "/.//", "/..//", "/%2e%2e//",
  "/.%2e//", "@", "?", "#", "https:", "HTTPS://", "javascript:", "evil.example", "pubmaxxing.com.evil.example", "pubmaxxing.com@evil.example",
] as const;
const hostileReturn = fc.oneof(
  fc.array(fc.constantFrom(...SPLICE), { minLength: 1, maxLength: 5 }).map((parts) => parts.join("")),
  fc.tuple(fc.constantFrom(...ADMITTED), fc.nat(), fc.array(fc.constantFrom(...SPLICE), { minLength: 1, maxLength: 4 }))
    .map(([seed, at, parts]) => seed.slice(0, at % (seed.length + 1)) + parts.join("") + seed.slice(at % (seed.length + 1))),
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
  it("answers nothing or an address a browser follows without leaving", async () => {
    await fc.assert(fc.property(fc.nat({ max: RETURN_CHECKS.length - 1 }), hostileReturn, (index, raw) => {
      const [name, check] = RETURN_CHECKS[index]!;
      const out = check(raw);
      if (out !== null) expect(staysOnSite(out), `${name}: ${JSON.stringify(raw)} -> ${JSON.stringify(out)}`).toBe(true);
    }), { seed: 20261203, numRuns: 20_000 });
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
