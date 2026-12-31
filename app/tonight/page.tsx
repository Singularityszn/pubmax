import type { Metadata } from "next";
import { headers } from "next/headers";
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
import { pubPlacePhotos } from "@/components/listing/placePhotoRules";
import TonightClient from "./TonightClient";
import { WALK_POSTER, walkPosterCandidates } from "./walkPoster";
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

// The server cannot see a saved destination or the space taken by the last visit's nights.
// Scope these hints to the walk beside the script, never a later client navigation.
// A person who is about to see the walk gets its poster asked for now. A person held on the wait downloads no poster.
// The screen height comes from a media query. `innerHeight` forces a layout here, and Chrome then paints the page half parsed.
const walkOpening = `(function () {
  try {
    var script = document.currentScript;
    var read = function (key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
    var wait = read("pubmax:vibes-nights-wait")?.["top:upcoming"];
    var area = read("pubmax:map-chosen-area:v1");
    var away = area?.kind ? area.kind !== "near-me" && (area.kind !== "city" || area.cityId !== "london")
      : read("pubmax:destination-intent:v1");
    if (!script.dataset.city && away) script.dataset.vibesHold = "wait";
    else if (wait?.count > 0) {
      script.dataset.vibesHold = "nights";
      if (wait.height > 0) document.documentElement.style.setProperty("--vibes-nights-hold", wait.height + "px");
    } else if (wait?.count === 0) script.dataset.vibesHold = "in";
    else {
      for (var i = 0; i < localStorage.length; i++) {
        if (/^sb-.+-auth-token$/.test(localStorage.key(i))) { script.dataset.vibesHold = "wait"; break; }
      }
    }
    var hold = script.dataset.vibesHold;
    if (script.dataset.poster && hold !== "wait" && !(hold === "nights" && matchMedia("(max-height: " + wait.height + "px)").matches)) {
      var link = document.createElement("link");
      link.rel = "preload";
      link.as = "image";
      link.fetchPriority = "high";
      link.imageSrcset = script.dataset.poster;
      link.imageSizes = script.dataset.posterSizes;
      document.head.appendChild(link);
    }
  } catch {}
})();`;

export default async function TonightPage(props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const search = await props?.searchParams;
  if (search?.unsubscribe === "1") {
    return <Unsubscribe />;
  }
  const hostEnabled = canRunHostedOutings();
  if (hostEnabled && typeof search?.gather === "string") {
    const partners = search.gather === "new"
      ? await (await import("@/lib/outingTables.server")).tablePartners().catch(() => []) : [];
    return <HostedNights partners={partners} key={JSON.stringify([search.gather, search.club, search.registration])}
      id={search.gather} club={typeof search.club === "string" ? search.club : undefined}
      embedded={search.registration === "1"} account={isSupabaseConfigured()} />;
  }
  const now = new Date().getTime();
  if (search?.import === "1") {
    const { publicVibesDates } = await import("@/lib/publicVibesDates.server");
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
  const city = typeof search?.city === "string" ? parseCityId(search.city) : null;
  const to = search && isNightAreaSlug(search.to) ? search.to : null;
  const showWalk = walks.length > 0 && !place && !to && (!city || city === "london")
    && search?.nights !== "all" && search?.period !== "past";
  const opening = showWalk ? <script nonce={(await headers()).get("x-nonce") ?? undefined} data-city={city ?? undefined}
    data-poster={walkPosterCandidates(walks.find((walk) => walk.stops.length > 0)?.stops[0]?.imageUrl)} data-poster-sizes={WALK_POSTER.sizes}
    suppressHydrationWarning dangerouslySetInnerHTML={{ __html: walkOpening }} /> : null;
  return <TonightClient opening={opening} pubPhotos={pubPlacePhotos()} place={place} city={city} to={to}
    initialListings={{ hostEnabled, whatsOn, out: initialTonightOutAnswer(out, now), renderedAt: now }} zoneIndex={zoneIndex} walks={walks} full={search?.nights === "all"} past={search?.period === "past"} />;
}
