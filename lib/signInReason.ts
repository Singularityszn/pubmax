import { safePintDropDoorReturnTo } from "@/lib/accountClaimReturnTo";
import { isBusinessPath } from "@/lib/businessRoute";
import { PLAN_ACCOUNT_LEAD } from "@/lib/guestPlan";
import { PINT_DROP_SIGN_IN_RETURN_PARAM } from "@/lib/pintDropSignInKeys";
import { isComparisonVotePath } from "@/lib/planAccountGate";
import { safePriceContributionReturnTo } from "@/lib/priceContributionIntent";
import { safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import { pubSectionReturn } from "@/lib/pubSectionReturn";
import { safePubVisitReturnTo } from "@/lib/pubVisitReturn";
import type { SignInAsk } from "@/lib/signInAsk";

export type SignInReason = { ask: SignInAsk; title: string; lead: string };

function under(pathname: string, roots: readonly string[]): boolean {
  return roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

/** An ask made on a pub, from the return link that its button built. */
function pubReason(path: string, pubName: string | null): SignInReason | null {
  const pub = pubName || "this pub";
  if (safePubVisitReturnTo(path)) {
    return { ask: "visit", title: `Keep ${pub} for later`, lead: "It goes on your Want to visit list. Anyone can see that list." };
  }
  if (safePubSaveReturnTo(path)) {
    return { ask: "save", title: `Save ${pub}`, lead: "Saved pubs show on your profile." };
  }
  if (path.includes(`${PINT_DROP_SIGN_IN_RETURN_PARAM}=`) || safePintDropDoorReturnTo(path) || safePriceContributionReturnTo(path)) {
    return { ask: "price", title: "Sign in to log a price", lead: "Pint prices earn points." };
  }
  const section = pubSectionReturn(path);
  if (section === "board") {
    return { ask: "menu", title: "Sign in to scan the menu", lead: "Prices you log show your handle." };
  }
  if (section === "rank") {
    return { ask: "rank", title: "Sign in to rank this pub", lead: "Rank the pubs you've been to." };
  }
  return null;
}

/**
 * Why sign-in was opened, read from the page the person came from (`?from=`).
 * The heading names what they were trying to do. `pubName` comes from this
 * device's own record of the tap, never from the link.
 */
export function signInReason(from: string | null, pubName: string | null = null): SignInReason {
  const path = from?.startsWith("/") ? from : "";
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  if (isBusinessPath(pathname)) {
    return { ask: "general", title: "Sign in to run your pub", lead: "Then tell us which pub you run." };
  }
  if (path === "/pal#year-in-pints") {
    return { ask: "general", title: "Sign in to see your year", lead: "We add your diary and the prices you logged." };
  }
  if (under(pathname, ["/pal"])) {
    return { ask: "pal", title: "Sign in to ask Pal", lead: "Pal finds pubs and plans your night." };
  }
  const pub = pubReason(path, pubName);
  if (pub) return pub;
  if (isComparisonVotePath(path)) {
    return { ask: "vote", title: "Sign in to host the vote", lead: "You choose when to share the link." };
  }
  if (pathname === "/plan" && new URLSearchParams(path.split(/[?#]/)[1]).has("shortlist")) {
    return { ask: "shortlist", title: "Sign in to make a shortlist", lead: "Choose up to three pubs. Friends vote from your link." };
  }
  if (under(pathname, ["/plan"])) {
    return { ask: "plan", title: "Sign in to keep your plan", lead: PLAN_ACCOUNT_LEAD };
  }
  if (under(pathname, ["/crawls", "/p"])) {
    return { ask: "crawl", title: "Sign in to send your plan", lead: "Your friends get a link. They don't need the app." };
  }
  if (under(pathname, ["/social", "/u", "/messages", "/activity", "/add", "/rounds", "/profile"])) {
    return { ask: "mates", title: "Sign in to see your friends", lead: "Choose a handle so friends can find you." };
  }
  return { ask: "general", title: "Sign in", lead: "Save pubs, log prices and plan with friends." };
}
