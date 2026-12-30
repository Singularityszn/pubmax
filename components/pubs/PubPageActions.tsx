"use client";

import { Bookmark, ChevronRight, CircleEuro, CirclePoundSterling, PencilLine, Share } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { startTransition, Suspense, use, useActionState, useContext, type ReactNode } from "react";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { PubVisitContext } from "@/components/savedpubs/PubVisitContext";
import MovingText from "@/components/motion/MovingText";
import { Button } from "@/components/ui/button";
import type { ListedPub } from "@/lib/cheaperListedPint";
import type { CheaperNearby } from "@/lib/cheaperNearbyMatch";
import { CHEAPER_NEARBY_KM, CHEAPER_NEARBY_MIN_SAVING } from "@/lib/cheaperNearbyLimits";
import { currencyForVenueId, formatMoney } from "@/lib/formatGbp";
import { ICON_SIZE } from "@/lib/iconScale";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";
import { sendPubHref } from "@/lib/messageVenueId";
import { SAVED_HOME, squash, throwTo } from "@/lib/motionPath";
import { sharePubLink } from "@/lib/sharePubLink";

type Pub = Omit<ListedPub, "priceGbp"> & { priceGbp: number | null };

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
 * With `sendsMessages` a signed-in tap opens the mate list. Everyone else gets the share sheet.
 * With `listsCheaper` the page already compares the pubs nearby, so a second search never gives a second answer.
 */
export default function PubPageActions({ pub, compact = false, listsCheaper = false, sendsMessages = false, logHref, shownPriceGbp }: {
  pub: Pub; compact?: boolean; listsCheaper?: boolean; sendsMessages?: boolean; logHref?: Route; shownPriceGbp: Promise<number | null>;
}) {
  const visit = useContext(PubVisitContext);
  const viewerSession = useViewerSession();
  const [nearby, search, searching] = useActionState(async () => findCheaper({ ...pub, priceGbp: await shownPriceGbp }), undefined);
  const [feedback, share, sharing] = useActionState(async () => sharePubLink({ ...pub, priceGbp: await shownPriceGbp }), null);
  const currency = currencyForVenueId(pub.id);
  const CurrencyIcon = currency === "EUR" ? CircleEuro : CirclePoundSterling;
  const minimumSaving = `${CHEAPER_NEARBY_MIN_SAVING}${currency === "EUR" ? "c" : "p"}`;
  const cheaper = (
    <Button type="button" variant="ghost" size="sm" disabled={searching} onClick={() => startTransition(search)}>
      <span className="pubPage__choice">
        <CurrencyIcon aria-hidden="true" size={ICON_SIZE.control} />
        Find cheaper nearby
      </span>
    </Button>
  );
  const sendLabel = (
    <span className="pubPage__choice">
      <Share aria-hidden="true" size={ICON_SIZE.control} />
      {compact && !viewerSession.signedIn ? "Share pub" : "Send to mates"}
    </span>
  );
  const send = sendsMessages && viewerSession.signedIn ? (
    <Button asChild variant="ghost" size="sm">
      <Link<string> href={sendPubHref(pub.id)} prefetch={false}>{sendLabel}</Link>
    </Button>
  ) : (
    <Button type="button" variant="ghost" size="sm" disabled={sharing} onClick={() => startTransition(share)}>
      {sendLabel}
    </Button>
  );
  return (
    <div className="pubPage__shortcuts">
      <div className="pubPage__choices" role="group" aria-label="Pub actions">
        {visit && (
          <Button type="button" variant="ghost" size="sm" aria-pressed={visit.saved} aria-disabled={visit.busy}
            onClick={async (event) => {
              const icon = event.currentTarget.querySelector("svg");
              if (!visit.busy) squash(icon);
              if (await visit.press()) throwTo(icon, SAVED_HOME);
            }}>
            <span className="pubPage__choice">
              <Bookmark aria-hidden="true" size={ICON_SIZE.control} fill={visit.saved ? "currentColor" : "none"} />
              {compact ? <MovingText>{visit.saved ? "Saved" : "Save"}</MovingText> : "Want to visit"}
            </span>
          </Button>
        )}
        {!compact && send}
        {logHref && (
          <Button asChild variant="ghost" size="sm">
            <Link<string> href={logHref} prefetch={false}>
              <span className="pubPage__choice">
                <PencilLine aria-hidden="true" size={ICON_SIZE.control} />
                {compact ? "Log price" : LOG_PRICE_DOOR_LABEL}
              </span>
            </Link>
          </Button>
        )}
        {compact && send}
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
          : nearby === null ? <p>No listed pint at least {minimumSaving} cheaper within {CHEAPER_NEARBY_KM} km.</p>
          : nearby ? (
            <Link href={`/pubs/${encodeURIComponent(nearby.venueId)}`} prefetch={false} className="pubPage__result">
              <span><strong>{nearby.name}</strong> · {nearby.km < 0.05 ? "Under 0.1" : nearby.km.toFixed(1)} km away</span>
              <span><strong>{formatMoney(nearby.evidence.priceGbp, currency)}</strong> <ChevronRight aria-hidden="true" size={ICON_SIZE.inline} /></span>
            </Link>
          ) : null}
        {feedback && <p>{feedback}</p>}
      </div>
    </div>
  );
}
