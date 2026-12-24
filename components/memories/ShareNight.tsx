"use client";

import { ImageOff, LockKeyhole, MapPin, Send } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";

import OptionalVenueField from "@/components/messages/OptionalVenueField";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { attachPhotos } from "@/lib/attachPhotos";
import { authedActionJson } from "@/lib/authedFetch";
import { type AlbumPhoto, type AlbumPlace, failureLine } from "@/lib/nightAlbum";
import { preparePhotoUpload } from "@/lib/preparePhotoUpload";
import type { SocialPostDTO } from "@/lib/socialPosts";
import { SOCIAL_STORIES_PATH, SOCIAL_STORY_CAPTION_MAX } from "@/lib/socialStories";

import AlbumImage from "./AlbumImage";

type Audience = SocialPostDTO["visibility"];

export type ShareDraft = {
  /** Names this exact share, so a resend after a lost answer lands once. */
  requestKey: string;
  photoId: string;
  caption: string;
  altText: string;
  venueId: string;
  /** The name of a pub found by search, when the night recorded none. */
  venueName?: string;
  tags: string[];
  to: "feed" | "story";
  audience: Audience;
};

const POST_CAPTION_MAX = 2000;

/** The same three audiences, in the same words, as a new post on Social. */
const AUDIENCES: Record<Audience, { label: string; line: string }> = {
  friends: { label: "Friends only", line: "Only people you follow who follow you back can see this." },
  private: { label: "Only me", line: "Only you can see this." },
  public: { label: "Everyone on Social", line: "Anyone on Social can see your words and photo. Only mutual friends can see the pub you tag." },
};
const STORY_LINE = "People who follow you and people in your crews can see this for 24 hours. If your account is private, only friends can.";

export function newShareDraft(title: string, photo: AlbumPhoto | undefined): ShareDraft {
  return {
    requestKey: crypto.randomUUID(),
    photoId: photo?.id ?? "",
    caption: photo?.caption || title,
    altText: photo?.altText ?? "",
    venueId: photo?.venueName ? photo.venueId ?? "" : "",
    tags: [],
    to: "feed",
    audience: "friends",
  };
}

async function photoFile(photo: AlbumPhoto, signal: AbortSignal): Promise<File> {
  const response = await fetch(photo.url!, { signal }).catch(() => null);
  if (!response?.ok) throw new Error("That photo could not be opened. Go back and open the photos again.");
  const blob = await response.blob();
  return new File([blob], "night.jpg", { type: blob.type });
}

async function send(draft: ShareDraft, photo: AlbumPhoto, signal: AbortSignal): Promise<void> {
  const file = await photoFile(photo, signal);
  const form = new FormData();
  const story = draft.to === "story";
  if (story) {
    form.set("id", draft.requestKey);
    form.set("caption", draft.caption.trim());
    if (draft.venueId) form.set("venueId", draft.venueId);
    form.set("photo", (await preparePhotoUpload(file)).file);
  } else {
    form.set("post", JSON.stringify({
      kind: "standard",
      visibility: draft.audience,
      body: draft.caption,
      area: null,
      venueId: draft.venueId || null,
      hashtags: [],
      commentPolicy: "open",
      photoAltText: draft.altText,
      tagHandles: draft.tags,
    }));
    await attachPhotos(form, { photo: file });
  }
  const { response, body } = await authedActionJson<{ error?: string }>(
    story ? SOCIAL_STORIES_PATH : "/api/social/posts",
    { method: "POST", body: form, signal, ...(story ? {} : { headers: { "Idempotency-Key": draft.requestKey } }) },
    { requiresIdentity: true },
  );
  if (!response.ok) throw new Error(errorMessageFrom(body, "That did not go up. Your words are still here."));
}

export default function ShareNight({ photos, places, mates, draft, onDraft, onBusy, onDone }: {
  /** The viewer's own photos. Somebody else's is never theirs to post. */
  photos: AlbumPhoto[];
  /** The pubs this night recorded, by anyone. */
  places: AlbumPlace[];
  mates: string[];
  draft: ShareDraft;
  onDraft: (draft: ShareDraft) => void;
  onBusy: (busy: boolean) => void;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const audienceLine = useId();
  const ready = photos.filter((photo) => photo.url);
  const photo = ready.find((item) => item.id === draft.photoId);
  const story = draft.to === "story";
  const captionMax = story ? SOCIAL_STORY_CAPTION_MAX : POST_CAPTION_MAX;
  const tooLong = draft.caption.length > captionMax;
  const canSend = Boolean(photo) && !tooLong && (story || Boolean(draft.altText.trim()));

  useEffect(() => () => inFlight.current?.abort(), []);

  function update(patch: Partial<ShareDraft>) {
    onDraft({ ...draft, ...patch, requestKey: crypto.randomUUID() });
  }

  function choose(next: AlbumPhoto) {
    update({ photoId: next.id, altText: next.altText, venueId: next.venueName ? next.venueId ?? "" : draft.venueId });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!photo || !canSend || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      await send(draft, photo, controller.signal);
      if (!controller.signal.aborted) setSent(true);
    } catch (cause) {
      if (!controller.signal.aborted) setError(failureLine(cause, "No answer came back. Your words are still here. Try again."));
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        onBusy(false);
      }
    }
  }

  if (sent && photo) {
    return (
      <div className="shareNight shareNight--sent" role="status">
        <AlbumImage photo={photo} className="shareNight__photo" sizes="560px" />
        <h3>{story ? "Your story is up." : "You shared a night."}</h3>
        <p>{story ? STORY_LINE : AUDIENCES[draft.audience].line}</p>
        <Button asChild size="large"><Link href="/social" prefetch={false}>See it on Social</Link></Button>
        <Button variant="secondary" type="button" onClick={onDone}>Back to the photos</Button>
      </div>
    );
  }

  return (
    <form className="shareNight" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy}>
        <div className="shareNight__hero">
          {photo ? <AlbumImage photo={photo} className="shareNight__photo" sizes="560px" /> : <span className="shareNight__photo nightAlbum__missing"><ImageOff size={24} aria-hidden="true" />Choose a photo</span>}
          {places.length ? (
            <label className="shareNight__pub">
              <MapPin size={16} aria-hidden="true" /><span className="sr-only">Pub</span>
              <select value={draft.venueId} onChange={(event) => update({ venueId: event.currentTarget.value })}>
                {places.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}
                <option value="">No pub</option>
              </select>
            </label>
          ) : null}
        </div>
        {ready.length > 1 ? (
          <ul className="shareNight__strip" aria-label="Your photos">
            {ready.map((item, index) => (
              <li key={item.id}><button type="button" aria-label={`Use photo ${index + 1}`} aria-pressed={item.id === draft.photoId} onClick={() => choose(item)}><AlbumImage photo={item} sizes="64px" /></button></li>
            ))}
          </ul>
        ) : null}
        <label className="shareNight__field">
          <span>Caption{tooLong ? <small role="alert">{draft.caption.length - captionMax} letters too long for a {story ? "story" : "post"}</small> : null}</span>
          <textarea rows={2} value={draft.caption} aria-invalid={tooLong || undefined} placeholder="How was the night?" onChange={(event) => update({ caption: event.currentTarget.value })} />
        </label>
        {places.length ? null : (
          <OptionalVenueField venueId={draft.venueId} venueName={draft.venueName} disabled={busy}
            onChange={(venue) => update({ venueId: venue?.id ?? "", venueName: venue?.name })} />
        )}
        <div className="shareNight__row" role="group" aria-label="Share to">
          <strong>Share to</strong>
          <span>
            <Chip aria-pressed={!story} onClick={() => update({ to: "feed" })}>Feed</Chip>
            <Chip aria-pressed={story} onClick={() => update({ to: "story" })}>Story</Chip>
          </span>
        </div>
        {story ? null : (
          <>
            <label className="shareNight__field">
              <span>Describe the photo</span>
              <input required maxLength={300} value={draft.altText} placeholder="For someone who cannot see it" onChange={(event) => update({ altText: event.currentTarget.value })} />
            </label>
            {mates.length ? (
              <div className="shareNight__row" role="group" aria-label="Tag mates">
                <strong>Tag mates</strong>
                <span>
                  {mates.map((name) => {
                    const on = draft.tags.includes(name);
                    return <Chip key={name} aria-pressed={on} onClick={() => update({ tags: on ? draft.tags.filter((tag) => tag !== name) : [...draft.tags, name] })}>{name}</Chip>;
                  })}
                </span>
              </div>
            ) : null}
            <label className="shareNight__row">
              <strong><LockKeyhole size={16} aria-hidden="true" />Who sees it</strong>
              <select value={draft.audience} aria-describedby={audienceLine} onChange={(event) => update({ audience: event.currentTarget.value as Audience })}>
                {Object.entries(AUDIENCES).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </>
        )}
        <p id={audienceLine} className="shareNight__line">{story ? STORY_LINE : AUDIENCES[draft.audience].line}</p>
      </fieldset>
      {error ? <p className="shareNight__error" role="alert">{error}</p> : null}
      <Button type="submit" size="large" disabled={!canSend || busy}><Send size={16} aria-hidden="true" />{busy ? "Sharing..." : story ? "Share story" : "Share post"}</Button>
    </form>
  );
}
