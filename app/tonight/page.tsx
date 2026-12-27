import type { Metadata } from "next";
import Link from "next/link";
import { resolveUkPlaceMapArrival } from "@/lib/ukPlaceIndex.server";
import { parseCityId } from "@/lib/cities";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";
import { loadTodayOutAnswer, loadTodayWhatsOnAnswer } from "@/lib/todayListings.server";
import { filterTonightPubSurfaceRows } from "@/lib/tonightOutListings";
import { loadVibesWalks } from "@/lib/vibesWalks.server";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { WHATS_ON_LIVE_RENDER_DEADLINE_MS } from "@/lib/whatsOnStore";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import TonightClient from "./TonightClient";
import { initialTonightOutAnswer } from "./initialOutAnswer";
import { canRunHostedOutings } from "@/lib/hostedAvailability.server";
import { isSupabaseConfigured } from "@/lib/supabase";

export const metadata: Metadata = {
  title: "Vibes",
  description: "Your nights, your mates and what’s on at the pub.",
  alternates: { canonical: "/tonight" },
  robots: { index: false, follow: false },
  openGraph: { title: "Vibes", description: "Your next night with your mates on PUBMAXX.", type: "website", url: "/tonight", images: [{ url: "/tonight/opengraph-image", width: 1200, height: 630, alt: "Vibes on PUBMAXX" }] },
  twitter: { card: "summary_large_image", title: "Vibes", description: "Your next night with your mates on PUBMAXX.", images: ["/tonight/opengraph-image"] },
};

export const runtime = "nodejs";

export default async function TonightPage(props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const search = await props?.searchParams;
  if (search?.unsubscribe === "1") {
    const { default: Unsubscribe } = await import("./Unsubscribe");
    return <Unsubscribe />;
  }
  const hostEnabled = canRunHostedOutings();
  if (hostEnabled && typeof search?.gather === "string") {
    const { default: HostedNights } = await import("./HostedNights");
    const partners = search.gather === "new"
      ? await (await import("@/lib/outingTables.server")).tablePartners().catch(() => []) : [];
    return <HostedNights partners={partners} key={JSON.stringify([search.gather, search.club, search.registration])}
      id={search.gather} club={typeof search.club === "string" ? search.club : undefined}
      embedded={search.registration === "1"} account={isSupabaseConfigured()} />;
  }
  const now = new Date().getTime();
  if (search?.import === "1") {
    const [{ default: ListingImport }, { publicVibesDates }] = await Promise.all([
      import("./listing/[listingId]/ListingImport"), import("@/lib/publicVibesDates.server"),
    ]);
    return <main id="main" className="listingPage">
      <ListingImport dates={await publicVibesDates(now)} />
      <Link href="/tonight" prefetch={false}>Back to Vibes</Link>
    </main>;
  }
  // The browser asks /api/out after load, so a listing that only the live call
  // holds still arrives.
  const liveDeadline = {
    ms: WHATS_ON_LIVE_RENDER_DEADLINE_MS,
    standsAlone: (events: readonly WhatsOnRow[]) => filterTonightPubSurfaceRows(events, now).length > 0,
  };
  const [whatsOn, out, zoneIndex, walks] = await Promise.all([
    loadTodayWhatsOnAnswer(now, { pubOnly: true, limit: 60 }), loadTodayOutAnswer(now, "today", { liveDeadline }), loadZonePintIndex(), loadVibesWalks(),
  ]);
  const place = typeof search?.place === "string" && typeof search.lat === "string" && typeof search.lng === "string"
    ? resolveUkPlaceMapArrival(new URLSearchParams({ place: search.place, lat: search.lat, lng: search.lng }))
    : null;
  return <TonightClient place={place}
    city={typeof search?.city === "string" ? parseCityId(search.city) : null}
    to={search && isNightAreaSlug(search.to) ? search.to : null}
    initialListings={{ hostEnabled, whatsOn, out: initialTonightOutAnswer(out, now), renderedAt: now }} zoneIndex={zoneIndex} walks={walks} full={search?.nights === "all"} past={search?.period === "past"} />;
}
