import type { Metadata } from "next";

import { loadMapSelectableVenueIds } from "@/lib/mapEagerVenueIndex.server";
import { loadLondonPintRanking } from "@/lib/londonPintRanking.server";
import { loadTonightGoing } from "@/lib/tonightGoing.server";
import { loadTodayOutAnswer, loadTodayWhatsOnAnswer } from "@/lib/todayListings.server";
import { TONIGHT_CHEAP_PINTS_LIMIT } from "@/lib/tonightCheapPints";
import { formatConditionDate } from "@/lib/tonightConditions";
import { tonightNightAreas } from "@/lib/tonightNightAreas.server";
import { daylightForPoint } from "@/lib/weatherDaylight";
import SocialAccountGate from "@/components/social/SocialAccountGate";
import { sendsSocialPage } from "@/lib/socialAccountState";
import { readSocialAccountState } from "@/lib/socialAccountState.server";
import { safeSocialReturnTo } from "@/lib/accountClaimReturnTo";
import TonightClient from "./TonightClient";
import { initialTonightOutAnswer } from "./initialOutAnswer";

// The server composes the listing answer through the same readers as Today.
// The browser revalidates it through the shared map and Out API readers.
// Tonight needs an account with a handle, so the document is private and unindexed.
export const metadata: Metadata = {
  title: "Tonight in London",
  description: "Check sourced London pub listings for tonight on PUBMAXX, with map links when available.",
  alternates: { canonical: "/tonight" },
  robots: { index: false, follow: false },
  openGraph: {
    title: "Tonight in London",
    description: "Join your friends on PUBMAXX tonight.",
    type: "website",
    url: "/tonight",
    images: [{ url: "/tonight/opengraph-image", width: 1200, height: 630, alt: "Tonight in London on PUBMAXX" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Tonight in London",
    description: "Join your friends on PUBMAXX tonight.",
    images: ["/tonight/opengraph-image"],
  },
};

export const runtime = "nodejs";

/** Central London, where the header's sunset is measured. */
const LONDON_CENTRE = { lat: 51.5074, lng: -0.1278 };

const SUNSET_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export default async function TonightPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const incoming = await searchParams;
  const query = new URLSearchParams();
  for (const key of ["day", "occasion", "mode"]) {
    const value = incoming?.[key];
    if (typeof value !== "string") continue;
    const candidate = new URLSearchParams({ [key]: value });
    if (safeSocialReturnTo(`/tonight?${candidate}`)) query.set(key, value);
  }
  const returnTo = query.size ? `/tonight?${query}` : "/tonight";
  const account = await readSocialAccountState();
  if (!sendsSocialPage(account)) return <SocialAccountGate surface="tonight" returnTo={returnTo} server={account} />;
  const now = new Date();
  const [mapSelectableVenueIds, whatsOn, out, cheapPints, going] = await Promise.all([
    loadMapSelectableVenueIds(),
    loadTodayWhatsOnAnswer(now.getTime(), { pubOnly: true, limit: 60 }),
    loadTodayOutAnswer(now.getTime()),
    loadLondonPintRanking(TONIGHT_CHEAP_PINTS_LIMIT),
    loadTonightGoing(now.getTime()),
  ]);
  const sunset = daylightForPoint(LONDON_CENTRE.lat, LONDON_CENTRE.lng, now)?.sunsetAt ?? null;

  const page = (
    <TonightClient
      dateLabel={formatConditionDate(now)}
      sunsetLabel={sunset ? SUNSET_TIME.format(sunset) : null}
      nightAreas={tonightNightAreas()}
      initialListings={{
        whatsOn,
        out: initialTonightOutAnswer(out, now.getTime()),
        renderedAt: now.getTime(),
      }}
      mapSelectableVenueIds={
        mapSelectableVenueIds ? [...mapSelectableVenueIds] : null
      }
      cheapPints={cheapPints}
      going={going}
    />
  );
  return <SocialAccountGate surface="tonight" returnTo={returnTo} server={account}>{page}</SocialAccountGate>;
}
