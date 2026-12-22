import { PINT_DROP_SIGN_IN_RETURN_PARAM } from "@/lib/pintDropSignInKeys";
import { isComparisonVotePath } from "@/lib/planAccountGate";

export type SignInReason = { title: string; lead: string };

const ONCE = "You only sign in once.";

function under(pathname: string, roots: readonly string[]): boolean {
  return roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

/**
 * Why the sign-in sheet was opened, read from the page the person came from
 * (`?from=`). The heading names what they were trying to do.
 */
export function signInReason(from: string | null): SignInReason {
  const path = from?.startsWith("/") ? from : "";
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  if (under(pathname, ["/pal"])) {
    return { title: "Sign in to ask Pal", lead: `Pal plans a crawl from listed prices. ${ONCE}` };
  }
  if (path.includes(`${PINT_DROP_SIGN_IN_RETURN_PARAM}=`)) {
    return { title: "Sign in to keep your prices", lead: `Every price you log stays on your list. ${ONCE}` };
  }
  if (isComparisonVotePath(path)) {
    return { title: "Sign in to host the vote", lead: "Check the pubs first. You choose when to share the link." };
  }
  if (pathname === "/plan" && new URLSearchParams(path.split(/[?#]/)[1]).has("shortlist")) {
    return { title: "Sign in to make a shortlist", lead: "Pick up to three pubs. Your mates vote from the link you send." };
  }
  if (under(pathname, ["/plan"])) {
    return { title: "Sign in to save your plan", lead: "You’ll get a link for your mates. They can open it without an account." };
  }
  if (under(pathname, ["/crawls", "/p"])) {
    return { title: "Sign in to send your plan", lead: `Your mates get a link. They don't need the app. ${ONCE}` };
  }
  if (under(pathname, ["/social", "/u", "/messages", "/activity", "/add", "/rounds", "/profile"])) {
    return { title: "Sign in to see your mates", lead: `Pick a handle so mates can find you. ${ONCE}` };
  }
  return { title: "Sign in or join", lead: `Keep your lists, prices and plans on every phone. ${ONCE}` };
}
