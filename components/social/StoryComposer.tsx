"use client";

import { ImagePlus, MapPin, X } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState, type FormEvent } from "react";
import MessageVenuePicker, { type PickedVenue } from "@/components/messages/MessageVenuePicker";
import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionJson } from "@/lib/authedFetch";
import { captureSocialVideoFrames } from "@/lib/captureSocialVideoPoster";
import { preparePhotoUpload } from "@/lib/preparePhotoUpload";
import { isSocialVideoUploadType, SOCIAL_VIDEO_FORMAT_ERROR, SOCIAL_VIDEO_MAX_BYTES, SOCIAL_VIDEO_SIZE_ERROR } from "@/lib/socialPostVideos";
import { SOCIAL_STORIES_PATH, SOCIAL_STORY_CAPTION_MAX, type SocialStory } from "@/lib/socialStories";
import { uploadSocialVideo } from "@/lib/uploadSocialVideo.client";
import StoryDialog from "./StoryDialog";

type DraftMedia = { file: File; url: string; video: boolean };

export default function StoryComposer({ onClose, onPublish }: {
  onClose: () => void;
  onPublish: (story: SocialStory) => void;
}) {
  const [media, setMedia] = useState<DraftMedia | null>(null);
  const [caption, setCaption] = useState("");
  const [venue, setVenue] = useState<PickedVenue | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ id: string; uploadId?: string } | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => () => { if (media) URL.revokeObjectURL(media.url); }, [media]);
  useEffect(() => () => inFlight.current?.abort(), []);

  function pick(file: File | undefined) {
    if (!file) return;
    setError("");
    const video = file.type.startsWith("video/");
    if (video && !isSocialVideoUploadType(file.type)) return setError(SOCIAL_VIDEO_FORMAT_ERROR);
    if (video && file.size > SOCIAL_VIDEO_MAX_BYTES) return setError(SOCIAL_VIDEO_SIZE_ERROR);
    attempt.current = null;
    setMedia({ file, video, url: URL.createObjectURL(file) });
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!media || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    setError("");
    const request = attempt.current ??= { id: crypto.randomUUID() };
    try {
      const form = new FormData();
      form.set("id", request.id);
      form.set("caption", caption);
      if (venue) form.set("venueId", venue.id);
      if (media.video) {
        request.uploadId ??= await uploadSocialVideo(media.file, controller.signal);
        form.set("uploadId", request.uploadId);
        for (const frame of await captureSocialVideoFrames(media.file)) form.append("frame", frame);
      } else {
        form.set("photo", (await preparePhotoUpload(media.file)).file);
      }
      const { response, body } = await authedActionJson<{ story?: SocialStory; error?: string; code?: string }>(
        SOCIAL_STORIES_PATH, { method: "POST", body: form, signal: controller.signal }, { requiresIdentity: true },
      );
      if (!response.ok || !body.story) {
        if (body.code === "VIDEO_NOT_FOUND") attempt.current = null;
        throw new Error(errorMessageFrom(body, "Couldn’t post that story."));
      }
      if (!controller.signal.aborted) onPublish(body.story);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t post that story.");
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const close = () => { if (!busy) onClose(); };
  return (
    <StoryDialog label="Add a story" className="storyCompose" onClose={close}>
      <form onSubmit={(event) => void publish(event)}>
        <header className="storyCompose__header">
          <h2>Add a story</h2>
          <button type="button" className="storyIcon" aria-label="Close story composer" disabled={busy} onClick={close}><X size={20} /></button>
        </header>
        <fieldset disabled={busy}>
          <label className="storyCompose__pick">
            <input className="sr-only" type="file" aria-label="Choose a photo or video" accept="image/*,video/mp4,video/quicktime"
              onChange={(event) => pick(event.currentTarget.files?.[0])} />
            {media?.video ? <video src={media.url} muted playsInline preload="metadata" aria-label="Selected video" />
              : media ? <Image unoptimized width={240} height={320} src={media.url} alt="Selected photo" /> : <ImagePlus size={24} aria-hidden="true" />}
            <span>{media ? "Change media" : "Choose a photo or video"}</span>
          </label>
          <label className="storyCompose__caption">
            <span>Caption <small>Optional</small></span>
            <textarea rows={2} maxLength={SOCIAL_STORY_CAPTION_MAX} value={caption}
              onChange={(event) => { setCaption(event.currentTarget.value); attempt.current = null; }} />
          </label>
          {venue ? <button className="storyCompose__tag" type="button" aria-label={`Remove ${venue.name}`} onClick={() => { setVenue(null); attempt.current = null; }}>
            <MapPin size={16} /> {venue.name} <X size={16} />
          </button> : searching ? <MessageVenuePicker onCancel={() => setSearching(false)} onPick={(pub) => {
            setVenue(pub); setSearching(false); attempt.current = null;
          }} /> : <button className="storyCompose__tag" type="button" onClick={() => setSearching(true)}><MapPin size={16} /> Tag a pub</button>}
        </fieldset>
        {error ? <p role="alert">{error}</p> : null}
        <footer className="storyCompose__footer">
          <small>Expires after 24 hours.</small>
          <Button type="submit" disabled={!media || busy}>{busy ? "Posting…" : "Post story"}</Button>
        </footer>
      </form>
    </StoryDialog>
  );
}
