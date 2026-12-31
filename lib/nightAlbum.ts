import { offlineOrMessage } from "@/lib/apiErrorMessage";
import type { NightStoryWorkspace } from "@/lib/nightMemoryStore";

/** The Story workspace as the browser reads it. */
export type StoryWorkspace = Pick<NightStoryWorkspace, "moments" | "contributors" | "caller"> & {
  story: { id: string; memoryId?: string; title: string; summary: string; status: "draft" | "published"; visibility: string; publishedMomentIds?: string[]; membership?: { role: "host" | "editor" | "contributor"; status: "invited" | "accepted" | "removed"; joinedAt: string | null } };
};

export type AlbumPhoto = {
  id: string;
  url: string | null;
  caption: string;
  altText: string;
  venueId: string | null;
  venueName: string | null;
  mine: boolean;
  /** Somebody other than its owner can see it. */
  shown: boolean;
};

export type AlbumPerson = { key: string; name: string; mine: boolean; photos: AlbumPhoto[] };

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** A failure in words. A lost connection throws the browser's own text, which is not for people. */
export function failureLine(cause: unknown, fallback: string): string {
  const known = cause instanceof Error && !(cause instanceof TypeError) && cause.message;
  return offlineOrMessage(known || fallback);
}

/**
 * A draft shows a photo to the night once its owner approves it. A published
 * Story shows what it published, and a host's own photo needs no approval there.
 */
function isShown({ story }: StoryWorkspace, { id, consent }: StoryWorkspace["moments"][number]): boolean {
  if (story.status === "draft") return consent === "approved";
  return consent !== "withdrawn" && Boolean(story.publishedMomentIds?.includes(id));
}

/** Everyone who accepted, you first, each with the photos this viewer may see. */
export function albumPeople(workspace: StoryWorkspace): AlbumPerson[] {
  const people = new Map<string, AlbumPerson>([["", { key: "", name: "You", mine: true, photos: [] }]]);
  for (const { handle, status, isCaller } of workspace.contributors) {
    if (handle && status === "accepted" && !isCaller) {
      people.set(handle, { key: handle, name: handle, mine: false, photos: [] });
    }
  }
  for (const moment of workspace.moments) {
    if (!moment.hasPhoto) continue;
    const shown = isShown(workspace, moment);
    if (!moment.ownedByCaller && (!shown || moment.consent !== "approved")) continue;
    people.get(moment.ownedByCaller ? "" : moment.ownerHandle ?? "?")?.photos.push({
      id: moment.id,
      url: moment.mediaUrl,
      caption: moment.caption,
      altText: moment.altText ?? "",
      venueId: moment.venueId,
      venueName: moment.venueName,
      mine: moment.ownedByCaller,
      shown,
    });
  }
  return [...people.values()];
}

export type AlbumPlace = { id: string; name: string };

/**
 * The pubs this night recorded, once each. A pub with no known name is left out.
 * So is a pub that was only on the plan. `visited` adds pubs the opener knows of.
 */
export function albumPlaces(moments: StoryWorkspace["moments"], visited?: AlbumPlace[]): AlbumPlace[] {
  const places = new Map<string, AlbumPlace>(visited?.map((place) => [place.id, place]));
  for (const { unvisited, venueId, venueName } of moments) {
    if (unvisited) continue;
    if (venueId && venueName) places.set(venueId, { id: venueId, name: venueName });
  }
  return [...places.values()];
}

/**
 * What the publication chooser lists, and the planned pubs that it keeps private.
 * One that an older Story already published stays listed, so its owner can see it.
 */
export function publicationChoices(workspace: StoryWorkspace | null, selectedIds: string[]): { offered: StoryWorkspace["moments"]; chosenIds: string[]; held: string[] } {
  const moments = workspace?.moments ?? [];
  const offered = moments.filter((moment) => !moment.unvisited || workspace?.story.publishedMomentIds?.includes(moment.id));
  return {
    offered,
    chosenIds: offered.flatMap(({ id }) => selectedIds.includes(id) ? [id] : []),
    held: moments.flatMap((moment) => offered.includes(moment) ? [] : [moment.venueName ?? "a planned pub"]),
  };
}

export type TilePlace = { from: [x: number, y: number, turn: number, scale: number]; to: [x: number, y: number] };

/** Where one photo sits before and after the gather, as percentages of the stage. */
export function tilePlace(index: number, total: number): TilePlace {
  const angle = index * 2.4 + 0.6;
  const reach = 20 + (index * 53) % 22;
  const columns = total > 12 ? 5 : total > 6 ? 4 : total > 4 ? 3 : total > 1 ? 2 : 1;
  const rows = Math.ceil(total / columns);
  const row = Math.floor(index / columns);
  const inRow = row === rows - 1 ? total - row * columns : columns;
  return {
    from: [50 + Math.cos(angle) * reach, 50 + Math.sin(angle) * reach, (index * 37) % 29 - 14, 1 + (index * 17 % 9) / 14],
    to: [50 + (index % columns - (inRow - 1) / 2) * 15.5, 50 + (row - (rows - 1) / 2) * 15.5],
  };
}
