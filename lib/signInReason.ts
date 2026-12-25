import { safePintDropDoorReturnTo } from "@/lib/accountClaimReturnTo";
import { isBusinessPath } from "@/lib/businessRoute";
import { PINT_DROP_SIGN_IN_RETURN_PARAM } from "@/lib/pintDropSignInKeys";
import { isComparisonVotePath } from "@/lib/planAccountGate";
import { safePriceContributionReturnTo } from "@/lib/priceContributionIntent";
import { safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import { pubSectionReturn } from "@/lib/pubSectionReturn";
import { safePubVisitReturnTo } from "@/lib/pubVisitReturn";
import type { SignInAsk } from "@/lib/signInAsk";

export type SignInReason = { ask: SignInAsk; title: string; lead: string };

const ONCE = "You only sign in once.";

function under(pathname: string, roots: readonly string[]): boolean {
  return roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

/** An ask made on a pub, from the return link that its button built. */
function pubReason(path: string, pubName: string | null): SignInReason | null {
  const pub = pubName || "this pub";
  if (safePubVisitReturnTo(path)) {
    return { ask: "visit", title: `Keep ${pub} for later`, lead: "A free account adds it to your Want to Visit list. The list is public." };
  }
  if (safePubSaveReturnTo(path)) {
    return { ask: "save", title: `Save ${pub}`, lead: "Sign in or join free to keep this place on your profile." };
  }
  if (path.includes(`${PINT_DROP_SIGN_IN_RETURN_PARAM}=`) || safePintDropDoorReturnTo(path) || safePriceContributionReturnTo(path)) {
    return { ask: "price", title: "Sign in to keep your prices", lead: "A free account lets you post your price. Pint prices earn points." };
  }
  const section = pubSectionReturn(path);
  if (section === "board") {
    return { ask: "menu", title: "Sign in to scan the menu", lead: `The prices you check go in under your name. ${ONCE}` };
  }
  if (section === "rank") {
    return { ask: "rank", title: "Sign in to rank this pub", lead: `Say which pub you preferred and build your own list. ${ONCE}` };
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
    return { ask: "general", title: "Sign in to run your pub", lead: "Make an account, then tell us which pub you run." };
  }
  if (under(pathname, ["/pal"])) {
    return { ask: "pal", title: "Sign in to ask Pal", lead: `Pal plans a crawl from listed prices. ${ONCE}` };
  }
  const pub = pubReason(path, pubName);
  if (pub) return pub;
  if (isComparisonVotePath(path)) {
    return { ask: "vote", title: "Sign in to host the vote", lead: "Check the pubs first. You choose when to share the link." };
  }
  if (pathname === "/plan" && new URLSearchParams(path.split(/[?#]/)[1]).has("shortlist")) {
    return { ask: "shortlist", title: "Sign in to make a shortlist", lead: "Pick up to three pubs. Your mates vote from the link you send." };
  }
  if (under(pathname, ["/plan"])) {
    return { ask: "plan", title: "Sign in to save your plan", lead: "You’ll get a link for your mates. They can open it without an account." };
  }
  if (under(pathname, ["/crawls", "/p"])) {
    return { ask: "crawl", title: "Sign in to send your plan", lead: `Your mates get a link. They don't need the app. ${ONCE}` };
  }
  if (under(pathname, ["/social", "/u", "/messages", "/activity", "/add", "/rounds", "/profile"])) {
    return { ask: "mates", title: "Sign in to see your mates", lead: `Pick a handle so mates can find you. ${ONCE}` };
  }
  return { ask: "general", title: "Make it yours", lead: "Keep your favourite pubs, drink prices and plans together." };
}
