"use client";

// A pub's photo wall: what everybody put on it, newest first, and the one
// button that adds to it.
//
// IT PAGES RATHER THAN TRUNCATING. A wall is browsed, so "Show more" asks for
// the next keyset page. A cap on the first read would quietly hide the older
// half of a busy pub's wall with nothing on screen saying so.
//
// A failed lookup is not an empty wall. Keep its error visible.

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { categoryLabel } from "@/lib/drinks";

import { useAuth } from "@/components/auth/AuthProvider";
import FoundingMemberMark from "@/components/founding/FoundingMemberMark";
import { lazyPanel } from "@/components/map/lazyPanel";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch, authedFetch } from "@/lib/authedFetch";
import { drinkWallRemoveConfirmLine } from "@/lib/drinkWall";
import {
  venuePhotoAltText,
  venuePhotoWallEmptyLine,
  VENUE_PHOTO_OUTPUT_HEIGHT,
  VENUE_PHOTO_OUTPUT_WIDTH,
  VENUE_PHOTO_SIGN_IN_LINE,
  venuePhotoSignInHref,
  type VenuePhotoDTO,
  type VenuePhotoPage,
  type VenuePhotoReadStatus,
} from "@/lib/venuePhotos";

import "./venuePhotoWall.css";

const VenuePhotoComposer = lazyPanel(
  () => import("./VenuePhotoComposer"),
  "The photo form did not open.",
  <p className="venuePhotoWallStatus" role="status">Opening the photo form…</p>,
);

type VenuePhotoWallProps = {
  venueId: string;
  venueName: string;
  onEmptyChange?: (empty: boolean) => void;
  onContentChange?: (hasPhotos: boolean | null) => void;
};

type WallState = {
  photos: VenuePhotoDTO[];
  nextCursor: string | null;
  status: VenuePhotoReadStatus;
};

const EMPTY: WallState = { photos: [], nextCursor: null, status: "ready" };

function isPage(value: unknown): value is VenuePhotoPage {
  if (!value || typeof value !== "object") return false;
  const page = value as VenuePhotoPage;
  return Array.isArray(page.photos)
    && (page.status === "ready" || page.status === "degraded")
    && (page.nextCursor === null || (typeof page.nextCursor === "string" && page.nextCursor.length > 0));
}

export default function VenuePhotoWall({
  venueId,
  venueName,
  onEmptyChange,
  onContentChange,
}: VenuePhotoWallProps) {
  const { user, handle, configured } = useAuth();
  // Where the sign-in door comes back to. The wall reads from three places, so
  // a hardcoded landing would send a bar-tab reader to the map.
  const pathname = usePathname();
  const [wall, setWall] = useState<WallState>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  // The panel is not remounted between pubs, so a stale wall could linger.
  // Adjust-state-during-render (the repo idiom) resets it when the venue
  // changes - never an effect.
  // The wall is also the VIEWER's: `ownedByViewer` (and so Remove) was decided by
  // the read that fetched it, so an in-place sign-out or account switch resets
  // and refetches it exactly as a new pub does.
  const viewerId = user?.id ?? "";
  const [wallKey, setWallKey] = useState(`${venueId}:${viewerId}`);
  if (wallKey !== `${venueId}:${viewerId}`) {
    setWallKey(`${venueId}:${viewerId}`);
    setWall(EMPTY);
    setLoaded(false);
    setComposerOpen(false);
    setHasDraft(false);
    setNote(null);
    setRemovingId(null);
    setRemoveError(null);
  }

  // The wall a read or a removal was started for. An answer that arrives after
  // the pub or the viewer changed belongs to the previous wall and is dropped,
  // so the old viewer's `ownedByViewer` can never paint the new viewer's Remove.
  const currentKey = `${venueId}:${viewerId}`;
  const keyRef = useRef(currentKey);
  useEffect(() => {
    keyRef.current = currentKey;
  }, [currentKey]);

  const load = useCallback(
    async (cursor: string | null) => {
      const askedFor = `${venueId}:${viewerId}`;
      const stale = () => keyRef.current !== askedFor;
      try {
        const params = new URLSearchParams({ venueId });
        let nextCursor = cursor;
        for (;;) {
          if (nextCursor) params.set("cursor", nextCursor);
          const response = await authedFetch(`/api/venue-photos?${params.toString()}`, {}, { requiresIdentity: true });
          const body: unknown = await response.json().catch(() => null);
          if (stale()) return;
          if (!response.ok || !isPage(body)) {
            setWall((current) => ({ ...current, status: "degraded" }));
            return;
          }
          if (body.status === "ready" && body.photos.length === 0 && body.nextCursor !== null) {
            nextCursor = body.nextCursor;
            continue;
          }
          setWall((current) => ({
            photos: cursor ? [...current.photos, ...body.photos] : body.photos,
            nextCursor: body.nextCursor,
            status: body.status,
          }));
          return;
        }
      } catch {
        if (!stale()) setWall((current) => ({ ...current, status: "degraded" }));
      } finally {
        if (!stale()) {
          setLoading(false);
          setLoaded(true);
        }
      }
    },
    [venueId, viewerId],
  );

  // The first read starts off a microtask rather than in the effect body: a
  // setState called synchronously from an effect cascades a render, which the
  // repo's lint treats as an error rather than a style note.
  useEffect(() => {
    if (loaded) return;
    let cancelled = false;
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      setLoading(true);
      await load(null);
    });
    return () => {
      cancelled = true;
    };
  }, [loaded, load]);

  function loadMore(cursor: string): void {
    setLoading(true);
    void load(cursor);
  }

  // THE OWNER'S WAY OUT. A photo a person put on a pub's wall is theirs to take
  // off it, and the one route that deletes it is the Drink Wall's own, so this
  // wall asks it the same question the same way (a confirm, then the action).
  async function remove(photo: VenuePhotoDTO): Promise<void> {
    if (removingId !== null) return;
    if (!window.confirm(drinkWallRemoveConfirmLine(photo))) return;
    const askedFor = currentKey;
    const stale = () => keyRef.current !== askedFor;
    setRemovingId(photo.id);
    setRemoveError(null);
    try {
      const response = await authedActionFetch(
        "/api/venue-photos",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "delete", id: photo.id }),
        },
        { requiresIdentity: true },
      );
      if (stale()) return;
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        if (stale()) return;
        setRemoveError(
          offlineOrMessage(errorMessageFrom(body, "Could not remove that photo. Try again.")),
        );
        return;
      }
      setNote("Photo removed.");
      setWall((current) => ({
        ...current,
        photos: current.photos.filter((item) => item.id !== photo.id),
      }));
    } catch {
      if (!stale()) setRemoveError(offlineOrMessage("Could not remove that photo. Try again."));
    } finally {
      if (!stale()) setRemovingId(null);
    }
  }

  const canPost = !configured || Boolean(user && handle);
  const empty = loaded && wall.photos.length === 0 && wall.nextCursor === null;
  const activeDraft = composerOpen && hasDraft;
  const compactEmpty = empty && wall.status === "ready" && !composerOpen;
  const hasPhotos = wall.photos.length > 0 ? true : empty && wall.status === "ready" ? false : null;
  useEffect(() => {
    onContentChange?.(hasPhotos);
  }, [hasPhotos, onContentChange]);
  useEffect(() => {
    onEmptyChange?.(empty && wall.status === "ready" && !activeDraft);
  }, [empty, onEmptyChange, wall.status, activeDraft]);

  return (
    <section className="venuePhotoWall" aria-label={`Photos of ${venueName}`}>
      {!compactEmpty ? <div className="venuePhotoWallHead">
        <h3 className="venuePhotoWallTitle">Photo wall</h3>
        {wall.photos.length > 0 ? (
          <span className="venuePhotoWallCount">
            {wall.photos.length} {wall.photos.length === 1 ? "photo" : "photos"}
          </span>
        ) : null}
      </div> : null}

      {wall.status !== "ready" ? (
        <p className="venuePhotoWallEmpty">{venuePhotoWallEmptyLine(wall.status)}</p>
      ) : null}

      {wall.photos.length > 0 ? (
        <div className="venuePhotoGrid">
          {wall.photos.map((photo, index) => (
            <figure key={photo.id} className="venuePhotoTile">
              <Image
                src={photo.url}
                alt={venuePhotoAltText(photo)}
                width={photo.width || VENUE_PHOTO_OUTPUT_WIDTH}
                height={photo.height || VENUE_PHOTO_OUTPUT_HEIGHT}
                sizes="(max-width: 699px) 50vw, 33vw"
                loading="lazy"
                unoptimized
              />
              {photo.drinkCategory ? (
                <span className="venuePhotoTag">{categoryLabel(photo.drinkCategory)}</span>
              ) : null}
              <figcaption className="venuePhotoByline">
                {photo.author.avatarUrl ? (
                  <Image
                    className="venuePhotoBylineAvatar"
                    src={photo.author.avatarUrl}
                    alt=""
                    width={20}
                    height={20}
                    unoptimized
                  />
                ) : null}
                <span className="venuePhotoBylineHandle">@{photo.author.handle}</span>
                {photo.author.foundingMemberNumber !== undefined ? (
                  <FoundingMemberMark
                    number={photo.author.foundingMemberNumber}
                    className="venuePhotoBylineFounding"
                  />
                ) : null}
              </figcaption>
              {photo.ownedByViewer ? (
                <button
                  type="button"
                  className="venuePhotoRemove"
                  disabled={removingId !== null}
                  aria-label={`Remove your photo ${index + 1} of ${wall.photos.length} of ${venueName}${photo.caption ? `: ${photo.caption}` : ""}`}
                  onClick={() => void remove(photo)}
                >
                  {removingId === photo.id ? "Removing…" : "Remove"}
                </button>
              ) : null}
            </figure>
          ))}
        </div>
      ) : null}

      {wall.nextCursor ? (
        <button
          type="button"
          className="venuePhotoWallButton venuePhotoWallMore"
          disabled={loading}
          onClick={() => loadMore(wall.nextCursor!)}
        >
          {loading ? "Loading…" : "Show more"}
        </button>
      ) : null}

      {note ? (
        <p className="venuePhotoWallStatus" role="status">
          {note}
        </p>
      ) : null}

      {removeError ? (
        <p className="venuePhotoWallStatus venuePhotoWallStatusErr" role="status">
          {removeError}
        </p>
      ) : null}

      {composerOpen ? (
        <VenuePhotoComposer
          venueId={venueId}
          venueName={venueName}
          onDraftChange={setHasDraft}
          onCancel={() => setComposerOpen(false)}
          onPosted={(photo, message) => {
            setComposerOpen(false);
            setNote(message);
            setWall((current) => ({ ...current, photos: [photo, ...current.photos] }));
          }}
        />
      ) : (
        <div className="venuePhotoWallActions">
          {canPost ? (
            <button
              type="button"
              className="venuePhotoWallButton"
              onClick={() => setComposerOpen(true)}
            >
              Add a photo
            </button>
          ) : (
            <Link<string>
              className="venuePhotoWallButton venuePhotoWallSignIn"
              href={venuePhotoSignInHref(pathname)}
            >
              {VENUE_PHOTO_SIGN_IN_LINE}
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
