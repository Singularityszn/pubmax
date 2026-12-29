"use client";

// The moderator's two lanes for pub photo walls, lifted out of AdminClient.
//
// It is its own component because a report queue and a hidden lane are the same
// card twice, and because the console it came from is one function that every
// new lane makes harder to read. Nothing here decides anything: the parent owns
// the fetches, the pending ids and the decision call, so this file is the two
// lists and their copy.

import Image from "next/image";
import { useState } from "react";

import { DRINK_WALL_CATEGORY_LABEL, photoServePath, type DrinkWallCategory } from "@/lib/venuePhotos";
import type { BusyRows } from "./busyRows";
import { EmptyQueue, type QueueStates } from "./moderationQueues";

export type ModeratorVenuePhoto = {
  id: string;
  venueId: string | null;
  wallCategory?: DrinkWallCategory;
  authorProfileId: string;
  caption: string;
  drinkCategory: string | null;
  createdAt: string;
  reportReason?: string;
  reportCount?: number;
  reportedAt?: string;
  moderatedAt?: string;
  moderatorNote?: string;
};

export type VenuePhotoModerationProps = {
  states: QueueStates<"reported" | "hidden">;
  busy: boolean;
  onRetry: () => void;
  reported: ModeratorVenuePhoto[];
  hidden: ModeratorVenuePhoto[];
  venueNames: Map<string, string>;
  pendingIds: BusyRows;
  onDecide: (
    photo: ModeratorVenuePhoto,
    action: "restore" | "hide",
    lane: "reported" | "hidden",
    category?: string,
  ) => void;
};

function venueLabel(photo: ModeratorVenuePhoto, names: Map<string, string>): string {
  if (!photo.venueId) return "City wall";
  return names.get(photo.venueId) ?? photo.venueId;
}

function wallCategoryLabel(photo: ModeratorVenuePhoto): string {
  const cat = photo.wallCategory ?? "pint";
  return DRINK_WALL_CATEGORY_LABEL[cat];
}

export default function VenuePhotoModeration({
  states,
  busy,
  onRetry,
  reported,
  hidden,
  venueNames,
  pendingIds,
  onDecide,
}: VenuePhotoModerationProps) {
  const [categories, setCategories] = useState<Record<string, string>>({});
  return (
    <>
      <h2 className="admin-section">Reported wall photos</h2>
      <p className="admin-sub">
        Check reported photos from pub walls. Remove clearly illegal content.
        A report never takes a photo off a wall on its own.
      </p>
      {reported.length === 0 ? (
        <EmptyQueue state={states.reported} subject="reported wall photos" busy={busy} onRetry={onRetry}>
          <strong>No reported wall photos</strong>
          <span>Photos appear here after a reader reports one.</span>
        </EmptyQueue>
      ) : (
        <div className="admin-list">
          {reported.map((photo) => (
            <article className="admin-card" key={photo.id}>
              <div className="admin-card-head">
                <span className="admin-venue-name">{venueLabel(photo, venueNames)}</span>
                {photo.reportedAt ? (
                  <span className="admin-report">
                    Reported: {new Date(photo.reportedAt).toLocaleString()}
                  </span>
                ) : null}
              </div>
              <div className="admin-photos">
                <Image
                  className="admin-photo"
                  src={photoServePath({ id: photo.id, venueId: photo.venueId })}
                  alt={`Reported photo at ${venueLabel(photo, venueNames)}`}
                  width={96}
                  height={120}
                  unoptimized
                />
              </div>
              <div className="admin-meta">
                {photo.caption ? <span>{photo.caption}</span> : null}
                <span className="admin-report">Wall: {wallCategoryLabel(photo)}</span>
                {photo.drinkCategory ? (
                  <span className="admin-report">Drink: {photo.drinkCategory}</span>
                ) : null}
                {photo.reportReason ? (
                  <span className="admin-report">Reason: {photo.reportReason}</span>
                ) : null}
                <span className="admin-report">Reports: {photo.reportCount || 1}</span>
              </div>
              <div className="admin-actions">
                <button
                  className="admin-btn admin-restore"
                  onClick={() => onDecide(photo, "restore", "reported")}
                  disabled={pendingIds.has(photo.id)}
                >
                  {pendingIds.has(photo.id) ? "Working…" : "Keep visible"}
                </button>
                <label className="admin-inline-label">Illegal content category
                  <select value={categories[photo.id] ?? ""} onChange={(event) => setCategories((current) => ({ ...current, [photo.id]: event.target.value }))}>
                    <option value="">Choose a category</option>
                    <option value="child_abuse_imagery">Child abuse imagery</option>
                    <option value="terrorism">Terrorism</option>
                  </select>
                </label>
                <button
                  className="admin-btn admin-keep"
                  onClick={() => onDecide(photo, "hide", "reported", categories[photo.id])}
                  disabled={pendingIds.has(photo.id) || !categories[photo.id]}
                >
                  {pendingIds.has(photo.id) ? "Working…" : "Hide"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <h2 className="admin-section">Hidden wall photos</h2>
      <p className="admin-sub">
        Photos a moderator has hidden. Hiding never deletes one, so any of these
        can go back on its wall.
      </p>
      {hidden.length === 0 ? (
        <EmptyQueue state={states.hidden} subject="hidden wall photos" busy={busy} onRetry={onRetry}>
          <strong>No hidden wall photos</strong>
          <span>Photos you hide from the queue above appear here.</span>
        </EmptyQueue>
      ) : (
        <div className="admin-list">
          {hidden.map((photo) => (
            <article className="admin-card" key={photo.id}>
              <div className="admin-card-head">
                <span className="admin-venue-name">{venueLabel(photo, venueNames)}</span>
                {photo.moderatedAt ? (
                  <span className="admin-report">
                    Hidden: {new Date(photo.moderatedAt).toLocaleString()}
                  </span>
                ) : null}
              </div>
              <div className="admin-meta">
                {photo.caption ? <span>{photo.caption}</span> : null}
                {photo.reportReason ? (
                  <span className="admin-report">Reason: {photo.reportReason}</span>
                ) : null}
                <span className="admin-report">Reports: {photo.reportCount || 0}</span>
                {photo.moderatorNote ? (
                  <span className="admin-report">Note: {photo.moderatorNote}</span>
                ) : null}
              </div>
              <div className="admin-actions">
                <button
                  className="admin-btn admin-restore"
                  onClick={() => onDecide(photo, "restore", "hidden")}
                  disabled={pendingIds.has(photo.id)}
                >
                  {pendingIds.has(photo.id) ? "Working…" : "Restore"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
