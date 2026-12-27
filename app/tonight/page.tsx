import type { Metadata } from "next";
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
  title: "Vibes in London",
  description: "Your nights, your mates and what’s on at London pubs.",
  alternates: { canonical: "/tonight" },
  robots: { index: false, follow: false },
  openGraph: { title: "Vibes in London", description: "Your next night with your mates on PUBMAXX.", type: "website", url: "/tonight", images: [{ url: "/tonight/opengraph-image", width: 1200, height: 630, alt: "Vibes in London on PUBMAXX" }] },
  twitter: { card: "summary_large_image", title: "Vibes in London", description: "Your next night with your mates on PUBMAXX.", images: ["/tonight/opengraph-image"] },
};

export const runtime = "nodejs";

export default async function TonightPage(props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const search = await props?.searchParams;
  const hostEnabled = canRunHostedOutings();
  if (hostEnabled && typeof search?.gather === "string") {
    const { default: HostedNights } = await import("./HostedNights");
    return <HostedNights key={JSON.stringify([search.gather, search.club, search.registration])}
      id={search.gather} club={typeof search.club === "string" ? search.club : undefined}
      embedded={search.registration === "1"} account={isSupabaseConfigured()} />;
  }
  const now = new Date().getTime();
  // The browser asks /api/out after load, so a listing that only the live call
  // holds still arrives.
  const liveDeadline = {
    ms: WHATS_ON_LIVE_RENDER_DEADLINE_MS,
    standsAlone: (events: readonly WhatsOnRow[]) => filterTonightPubSurfaceRows(events, now).length > 0,
  };
  const [whatsOn, out, zoneIndex, walks] = await Promise.all([
    loadTodayWhatsOnAnswer(now, { pubOnly: true, limit: 60 }), loadTodayOutAnswer(now, "today", { liveDeadline }), loadZonePintIndex(), loadVibesWalks(),
  ]);
  return <TonightClient
    city={typeof search?.city === "string" ? parseCityId(search.city) : null}
    to={search && isNightAreaSlug(search.to) ? search.to : null}
    initialListings={{ hostEnabled, whatsOn, out: initialTonightOutAnswer(out, now), renderedAt: now }} zoneIndex={zoneIndex} walks={walks} full={search?.nights === "all"} past={search?.period === "past"} />;
}
