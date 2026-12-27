"use client";

import Link from "next/link";

import BusinessWeek from "@/components/business/BusinessWeek";
import PubNights from "@/components/business/PubNights";
import PubOffers from "@/components/business/PubOffers";
import type { BusinessRead } from "@/components/business/useBusinessRead";
import type { PubGuestRewards } from "@/lib/pubRewards";

import "./businessYourPage.css";

/** What drinkers see of this pub, and how many of them looked. */
export default function BusinessYourPage({ venueId, offers }: { venueId: string; offers: BusinessRead<PubGuestRewards> }) {
  return (
    <div className="businessYourPage">
      <div className="businessShown">
        <PubNights venueId={venueId} />
        {offers.data ? <PubOffers venueId={venueId} rewards={offers.data.rewards} onChange={offers.refresh} /> : null}
        <Link className="businessLink" href={`/pubs/${venueId}`} target="_blank">See your page</Link>
      </div>
      <BusinessWeek venueId={venueId} />
    </div>
  );
}
