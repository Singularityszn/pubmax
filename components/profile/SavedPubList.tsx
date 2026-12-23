"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import MapDoorLink from "@/components/nav/MapDoorLink";
import EmptyState from "@/components/ui/empty-state";
import { normalizeHandle } from "@/lib/profiles";
import { formatSavedVenueCount } from "@/lib/savedListPresentation";
import { BUILT_IN_LIST_TYPES } from "@/lib/savedListPolicy";
import { savedListPath } from "@/lib/savedListUrl";
import {
  type FollowedSavedListDTO,
  type ListType,
  type SavedPubDTO,
} from "@/lib/savedPubs";

// Null groups leave the list unknown, whether the read is pending or failed.
// Only an answered read may show an empty-list hint.
type SavedPubListProps = {
  ownerHandle?: string;
  groups: Partial<Record<ListType, SavedPubDTO[]>> | null;
  error?: ReactNode;
  followedLists?: FollowedSavedListDTO[];
  /**
   * Whether the reader owns these lists. An owner with none is told how to
   * start one; a visitor on somebody else's empty lists meets no section at
   * all, because "save a venue to start a list" is advice to the wrong person
   * and a section that opens on an empty state says nothing (taste plan).
   */
  isOwner?: boolean;
};

function formatCount(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export default function SavedPubList({
  ownerHandle,
  groups,
  error,
  followedLists = [],
  isOwner = true,
}: SavedPubListProps) {
  const owner = normalizeHandle(ownerHandle);
  if (groups === null) {
    return (
      <>
        <section className="savedSection" aria-labelledby="savedHeading" aria-busy={!error}>
          <h2 id="savedHeading" className="savedHeading">
            Saved venues
          </h2>
          {error}
        </section>
        <FollowedLists lists={followedLists} />
      </>
    );
  }
  // Render built-ins in canonical order, then any custom list names the handle has
  // actually used. Custom lists are first-class B3 list names, not filtered out.
  const builtIns = BUILT_IN_LIST_TYPES.filter((t) => (groups[t]?.length ?? 0) > 0);
  const builtInSet = new Set<string>(BUILT_IN_LIST_TYPES);
  const custom = Object.keys(groups)
    .filter((t) => !builtInSet.has(t) && (groups[t]?.length ?? 0) > 0)
    .sort((a, b) => a.localeCompare(b));
  const populated = [...builtIns, ...custom];

  if (populated.length === 0 && !isOwner) {
    return <FollowedLists lists={followedLists} />;
  }

  if (populated.length === 0) {
    return (
      <>
        <section className="savedSection" aria-labelledby="savedHeading">
          <h2 id="savedHeading" className="savedHeading">
            Saved venues
          </h2>
          <EmptyState
            title="No saved venues yet."
            mascot="heart"
            action={<MapDoorLink>Open the map</MapDoorLink>}
          >
            Save a venue from the map to start a list. Favourites, want-to-try,
            whatever you call it.
          </EmptyState>
        </section>
        <FollowedLists lists={followedLists} />
      </>
    );
  }

  return (
    <>
      <section className="savedSection" aria-labelledby="savedHeading">
        <h2 id="savedHeading" className="savedHeading">
          Saved venues
        </h2>
        <div className="savedLists">
          {populated.map((listType) => {
            const venues = groups[listType] ?? [];
            return (
              <div className="savedList" key={listType}>
                <h3 className="savedListName">
                  {owner ? (
                    <Link<string>
                      className="savedListNameLink"
                      href={savedListPath(owner, listType)}
                    >
                      {listType}
                    </Link>
                  ) : (
                    listType
                  )}
                  <span className="savedListCount" aria-hidden="true">
                    {" "}
                    · {venues.length}
                  </span>
                </h3>
                <ul className="savedListItems">
                  {venues.map((venue) => (
                    <li className="savedItem" key={`${venue.venueId}:${listType}`}>
                      <Link<string> className="savedItemVenue" href={venue.venueMapUrl}>
                        {venue.venueName}
                      </Link>
                      {venue.note ? <span className="savedItemNote">{venue.note}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>
      <FollowedLists lists={followedLists} />
    </>
  );
}

function FollowedLists({ lists }: { lists: FollowedSavedListDTO[] }) {
  if (lists.length === 0) return null;

  return (
    <section className="followedListsSection" aria-labelledby="followedListsHeading">
      <h2 id="followedListsHeading" className="savedHeading">
        Followed lists
      </h2>
      <div className="followedLists">
        {lists.map((list) => (
          <article className="followedList" key={`${list.ownerHandle}:${list.listType}`}>
            <div className="followedListTop">
              <Link<string> className="followedListName" href={list.listUrl}>
                {list.listType}
              </Link>
              <Link<string> className="followedListAuthor" href={list.ownerProfileUrl}>
                By @{list.ownerHandle}
              </Link>
            </div>
            <p className="followedListCounts">
              {formatSavedVenueCount(list.savedCount)} ·{" "}
              {formatCount(list.followerCount, "follower", "followers")}
            </p>
          </article>
        ))}
      </div>
    </section>
  );
}
