import Link from "next/link";
import { useState } from "react";
import { usePassportRead, type PassportOverlapRead } from "@/components/profile/PassportData";
import PassportMutualVote from "@/components/profile/PassportMutualVote";
import { Button } from "@/components/ui/button";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { SearchField } from "@/components/ui/search-field";
import { profilePath } from "@/lib/appLink";
import { authedActionFetch } from "@/lib/authedFetch";
import { BEEN_HERE_LIST } from "@/lib/beenHere";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { diaryVisitedOnLabel, type DiaryEntryDTO } from "@/lib/diary";
import { collectPlaces, diaryDishes, savedPubVote, searchDiary } from "@/lib/outingPlaces";
import { normalizeHandle } from "@/lib/profileHandle";
import type { BeenVenue } from "@/lib/profilePassport";
import { discardBody } from "@/lib/responseBody";
import type { SavedPubDTO } from "@/lib/savedPubs";
import type { SocialPubRankingEntry } from "@/lib/socialPubRankings";
import { normalizeSearchText } from "@/lib/textSlug";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { wantedPendingLabel, type WantedDTO } from "@/lib/wanted";
import type { ZonePintIndex } from "@/lib/zones";
import MapDoorLink from "@/components/nav/MapDoorLink";
import { lazyPanel } from "@/components/map/lazyPanel";
import PubRow from "@/components/pubs/PubRow";
import NextNight from "./NextNight";

const NearbyPubs = lazyPanel(() => import("./NearbyPubs"), "Nearby pubs did not open.");

export type PersonalRecords = { entries: DiaryEntryDTO[]; wanteds: WantedDTO[] };
type Places = ReturnType<typeof collectPlaces>["places"];

function SharedSaves({ friend, places }: { friend: string; places: Places }) {
  const overlap = usePassportRead<PassportOverlapRead>("overlap", friend);
  if (overlap.status === "loading") return <p role="status">Checking shared saves.</p>;
  if (overlap.status === "unavailable") return <ReadUnavailable subject="your shared saves" onRetry={overlap.retry} />;
  if (!overlap.body) return <p role="status">You can compare saves once you both follow each other.</p>;
  const saved = new Set(places.filter((row) => row.saved).map((row) => row.venueId));
  const common = overlap.body.wantToTry.filter((row) => saved.has(row.venueId) && !isVerifiedClosedVenue(row.venueId));
  if (common.length < 2) return <p role="status">
    {common[0] && <>You both saved <Link<string> prefetch={false} href={venueMapUrl(common[0].venueId)}>{common[0].venueName}</Link>. </>}
    You need two pubs in common on your Wanted lists to start a vote.
  </p>;

  async function stillShared(choices: string[], signal: AbortSignal) {
    const res = await authedActionFetch(`/api/profiles/${encodeURIComponent(friend)}/overlap`, { cache: "no-store", signal }, { requiresIdentity: true });
    if (!res.ok) {
      const accessLost = res.status === 403 || res.status === 404;
      discardBody(res);
      if (accessLost) return false;
      throw new Error("Overlap unavailable");
    }
    const body: PassportOverlapRead = await res.json();
    return !!savedPubVote(places, new Set(body.wantToTry.map((row) => row.venueId)), choices);
  }
  return (
    <PassportMutualVote venues={common} stillShared={stillShared}>
      <p className="myListNote">{common.map((row) => row.venueName).join(" · ")}</p>
    </PassportMutualVote>
  );
}

function CompareSaves({ places, handle }: { places: Places; handle: string }) {
  const [query, setQuery] = useState("");
  const [friend, setFriend] = useState("");
  const target = normalizeHandle(query);
  return <details className="myPlacesSection">
    <summary>Compare saves with a friend</summary>
    <p className="myListNote">Only pubs on both Wanted lists can go to a vote. Your diary stays private.</p>
    <form onSubmit={(event) => { event.preventDefault(); setFriend(target); }}>
      <SearchField label="Friend’s handle" placeholder="Friend’s handle" autoComplete="off" value={query}
        onChange={(next) => { setQuery(next); setFriend(""); }} />
      <Button type="submit" variant="secondary" disabled={!target || target === handle || target !== query.trim().toLowerCase().replace(/^@/, "")}>Compare</Button>
    </form>
    {friend && <SharedSaves key={friend} friend={friend} places={places} />}
  </details>;
}

export default function MyPlaces({ records, saved, ranked, visited, handle, userId, zoneIndex }: {
  records: PersonalRecords; saved: SavedPubDTO[]; ranked: SocialPubRankingEntry[]; visited: BeenVenue[];
  handle: string; userId: string; zoneIndex: ZonePintIndex | null;
}) {
  const [query, setQuery] = useState("");
  const [discover, setDiscover] = useState(false);
  const entries = records.entries.filter((entry) => entry.ownerUserId === userId);
  const { places, pending } = collectPlaces(saved.filter((row) => row.listType !== BEEN_HERE_LIST), entries, ranked, records.wanteds, visited);
  const matches = new Map(searchDiary(entries, query).map((entry) => [entry.id, entry]));
  const needle = normalizeSearchText(query);
  const been = new Set(visited.map((row) => canonicalBundledVenueId(row.venueId)));
  const shown = places.filter((row) => normalizeSearchText(row.venueName).includes(needle) || row.visits.some((visit) => matches.has(visit.id)));
  return <>
    <SearchField value={query} onChange={setQuery} label="Search your places" placeholder="Find a place, dish or tag" autoComplete="off" />
    <details className="myPlacesSection" onToggle={(e) => setDiscover(e.currentTarget.open)}>
      <summary>Find nearby pubs for the group</summary>
      {discover && <NearbyPubs />}
    </details>
    <CompareSaves places={places} handle={handle} />
    <NextNight handle={handle} saved={new Set(places.filter((row) => row.saved).map((row) => row.venueId))} />
    {shown.length > 0 ? <RowList label="All places">
      {shown.map((row) => {
        const count = row.visits.length;
        const line = [
          row.saved && "Saved",
          count ? `${count} ${count === 1 ? "visit" : "visits"}` : been.has(row.venueId) && "Been",
          row.rank && `Rank ${row.rank}`,
        ].filter(Boolean).join(" · ");
        const dates = row.visits.flatMap((visit) => {
          const entry = matches.get(visit.id);
          return entry ? [[diaryVisitedOnLabel(visit.visitedOn), ...(needle ? diaryDishes(entry.review) : [])].join(" · ")] : [];
        });
        return <PubRow zoneIndex={zoneIndex} key={row.venueId} venueId={row.venueId} href={venueMapUrl(row.venueId)} name={row.venueName}
          line={[line, ...dates].join(" · ")} />;
      })}
    </RowList> : <p className="myListNote" role="status">{places.length ? "No places match that search." : "Save a place or log a visit on the map."}</p>}
    {pending.length > 0 && <RowList label="Still to match">
      {records.wanteds.filter((item) => pending.includes(item.id)).map((item) =>
        <RowListItem key={item.id} title={wantedPendingLabel(item.rawPaste)} meta="Still to match" href={`${profilePath(handle)}#wanted`} />)}
    </RowList>}
    <nav className="myPlacesLinks" aria-label="Manage my places">
      <Button asChild variant="secondary"><MapDoorLink>Find a place</MapDoorLink></Button>
      <Button asChild variant="secondary"><Link<string> prefetch={false} href={`${profilePath(handle)}#diary`}>Private diary</Link></Button>
      <Button asChild variant="secondary"><Link<string> prefetch={false} href={`${profilePath(handle)}#wanted`}>Wanted</Link></Button>
    </nav>
  </>;
}
