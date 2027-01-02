import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { resolveUkPlaceMapArrival } from "@/lib/ukPlaceIndex.server";
import { nightPlanHref, parseOutDate } from "@/lib/out/days";
import { parseCityId } from "@/lib/cities";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";
import { loadTodayOutAnswer, loadTodayWhatsOnAnswer } from "@/lib/todayListings.server";
import { filterTonightPubSurfaceRows } from "@/lib/tonightOutListings";
import { loadVibesWalks } from "@/lib/vibesWalks.server";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { WHATS_ON_LIVE_RENDER_DEADLINE_MS } from "@/lib/whatsOnStore";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { pubPlacePhotos } from "@/components/listing/placePhotoRules";
import TonightClient from "./TonightClient";
import { HostedNights, ListingImport, Unsubscribe } from "./HostedScreens";
import { initialTonightOutAnswer } from "./initialOutAnswer";
import { canRunHostedOutings } from "@/lib/hostedAvailability.server";
import { isSupabaseConfigured } from "@/lib/supabase";

export const metadata: Metadata = {
  title: "Vibes",
  description: "Your nights, your friends and what’s on at the pub.",
  alternates: { canonical: "/tonight" },
  robots: { index: false, follow: false },
  openGraph: { title: "Vibes", description: "Plan a night with your friends.", type: "website", url: "/tonight", images: [{ url: "/tonight/opengraph-image", width: 1200, height: 630, alt: "Vibes on PUBMAXX" }] },
  twitter: { card: "summary_large_image", title: "Vibes", description: "Plan a night with your friends.", images: ["/tonight/opengraph-image"] },
};

export const runtime = "nodejs";

// The server cannot see the saved destination or how much space the last visit's nights occupied.
const nightsOpening = `(function () {
  try {
    var script = document.currentScript;
    var read = function (key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
    var wait = read("pubmax:vibes-nights-wait")?.["top:upcoming"];
    var area = read("pubmax:map-chosen-area:v1");
    var away = area?.kind ? area.kind !== "near-me" && (area.kind !== "city" || area.cityId !== "london")
      : read("pubmax:destination-intent:v1");
    if (!script.dataset.city && away) script.dataset.vibesAway = "";
    if (wait?.count > 0 || (wait?.count !== 0 && Object.keys(localStorage).some(key => /^sb-.+-auth-token$/.test(key)))) {
      script.dataset.vibesHold = "nights";
      if (wait?.height > 0) document.documentElement.style.setProperty("--vibes-nights-hold", wait.height + "px");
    }
  } catch {}
})();`;

export default async function TonightPage(props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const search = await props?.searchParams;
  if (search?.unsubscribe === "1") {
    return <Unsubscribe />;
  }
  const now = new Date().getTime();
  const day = parseOutDate(typeof search?.day === "string" ? search.day : null, now);
  const hostEnabled = canRunHostedOutings();
  if (hostEnabled && typeof search?.gather === "string") {
    const partners = search.gather === "new"
      ? await (await import("@/lib/outingTables.server")).tablePartners().catch(() => []) : [];
    return <HostedNights planHref={nightPlanHref(day, now)} day={day} partners={partners} key={JSON.stringify([search.gather, search.club, search.registration])}
      id={search.gather} club={typeof search.club === "string" ? search.club : undefined}
      embedded={search.registration === "1"} account={isSupabaseConfigured()} />;
  }
  if (search?.import === "1") {
    const { publicVibesDates } = await import("@/lib/publicVibesDates.server");
    return <main id="main" className="listingPage">
      <ListingImport planHref={nightPlanHref(day, now)} dates={await publicVibesDates(now)} />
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
  const city = typeof search?.city === "string" ? parseCityId(search.city) : null;
  const to = search && isNightAreaSlug(search.to) ? search.to : null;
  const opening = search?.nights !== "all" && search?.period !== "past"
    ? <script nonce={(await headers()).get("x-nonce") ?? undefined} data-city={city ?? undefined}
      suppressHydrationWarning dangerouslySetInnerHTML={{ __html: nightsOpening }} /> : null;
  return <TonightClient opening={opening} pubPhotos={pubPlacePhotos()} place={place} city={city} to={to}
    initialListings={{ hostEnabled, whatsOn, out: initialTonightOutAnswer(out, now), renderedAt: now }} zoneIndex={zoneIndex} walks={walks} full={search?.nights === "all"} past={search?.period === "past"} />;
}
