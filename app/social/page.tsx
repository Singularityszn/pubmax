import type { Metadata } from "next";
import { redirect } from "next/navigation";

import BrowserAuthWarmup from "@/components/auth/BrowserAuthWarmup";
import SiteNav from "@/components/nav/SiteNav";
import SharedSocialPost from "@/components/social/SharedSocialPost";
import SocialAccountGate from "@/components/social/SocialAccountGate";
import { appPageTitle, metadataSiteName } from "@/lib/brandNaming";
import { buildCityRivalrySnapshot } from "@/lib/cityRivalry";
import { curatedCrawls } from "@/lib/curatedCrawls";
import { loadFeaturedOpenTable } from "@/lib/featuredOpenTable.server";
import { FEATURED_OPEN_TABLE_SELECTION } from "@/lib/featuredOpenTableSelection";
import { loadHeritageCrawls } from "@/lib/heritageCrawls";
import { loadLondonPintRanking } from "@/lib/londonPintRanking.server";
import { isSocialPostId, socialPostPermalink, type SocialPostView } from "@/lib/socialPostPermalink";
import { parseSocialShellSearch, socialShellHref } from "@/lib/socialShell";
import { isSocialFriendsLaunchEnabled, SOCIAL_FRIENDS_LAUNCH_ENV, socialSurfaceName } from "@/lib/socialLaunch";
import { loadSocialAlternatives } from "@/lib/socialAlternatives.server";
import { sendsSocialPage } from "@/lib/socialAccountState";
import { readSocialAccountState } from "@/lib/socialAccountState.server";

import SocialClientShell from "./SocialClientShell";

const SOCIAL_DESCRIPTION =
  "Sign in and choose a handle to read and share pub-night posts.";

type SearchParams = Record<string, string | string[] | undefined>;

function toUrlSearchParams(input: SearchParams): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, item);
    } else if (value !== undefined) {
      params.set(key, value);
    }
  }
  return params;
}

function selectedPost(input: SearchParams): { postId: string; view: SocialPostView } | null {
  if (!isSocialPostId(input.post)) return null;
  const keys = Object.keys(input).length;
  if (keys === 1) return { postId: input.post, view: "shared" };
  if (keys === 2 && input.view === "gallery") return { postId: input.post, view: "gallery" };
  return null;
}

function canSendClientShell(account: Awaited<ReturnType<typeof readSocialAccountState>>): boolean {
  return account === "signed_out" || account === "needs_handle";
}

// THE TITLE FOLLOWS THE TAB (launch review, 30 Oct 2026, item 10). `/discover`
// and `/drinks` redirect to `/social?tab=discover`, whose heading reads "Pubs
// and pints", so a tab titled "Social" told a reader and a search result they
// had landed somewhere else. An invalid query redirects to /social in the page,
// so it is titled as /social here.
const SOCIAL_DISCOVER_TITLE = "Pubs and pints";
const SOCIAL_DISCOVER_DESCRIPTION =
  "London pubs and their listed pint prices, plus heritage crawls to walk.";

export async function generateMetadata(
  props: { searchParams: Promise<SearchParams> },
): Promise<Metadata> {
  const friendsLaunchEnabled = isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV]);
  const input = props?.searchParams ? await props.searchParams : {};
  const selection = selectedPost(input);
  if (selection) {
    return { title: selection.view === "gallery" ? "Social post" : "Shared post", description: "A post on PUBMAXX.", robots: { index: false, follow: false } };
  }
  const state = parseSocialShellSearch(toUrlSearchParams(input));
  const discover = state?.valid === true && state.tab === "discover";
  const surface = discover ? SOCIAL_DISCOVER_TITLE : socialSurfaceName(friendsLaunchEnabled);
  const description = discover ? SOCIAL_DISCOVER_DESCRIPTION : SOCIAL_DESCRIPTION;
  const url = discover ? "/social?tab=discover" : "/social";
  return {
    title: surface,
    description,
    alternates: { canonical: url },
    robots: { index: discover, follow: discover },
    openGraph: {
      title: appPageTitle(surface),
      description,
      url,
      siteName: metadataSiteName(),
      type: "website",
      images: ["/og.png"],
    },
  };
}

export default async function SocialPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const input = await searchParams;
  const selection = selectedPost(input);
  if (selection) {
    const returnTo = socialPostPermalink(selection.postId, selection.view);
    const account = await readSocialAccountState();
    if (!canSendClientShell(account) && !sendsSocialPage(account)) return <SocialAccountGate returnTo={returnTo} server={account} />;
    return (
      <SocialAccountGate returnTo={returnTo} server={account} clientShell={canSendClientShell(account)}>
        <SiteNav active="social" />
        <SharedSocialPost {...selection} />
      </SocialAccountGate>
    );
  }
  const state = parseSocialShellSearch(toUrlSearchParams(input));
  if (!state.valid) redirect("/social");

  const friendsLaunchEnabled = isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV]);
  const account = state.tab === "posts" ? await readSocialAccountState() : "ready";
  if (state.tab === "posts" && !canSendClientShell(account) && !sendsSocialPage(account)) {
    return <SocialAccountGate returnTo={socialShellHref(state)} server={account} />;
  }
  const [rivalry, heritageCrawls, publicPints] = state.tab === "discover"
    ? await Promise.all([buildCityRivalrySnapshot(), loadHeritageCrawls(), Promise.resolve([])])
    : state.tab === "posts" && sendsSocialPage(account)
      ? await Promise.all([
        Promise.resolve([]),
        loadHeritageCrawls().catch(() => []),
        loadLondonPintRanking(8).catch(() => []),
      ])
      : [[], [], []];
  const posts = friendsLaunchEnabled && state.tab === "posts" && sendsSocialPage(account);
  const [publicAlternatives, featuredOpenTable] = posts
    ? await Promise.all([
      loadSocialAlternatives(),
      FEATURED_OPEN_TABLE_SELECTION ? loadFeaturedOpenTable(FEATURED_OPEN_TABLE_SELECTION) : undefined,
    ])
    : [undefined, undefined];

  const page = (
    <SocialClientShell
      initialState={state}
      rivalry={rivalry}
      heritageCrawls={heritageCrawls}
      friendsLaunchEnabled={friendsLaunchEnabled}
      publicAlternatives={publicAlternatives}
      featuredOpenTable={featuredOpenTable}
      publicPints={publicPints}
      publicCrawls={state.tab === "posts" && sendsSocialPage(account) ? [...curatedCrawls.slice(0, 4), ...heritageCrawls.slice(0, 2)] : []}
      serverSignedOut={account === "signed_out"}
    />
  );
  return state.tab === "posts"
    ? <SocialAccountGate returnTo={socialShellHref(state)} server={account} clientShell={canSendClientShell(account)}>
        {sendsSocialPage(account) ? <><BrowserAuthWarmup />{page}</> : page}
      </SocialAccountGate>
    : page;
}
