"use client";

import { Bookmark, ChevronRight, CirclePoundSterling, PencilLine, Share } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { startTransition, Suspense, use, useActionState, useContext, type ReactNode } from "react";
import { PubVisitContext } from "@/components/savedpubs/PubVisitContext";
import { Button } from "@/components/ui/button";
import type { ListedPub } from "@/lib/cheaperListedPint";
import type { CheaperNearby } from "@/lib/cheaperNearbyMatch";
import { formatGbp } from "@/lib/formatGbp";
import { ICON_SIZE } from "@/lib/iconScale";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";
import { buildVenueShareText } from "@/lib/shareArtifacts";
import { recordShare, shareNightObject } from "@/lib/shareSheet";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { countVenueSignal } from "@/lib/venueCounts";

type Pub = Omit<ListedPub, "priceGbp"> & { priceGbp: number | null };

async function sharePub(pub: Pub) {
  const url = new URL(`/pubs/${encodeURIComponent(pub.id)}`, PRODUCTION_SITE_ORIGIN).href;
  const outcome = await shareNightObject({
    title: pub.name, url, surface: "venue",
    text: buildVenueShareText({ name: pub.name, cheapestPintGbp: pub.priceGbp }),
  });
  if (outcome === "shared" || outcome === "whatsapp") countVenueSignal(pub.id, "shared");
  if (outcome !== "failed") return null;
  try {
    await navigator.clipboard.writeText(url);
    recordShare("venue", "copy");
    countVenueSignal(pub.id, "shared");
    return "Pub link copied.";
  } catch {
    return "Couldn’t share the link. Copy it from the address bar.";
  }
}

async function findCheaper(pub: Pub): Promise<CheaperNearby | "failed" | null> {
  if (pub.priceGbp === null) return null;
  try {
    const { findCheaperListedPint } = await import("@/lib/cheaperListedPint");
    return await findCheaperListedPint({ ...pub, priceGbp: pub.priceGbp });
  } catch {
    return "failed";
  }
}

/** Shows a button only when there is a price to beat. It never shows beside an estimate. */
function WithPrice({ priceGbp, children }: { priceGbp: Promise<number | null>; children: ReactNode }) {
  return use(priceGbp) === null ? null : children;
}

/**
 * `shownPriceGbp` is the price that the map shows. A tap waits for it, so a share never states an older one.
 * With `listsCheaper` the page already compares the pubs nearby, so a second search never gives a second answer.
 */
export default function PubPageActions({ pub, listsCheaper = false, logHref, shownPriceGbp }: {
  pub: Pub; listsCheaper?: boolean; logHref?: Route; shownPriceGbp: Promise<number | null>;
}) {
  const visit = useContext(PubVisitContext);
  const [nearby, search, searching] = useActionState(async () => findCheaper({ ...pub, priceGbp: await shownPriceGbp }), undefined);
  const [feedback, share, sharing] = useActionState(async () => sharePub({ ...pub, priceGbp: await shownPriceGbp }), null);
  const cheaper = (
    <Button type="button" variant="ghost" size="sm" disabled={searching} onClick={() => startTransition(search)}>
      <span className="pubPage__choice">
        <CirclePoundSterling aria-hidden="true" size={ICON_SIZE.control} />
        Find cheaper nearby
      </span>
    </Button>
  );
  return (
    <div className="pubPage__shortcuts">
      <div className="pubPage__choices" role="group" aria-label="Pub actions">
        {visit && (
          <Button type="button" variant="ghost" size="sm" aria-pressed={visit.saved} aria-disabled={visit.busy}
            onClick={visit.press}>
            <span className="pubPage__choice">
              <Bookmark aria-hidden="true" size={ICON_SIZE.control} fill={visit.saved ? "currentColor" : "none"} />
              Want to visit
            </span>
          </Button>
        )}
        <Button type="button" variant="ghost" size="sm" disabled={sharing} onClick={() => startTransition(share)}>
          <span className="pubPage__choice">
            <Share aria-hidden="true" size={ICON_SIZE.control} />
            Send to mates
          </span>
        </Button>
        {logHref && (
          <Button asChild variant="ghost" size="sm">
            <Link<string> href={logHref} prefetch={false}>
              <span className="pubPage__choice">
                <PencilLine aria-hidden="true" size={ICON_SIZE.control} />
                {LOG_PRICE_DOOR_LABEL}
              </span>
            </Link>
          </Button>
        )}
        {listsCheaper ? null : pub.priceGbp !== null ? cheaper : (
          <Suspense fallback={null}>
            <WithPrice priceGbp={shownPriceGbp}>{cheaper}</WithPrice>
          </Suspense>
        )}
      </div>
      <div role="status">
        {visit?.message && <p>{visit.message}</p>}
        {visit?.listHref && (
          <Link<string> href={visit.listHref} prefetch={false} className="pubPage__result">
            <span>Saved to <strong>Want to Visit</strong></span>
            <span>View list <ChevronRight aria-hidden="true" size={ICON_SIZE.inline} /></span>
          </Link>
        )}
        {searching ? <p>Checking nearby pints…</p>
          : nearby === "failed" ? <p>Couldn’t load nearby prices. Try again.</p>
          : nearby === null ? <p>No listed pint at least 20p cheaper within 1.5 km.</p>
          : nearby ? (
            <Link href={`/pubs/${encodeURIComponent(nearby.venueId)}`} prefetch={false} className="pubPage__result">
              <span><strong>{nearby.name}</strong> · {nearby.km < 0.05 ? "Under 0.1" : nearby.km.toFixed(1)} km away</span>
              <span><strong>{formatGbp(nearby.evidence.priceGbp)}</strong> <ChevronRight aria-hidden="true" size={ICON_SIZE.inline} /></span>
            </Link>
          ) : null}
        {feedback && <p>{feedback}</p>}
      </div>
    </div>
  );
}
