import type { Metadata, Route } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import JsonLd from "@/components/seo/JsonLd";
import Screen from "@/components/ui/screen";
import { isVibesListingTime } from "@/lib/vibesHref";
import { meetingPubs, publicVibesDates, readVibesDate } from "@/lib/publicVibesDates.server";
import { loadVibesListing, presentVibesListing } from "@/lib/vibesListing.server";
import ListingPage from "./ListingPage";

export const runtime = "nodejs";
type Props = {
  params: Promise<{ listingId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function resolveDate({ params, searchParams }: Props) {
  const [{ listingId }, query] = await Promise.all([params, searchParams]);
  const { at, on } = query;
  if (!listingId || listingId.length > 200 || Array.isArray(at) || Array.isArray(on) || (at !== undefined && on !== undefined)) return null;
  const { date, publication, now } = await readVibesDate(listingId);
  if (date && (on !== undefined || (at !== undefined && !isVibesListingTime(at)))) return null;
  const moved = date && at !== undefined && Date.parse(at) !== Date.parse(date.event.startsAt);
  return { listingId, at, on, night: typeof query.night === "string" ? query.night : undefined, date, publication, now, moved, importing: query.import === "1", clean: !moved && Object.keys(query).every(key => key === "at") };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const resolved = await resolveDate(props);
  if (!resolved?.date || !resolved.clean) return { title: "A night at the pub", robots: { index: false, follow: false } };
  const { title, venue, startsAt, url } = resolved.date.event;
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "full", timeStyle: "short" });
  const description = `${title} at ${venue.name} on ${day.format(new Date(startsAt))}. See the pub and plan where to meet.`;
  return {
    title, description, alternates: { canonical: url }, robots: { index: true, follow: true },
    openGraph: { title, description, url, type: "website" }, twitter: { title, description, card: "summary" },
  };
}

export default async function Page(props: Props) {
  const resolved = await resolveDate(props);
  if (!resolved) notFound();
  const { listingId, at, on, night, date, publication, now, clean, importing } = resolved;
  if (publication === "cancelled") return <main className="pageWrap">
    <Screen title="This event was cancelled" primary={<Link href="/tonight">Back to Vibes</Link>} />
  </main>;
  if (date && resolved.moved) return <main className="pageWrap">
    <Screen title="The event time has changed" primary={<Link<string> href={new URL(date.event.url).pathname as Route} prefetch={false}>Check the new time</Link>} />
  </main>;
  if (!date && publication && publication !== "approved") notFound();
  if (!date) {
    const listing = await loadVibesListing(listingId, { at, on, night }, now);
    if (!listing) notFound();
    return <ListingPage listing={listing} imports={importing ? await publicVibesDates(now) : undefined} />;
  }
  const { event, row, venue, index } = date;
  const [listing, pubs, imports] = await Promise.all([
    presentVibesListing(row, venue, index, now, night), importing ? [] : meetingPubs(date), importing ? publicVibesDates(now) : undefined,
  ]);
  return <>
    {clean && <JsonLd nonce={(await headers()).get("x-nonce") ?? undefined} data={{
      "@context": "https://schema.org", "@type": "Event", name: event.title, url: event.url,
      startDate: event.startsAt, endDate: event.endsAt, eventStatus: "https://schema.org/EventScheduled",
      location: { "@type": "Place", name: event.venue.name, address: event.venue.address },
    }} />}
    <ListingPage listing={listing} event={event} pubs={pubs} imports={imports} />
  </>;
}
