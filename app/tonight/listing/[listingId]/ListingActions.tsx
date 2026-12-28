"use client";

import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronLeft, ExternalLink, MoreHorizontal, Share } from "lucide-react";
import { useState } from "react";
import { ReadyButton } from "@/components/ui/ready-button";
import { EventRsvpButton } from "@/components/vibes/EventRsvpButton";
import type { ListingOccurrence } from "@/lib/listingRsvp";
import { shareViaNativeSheet } from "@/lib/nativeShare";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { isUserCancelledShare } from "@/lib/venueShare";

function ListingRsvpSlot({ sourceHref }: { sourceHref: string | null }) {
  return sourceHref ? (
    <a className="listingAction listingActionPrimary pressable" data-primary-action=""
      href={sourceHref} target="_blank" rel="noopener noreferrer">
      <ExternalLink size={ICON_SIZE.inline} aria-hidden="true" />View listing
    </a>
  ) : <span className="listingAction">Source link unavailable</span>;
}

function useListingShare(title: string, href: string) {
  const [notice, setNotice] = useState("");
  async function share() {
    setNotice("");
    const input = { title, text: title, url: new URL(href, PRODUCTION_SITE_ORIGIN).href };
    const native = await shareViaNativeSheet(input);
    if (native !== "unavailable") return;
    if (navigator.share) {
      try { await navigator.share(input); return; }
      catch (error) { if (isUserCancelledShare(error)) return; }
    }
    try { await navigator.clipboard.writeText(input.url); setNotice("Link copied."); }
    catch { setNotice("Could not copy the link. You can copy it from the address bar."); }
  }
  return { share, notice };
}

export function ListingToolbar({ title, href }: { title: string; href: string }) {
  const { share, notice } = useListingShare(title, href);
  return <>
    <div className="listingTop">
      <Link className="listingRound pressable" href="/tonight" aria-label="Back to Vibes"><ChevronLeft size={20} aria-hidden="true" /></Link>
      <ReadyButton type="button" className="listingRound pressable" aria-label="Share listing" onClick={share}><Share size={20} aria-hidden="true" /></ReadyButton>
    </div>
    {notice ? <p className="listingShareNotice" role="status">{notice}</p> : null}
  </>;
}

export default function ListingActions({ title, href, occurrence, sourceHref, pubHref }: {
  title: string; href: string; occurrence: ListingOccurrence | null; sourceHref: string | null; pubHref: Route | null;
}) {
  const { share, notice } = useListingShare(title, href);
  const router = useRouter();
  function signIn() {
    router.push<string>(`/login?mode=signin&from=${encodeURIComponent(href)}` as Route);
  }
  return <>
    {occurrence ? <div className="listingRsvp"><EventRsvpButton occurrence={occurrence} onSignIn={signIn} /></div> : null}
    <div className={`listingActions${occurrence ? " listingActions--rsvp" : ""}`}>
      {occurrence ? null : <ListingRsvpSlot sourceHref={sourceHref} />}
      <ReadyButton type="button" className="listingAction pressable" onClick={share}><Share size={ICON_SIZE.inline} aria-hidden="true" />Share</ReadyButton>
      <Link<string> className="listingAction pressable" href={pubHref ?? "/feedback"} aria-label={pubHref ? "More about this pub" : "Report a problem"} prefetch={false}>
        <MoreHorizontal size={ICON_SIZE.inline} aria-hidden="true" />More
      </Link>
    </div>
    {notice ? <p className="listingShareNotice" role="status">{notice}</p> : null}
  </>;
}
