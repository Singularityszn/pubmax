"use client";

import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { nightAreasByCity } from "@/lib/nightAreas";
import { getCity } from "@/lib/cities";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { attachPhotos } from "@/lib/attachPhotos";
import { authedActionJson } from "@/lib/authedFetch";
import { readSocialDraftPhoto, saveSocialDraftPhoto } from "@/lib/socialComposerDrafts";
import { safeLocalStorage, safeStorageRemove } from "@/lib/safeStorage";
import {
  HIDDEN_NAME_OWN_LINE,
  HIDDEN_NAME_TOGGLE_HINT,
  HIDDEN_NAME_TOGGLE_LABEL,
} from "@/lib/socialHiddenName";
import type { SocialPostDTO } from "@/lib/socialPosts";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { SOCIAL_REVIEW_MAX, SOCIAL_REVIEW_MIN, SOCIAL_REVIEW_STEP } from "@/lib/socialPostReviews";
import { captureSocialVideoPoster } from "@/lib/captureSocialVideoPoster";
import { uploadSocialVideo } from "@/lib/uploadSocialVideo.client";
import {
  isSocialVideoUploadType,
  SOCIAL_VIDEO_FORMAT_ERROR,
  SOCIAL_VIDEO_LENGTH_ERROR,
  SOCIAL_VIDEO_MAX_BYTES,
  SOCIAL_VIDEO_MAX_SECONDS,
  SOCIAL_VIDEO_SIZE_ERROR,
} from "@/lib/socialPostVideos";
import ExtraPhotosEditor, {
  ComposerFields, type ExtraPhotoDraft, type ExtraPhotoUpload, inExtraSlots, type UnsentPostPhotos, withExtraPhotos,
} from "@/components/social/ExtraPhotosEditor";
import type { Contribution } from "@/components/social/ContributionLink";
import ReviewStars from "@/components/social/ReviewStars";

import { changedTagHandles, postTagHandles } from "./composerTags";
import { draftHasChanges, initialDraft, narrowerAudience, restoreDraft, type Draft } from "./composerDraft";
import SocialVideoEditor from "./SocialVideoEditor";

const STALE_DRAFT = "This post changed. Copy any words you want to keep before loading the latest post.";

type VenueChoice = { id: string; name: string; borough: string };
type DraftChannelMessage = {
  key?: string;
  type?: "hello" | "present";
};

function isAbortError(cause: unknown): boolean {
  return typeof cause === "object" &&
    cause !== null &&
    "name" in cause &&
    cause.name === "AbortError";
}

function PhotoEditor({
  post,
  draft,
  photo,
  previewSource,
  removePhoto,
  fileInputRef,
  onDraft,
  onPhoto,
  onClearSelected,
  onToggleExisting,
}: {
  post?: SocialPostDTO;
  draft: Draft;
  photo: File | null;
  previewSource: string | null;
  removePhoto: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onDraft: (draft: Draft) => void;
  onPhoto: (photo: File | null) => void;
  onClearSelected: () => void;
  onToggleExisting: () => void;
}) {
  const attachedPhoto = Boolean(photo || (post?.photo && !removePhoto));
  return (
    <>
      <label className="socialPhotoPicker">
        <span className="socialPhotoCue" aria-hidden="true">+</span>
        <span>{photo ? photo.name : post?.photo && !removePhoto ? "Replace photo" : "Add photo"}</span>
        <input ref={fileInputRef} aria-label="Add photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => onPhoto(event.currentTarget.files?.[0] ?? null)} />
      </label>
      {previewSource ? (
        <figure className="socialComposerPhotoPreview">
          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL or private signed delivery route. */}
          <img src={previewSource} alt={photo ? "Selected photo preview" : draft.altText} />
        </figure>
      ) : null}
      {photo ? (
        <button type="button" className="socialRemovePhoto" onClick={onClearSelected}>Remove selected photo</button>
      ) : post?.photo ? (
        <button type="button" className="socialRemovePhoto" onClick={onToggleExisting}>{removePhoto ? "Keep photo" : "Remove photo"}</button>
      ) : null}
      {attachedPhoto ? (
        <label>Photo description<input required maxLength={300} value={draft.altText} onChange={(event) => onDraft({ ...draft, altText: event.currentTarget.value })} /></label>
      ) : null}
    </>
  );
}

function VenueEditor({
  draft,
  results,
  activeIndex,
  listId,
  announcement,
  onDraft,
  onActiveIndex,
  onClearResults,
  onSelect,
}: {
  draft: Draft;
  results: VenueChoice[];
  activeIndex: number;
  listId: string;
  announcement: string;
  onDraft: (draft: Draft) => void;
  onActiveIndex: (index: number | ((current: number) => number)) => void;
  onClearResults: () => void;
  onSelect: (venue: VenueChoice) => void;
}) {
  return (
    <>
      {draft.venueId ? (
        <div className="socialSelectedVenue" aria-label="Selected venue">
          <span>{draft.venueName}</span>
          <button type="button" onClick={() => onDraft({ ...draft, venueId: null, venueName: "" })}>Remove venue</button>
        </div>
      ) : (
        <label>
          Venue, friends only
          <input
            role="combobox" aria-autocomplete="list" aria-expanded={results.length > 0}
            aria-controls={listId} aria-activedescendant={activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined}
            value={draft.venueName}
            onChange={(event) => {
              const venueName = event.currentTarget.value;
              if (venueName.trim().length < 2) onClearResults();
              onDraft({ ...draft, venueName, venueId: null });
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" && results.length > 0) {
                event.preventDefault(); onActiveIndex((current) => Math.min(current + 1, results.length - 1));
              } else if (event.key === "ArrowUp" && results.length > 0) {
                event.preventDefault(); onActiveIndex((current) => current <= 0 ? results.length - 1 : current - 1);
              } else if (event.key === "Enter" && results[activeIndex]) {
                event.preventDefault(); onSelect(results[activeIndex]);
              } else if (event.key === "Escape" && results.length > 0) {
                event.preventDefault(); event.stopPropagation(); onClearResults();
              }
            }}
          />
        </label>
      )}
      <p className="srOnly" role="status" aria-live="polite">{announcement}</p>
      {results.length > 0 && !draft.venueId ? (
        <ul id={listId} className="socialVenueResults" role="listbox" aria-label="Venue results">
          {results.map((venue, index) => (
            <li key={venue.id} role="presentation"><button id={`${listId}-option-${index}`} type="button" role="option" aria-selected={activeIndex === index} tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => onSelect(venue)}>{venue.name}, {venue.borough}</button></li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/**
 * Score the pub the post names, the way a review app asks: one slider in half
 * stars, and a way back to no score. It is the author's own score and nothing
 * adds it to anybody else's.
 */
function ReviewEditor({ draft, onDraft }: { draft: Draft; onDraft: (draft: Draft) => void }) {
  const rating = draft.rating ?? null;
  const inputId = useId();
  return (
    <div className="socialReviewEditor">
      <div className="socialReviewEditor__head">
        <label htmlFor={inputId}>Score {draft.venueName || "this pub"}</label>
        {rating !== null ? (
          <button type="button" className="socialReviewEditor__clear" onClick={() => onDraft({ ...draft, rating: null })}>
            No score
          </button>
        ) : null}
      </div>
      <div className="socialReviewEditor__row">
        <input
          id={inputId}
          type="range"
          min={SOCIAL_REVIEW_MIN}
          max={SOCIAL_REVIEW_MAX}
          step={SOCIAL_REVIEW_STEP}
          value={rating ?? 3}
          aria-valuetext={rating === null ? "No score yet" : `${rating} out of 5`}
          data-unscored={rating === null ? "true" : undefined}
          onChange={(event) => onDraft({ ...draft, rating: Number(event.currentTarget.value) })}
          onPointerUp={(event) => { if (rating === null) onDraft({ ...draft, rating: Number(event.currentTarget.value) }); }}
        />
        {rating !== null
          ? <ReviewStars rating={rating} size={20} />
          : <span className="socialReviewEditor__hint">Slide to score</span>}
      </div>
    </div>
  );
}

type StagedVideo = { file: File; uploadId: string; poster: File };

async function prepareVideo(
  video: File,
  duration: number | null,
): Promise<StagedVideo | { error: string }> {
  if (duration !== null && duration > SOCIAL_VIDEO_MAX_SECONDS) return { error: SOCIAL_VIDEO_LENGTH_ERROR };
  try {
    const poster = await captureSocialVideoPoster(video);
    if (!poster) throw new Error("The video cover could not be made.");
    return { file: video, poster, uploadId: await uploadSocialVideo(video) };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : "That video did not finish uploading. Try again." };
  }
}

/**
 * Everything a new post's media must clear before the post is sent: every
 * extra photo described, and a video uploaded to Storage first.
 */
async function prepareNewPostMedia(input: {
  editing: boolean;
  photo: File | null;
  extraPhotos: ExtraPhotoDraft[];
  video: File | null;
  videoDuration: number | null;
  stagedVideo: StagedVideo | null;
  onUploading: () => void;
}): Promise<{ video: StagedVideo | null } | { error: string }> {
  if (input.photo && input.extraPhotos.some((extra) => !extra.altText.trim())) {
    return { error: "Describe every photo before you post." };
  }
  if (!input.video || input.editing) return { video: null };
  if (input.stagedVideo?.file === input.video) return { video: input.stagedVideo };
  input.onUploading();
  const uploaded = await prepareVideo(input.video, input.videoDuration);
  return "error" in uploaded ? uploaded : { video: uploaded };
}

/** Only a new post with a first photo sends photos 2 to 4. */
function newPostPhotoDrafts(editing: boolean, photo: File | null, drafts: ExtraPhotoDraft[]): ExtraPhotoUpload[] {
  return !editing && photo ? inExtraSlots(drafts) : [];
}

/** What only a new post carries: the pub's score, the uploaded video and a hidden name. */
function newPostExtras(draft: Draft, video: StagedVideo | null): Record<string, unknown> {
  return {
    ...(draft.nameHidden === true ? { nameHidden: true } : {}),
    ...(draft.venueId && draft.kind === "standard" && typeof draft.rating === "number" ? { reviewRating: draft.rating } : {}),
    ...(video ? { videoUploadId: video.uploadId } : {}),
  };
}

async function socialPostRequestBody(data: unknown, photo: File | null, video: StagedVideo | null): Promise<string | FormData> {
  const json = JSON.stringify(data);
  if (!photo && !video) return json;
  const form = new FormData();
  form.set("post", json);
  await attachPhotos(form, { photo });
  if (video) {
    form.set("poster", video.poster);
  }
  return form;
}

function composerMedia(
  draft: Draft,
  photo: File | null,
  video: File | null,
  existing: SocialPostDTO | undefined,
  removePhoto: boolean,
) {
  const attachedPhoto = Boolean(photo || (existing?.photo && !removePhoto));
  const editingVideo = Boolean(existing?.video);
  const needsBody = draft.kind === "feature_request" || (!attachedPhoto && !video && !editingVideo);
  return { attachedPhoto, editingVideo, needsBody };
}

/** Photo or video, never both: picking one puts the other's picker away. */
function MediaEditors({
  editing, photoEditor, video, videoPreviewUrl, videoDuration, hasPhoto, onVideo, onDuration, extraPhotos, onExtraPhotos,
}: {
  editing: boolean;
  photoEditor: ReactNode;
  extraPhotos: ExtraPhotoDraft[];
  onExtraPhotos: (drafts: ExtraPhotoDraft[]) => void;
  video: File | null;
  videoPreviewUrl: string | null;
  videoDuration: number | null;
  hasPhoto: boolean;
  onVideo: (video: File | null) => void;
  onDuration: (seconds: number | null) => void;
}) {
  return (
    <>
      {video ? null : photoEditor}
      {!editing && hasPhoto ? <ExtraPhotosEditor drafts={extraPhotos} onChange={onExtraPhotos} /> : null}
      {!editing && !hasPhoto ? (
        <SocialVideoEditor video={video} previewUrl={videoPreviewUrl} duration={videoDuration} onVideo={onVideo} onDuration={onDuration} />
      ) : null}
    </>
  );
}

/**
 * Hiding the name is chosen once, on a new post. Turning it on makes the post
 * public and takes off the pub, its score and any photo tags, because each of
 * those would name the author (`lib/socialHiddenName.ts`).
 */
function HiddenNameField({ draft, onDraft }: { draft: Draft; onDraft: (draft: Draft) => void }) {
  const hintId = useId();
  return (
    <div className="socialHiddenName">
      <label>
        <input
          type="checkbox"
          checked={draft.nameHidden === true}
          aria-describedby={hintId}
          onChange={(event) => {
            const nameHidden = event.currentTarget.checked;
            onDraft(nameHidden
              ? { ...draft, nameHidden, visibility: "public", rating: null }
              : { ...draft, nameHidden });
          }}
        />
        {HIDDEN_NAME_TOGGLE_LABEL}
      </label>
      <p id={hintId} className="socialHiddenName__hint">{HIDDEN_NAME_TOGGLE_HINT}</p>
    </div>
  );
}

/**
 * The hidden-name switch, pub and optional score.
 */
function PlaceFields({ editing, nameHidden, draft, onDraft, venueEditor }: {
  editing: boolean;
  nameHidden: boolean;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  venueEditor: ReactNode;
}) {
  return (
    <>
      {editing
        ? nameHidden ? <p className="socialHiddenName__hint">{HIDDEN_NAME_OWN_LINE}</p> : null
        : <HiddenNameField draft={draft} onDraft={onDraft} />}
      {venueEditor}
      {!editing && !nameHidden && draft.venueId && draft.kind === "standard"
        ? <ReviewEditor draft={draft} onDraft={onDraft} />
        : null}
    </>
  );
}

function PolicyFields({ draft, canTag, onDraft }: { draft: Draft; canTag: boolean; onDraft: (draft: Draft) => void }) {
  return (
    <>
      <label>Hashtags<input value={draft.hashtags} onChange={(event) => onDraft({ ...draft, hashtags: event.currentTarget.value })} /></label>
      {canTag ? <label>Person tags<input value={draft.tagHandles} onChange={(event) => onDraft({ ...draft, tagHandles: event.currentTarget.value })} /></label> : null}
      <label>Post type<select value={draft.kind} onChange={(event) => onDraft({ ...draft, kind: event.currentTarget.value as Draft["kind"] })}><option value="standard">Post</option><option value="feature_request">Feature request</option></select></label>
    </>
  );
}

function AudienceField({ draft, nameHidden, onDraft }: { draft: Draft; nameHidden: boolean; onDraft: (draft: Draft) => void }) {
  const hintId = useId();
  return (
    <div className="socialComposerAudience">
      <label>
        Visibility
        <select
          value={nameHidden ? "public" : draft.visibility}
          disabled={nameHidden}
          aria-describedby={hintId}
          onChange={(event) => onDraft({ ...draft, visibility: event.currentTarget.value as Draft["visibility"] })}
        >
          <option value="private">Private</option>
          <option value="friends">Friends</option>
          <option value="public">Public</option>
        </select>
      </label>
      <p id={hintId}>
        {nameHidden || draft.visibility === "public"
          ? "Anyone on Social can see your words and photos. Your circle can see your score. Only mutual friends can see the pub you tag."
          : draft.visibility === "friends"
            ? "Only people you follow who follow you back can see this."
            : "Only you can see this."}
      </p>
    </div>
  );
}

function PostPrompts({ editing, ready, body, onChoose }: { editing: boolean; ready: boolean; body: string; onChoose: (body: string) => void }) {
  if (editing || !ready || body) return null;
  return (
    <div className="socialComposerPrompts" aria-label="Post prompts">
      <span>Start with a thought</span>
      {["A pub worth sharing", "Who's about?"].map((prompt) => (
        <button key={prompt} type="button" onClick={() => onChoose(prompt === "Who's about?" ? "Who's about? " : `${prompt}: `)}>{prompt}</button>
      ))}
    </div>
  );
}

export default function SocialComposer({
  post,
  draftScope,
  onSaved,
  contribution,
  triggerLabel,
  triggerClassName = "socialButton socialComposeOpen",
}: {
  post?: SocialPostDTO;
  draftScope: string;
  onSaved: (post?: SocialPostDTO) => void;
  contribution?: { seed: Contribution; dismiss: () => void };
  triggerLabel?: string;
  /** The look of the compose door, where the host is not the Screen's primary slot. */
  triggerClassName?: string;
}) {
  const editing = Boolean(post);
  const draftKey = `pubmaxx:social-composer:v1:${draftScope}:${post?.id ?? "new"}`;
  const initialPostRef = useRef(post);
  const [basePost, setBasePost] = useState(post);
  const [open, setOpen] = useState(Boolean(contribution));
  const [draft, setDraft] = useState(() => ({ ...initialDraft(post), ...contribution?.seed }));
  // Chosen once, at posting: an edit reads it off the post and cannot move it.
  const nameHidden = editing ? post?.nameHidden === true : draft.nameHidden === true;
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [video, setVideo] = useState<File | null>(null);
  const stagedVideoRef = useRef<StagedVideo | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  const [extraPhotos, setExtraPhotos] = useState<ExtraPhotoDraft[]>([]);
  const [unsentPhotos, setUnsentPhotos] = useState<UnsentPostPhotos | null>(null);
  const temporary = Boolean(contribution);
  const [draftReady, setDraftReady] = useState(temporary);
  // The pending debounced write of the draft. Clear draft cancels it first,
  // or a write scheduled before the clear lands after it and restores the text.
  const draftSaveTimerRef = useRef<number | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const mutationVersion = basePost?.mutationVersion ?? 0;
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackIsStatus, setFeedbackIsStatus] = useState(false);
  const [conflict, setConflict] = useState<{ baseMutationVersion?: number } | null>(null);
  const [concurrent, setConcurrent] = useState(false);
  const [venueResults, setVenueResults] = useState<VenueChoice[]>([]);
  const [activeVenueIndex, setActiveVenueIndex] = useState(-1);
  const [venueAnnouncement, setVenueAnnouncement] = useState("");
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const venueListId = useId();
  const composerId = `social-composer-title-${post?.id ?? "new"}`;

  const hasDraftChanges = draftHasChanges(draft, basePost, photo, removePhoto, video);
  const restoredDraft = useRef<Draft | null>(null);
  const previousPhoto = useRef<File | null>(null);

  function closeComposer() {
    if (temporary && busy) return;
    contribution?.dismiss();
    setOpen(false);
  }

  function openComposer() {
    // The same post can be edited from the feed or Your posts while this editor is closed.
    if (post && post.mutationVersion > mutationVersion) {
      const onlyAudienceChanged = basePost && basePost.revision === post.revision &&
        basePost.area === post.area && basePost.venueId === post.venueId &&
        postTagHandles(basePost) === postTagHandles(post);
      // Keep the old version for conflicting content so the server still checks the draft.
      if (!conflict && (!hasDraftChanges || onlyAudienceChanged)) {
        initialPostRef.current = post;
        setBasePost(post);
        setFeedback(null);
      } else {
        setConflict((held) => held ?? { baseMutationVersion: mutationVersion });
        setFeedbackIsStatus(false);
        setFeedback(STALE_DRAFT);
      }
      setDraft(hasDraftChanges
        ? { ...draft, visibility: narrowerAudience(draft.visibility, post.visibility) }
        : initialDraft(post));
    }
    setConcurrent(false);
    setOpen(true);
  }

  function clearSelectedPhoto() {
    setPhoto(null);
    setRemovePhoto(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setDraft((current) => ({
      ...current,
      altText: basePost?.photo?.altText ?? "",
      tagHandles: postTagHandles(basePost),
    }));
  }

  function forgetStoredDraft() {
    if (temporary) return;
    if (draftSaveTimerRef.current !== null) window.clearTimeout(draftSaveTimerRef.current);
    draftSaveTimerRef.current = null;
    previousPhoto.current = null;
    safeStorageRemove(safeLocalStorage(), draftKey);
    void saveSocialDraftPhoto(draftKey, null).catch(() => undefined);
  }

  function clearDraft() {
    forgetStoredDraft();
    setDraft(initialDraft(initialPostRef.current));
    setPhoto(null);
    setVideo(null);
    stagedVideoRef.current = null;
    setExtraPhotos([]);
    setRemovePhoto(false);
    setFeedback(null);
    setConflict(null);
    setVenueResults([]);
    setVenueAnnouncement("Draft cleared.");
    if (fileInputRef.current) fileInputRef.current.value = "";
    bodyRef.current?.focus();
  }

  function selectVenue(venue: VenueChoice) {
    setDraft((current) => ({
      ...current,
      venueId: venue.id,
      venueName: venue.name,
    }));
    setVenueResults([]);
    setActiveVenueIndex(-1);
    setVenueAnnouncement(`${venue.name} selected.`);
  }

  useDismissOnEscape(open, closeComposer, dialogRef);
  useFocusTrap(open, dialogRef, "strict-modal", triggerRef);

  useEffect(() => {
    if (temporary) return;
    let active = true;
    const restore = async () => {
      const { draft: nextDraft, conflict: restoredConflict } = restoreDraft(draftKey, initialPostRef.current);
      const savedPhoto = await readSocialDraftPhoto(draftKey).catch(() => null);
      if (!active) return;
      setConflict(restoredConflict);
      if (restoredConflict) setFeedback(STALE_DRAFT);
      restoredDraft.current = nextDraft;
      previousPhoto.current = savedPhoto;
      setDraft(nextDraft);
      setPhoto(savedPhoto);
      setDraftReady(true);
    };
    void restore();
    return () => {
      active = false;
    };
  }, [draftKey, temporary]);

  useEffect(() => {
    if (temporary || !draftReady || (editing && draft === restoredDraft.current && photo === previousPhoto.current)) return;
    if (editing && !hasDraftChanges && !conflict) {
      safeStorageRemove(safeLocalStorage(), draftKey);
      return;
    }
    const save = () => {
      const saved = editing ? { ...draft, ...(conflict ?? { baseMutationVersion: mutationVersion }) } : draft;
      try {
        safeLocalStorage()?.setItem(draftKey, JSON.stringify(saved));
      } catch {
        // Keep the editor and its words available if the browser runs out of space.
      }
    };
    // A fast conflict cancels the pending timer. Keep the words against their original post version.
    if (conflict) return save();
    const timer = window.setTimeout(() => {
      draftSaveTimerRef.current = null;
      save();
    }, 300);
    draftSaveTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (draftSaveTimerRef.current === timer) draftSaveTimerRef.current = null;
    };
  }, [draft, draftKey, draftReady, temporary, editing, mutationVersion, hasDraftChanges, conflict, photo]);

  useEffect(() => {
    if (!temporary && draftReady && photo !== previousPhoto.current) {
      previousPhoto.current = photo;
      void saveSocialDraftPhoto(draftKey, photo).catch(() => undefined);
    }
  }, [draftKey, draftReady, photo, temporary]);

  useEffect(() => {
    const url = photo ? URL.createObjectURL(photo) : null;
    void Promise.resolve().then(() => setPhotoPreviewUrl(url));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [photo]);

  useEffect(() => {
    const url = video ? URL.createObjectURL(video) : null;
    void Promise.resolve().then(() => setVideoPreviewUrl(url));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [video]);

  function chooseVideo(next: File | null) {
    if (next && !isSocialVideoUploadType(next.type)) {
      setFeedbackIsStatus(false);
      setFeedback(SOCIAL_VIDEO_FORMAT_ERROR);
      return;
    }
    if (next && next.size > SOCIAL_VIDEO_MAX_BYTES) {
      setFeedbackIsStatus(false);
      setFeedback(SOCIAL_VIDEO_SIZE_ERROR);
      return;
    }
    setFeedback(null);
    setVideoDuration(null);
    stagedVideoRef.current = null;
    setVideo(next);
  }

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    bodyRef.current?.focus();
    return () => {
      root.style.overflow = previousOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !feedback) return;
    window.requestAnimationFrame(() => {
      if (!feedbackIsStatus) feedbackRef.current?.focus();
      // "nearest" stops with the message under the sticky header.
      feedbackRef.current?.scrollIntoView({ block: "center" });
    });
  }, [feedback, feedbackIsStatus, open]);

  useEffect(() => {
    if (temporary || !open || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(`pubmaxx-social-draft-${draftScope}`);
    channel.onmessage = (event: MessageEvent<DraftChannelMessage>) => {
      if (event.data?.key !== draftKey) return;
      if (event.data.type === "hello") {
        setConcurrent(true);
        channel.postMessage({ key: draftKey, type: "present" });
      } else if (event.data.type === "present") {
        setConcurrent(true);
      }
    };
    channel.postMessage({ key: draftKey, type: "hello" });
    return () => channel.close();
  }, [draftKey, draftScope, open, temporary]);

  useEffect(() => {
    const query = draft.venueName.trim();
    if (!open || query.length < 2 || draft.venueId) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch(`/api/social/venues?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
        cache: "no-store",
      })
        .then((response) => (response.ok ? response.json() : { venues: [] }))
        .then((result: { venues?: VenueChoice[] }) => {
          const venues = result.venues ?? [];
          setVenueResults(venues);
          setActiveVenueIndex(-1);
          setVenueAnnouncement(
            `${venues.length} venue${venues.length === 1 ? "" : "s"} found.`,
          );
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [draft.venueId, draft.venueName, open]);

  async function loadLatest() {
    if (!post) return;
    try {
      const { response, body: value } = await authedActionJson<{
        post?: SocialPostDTO;
      }>(`/api/social/posts/${post.id}`, { cache: "no-store" }, { requiresIdentity: true });
      if (response.ok && value.post) {
        forgetStoredDraft();
        initialPostRef.current = value.post;
        setBasePost(value.post);
        setDraft(initialDraft(value.post));
        setPhoto(null);
        setRemovePhoto(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
        setConflict(null);
        setFeedbackIsStatus(true);
        setFeedback("Latest post loaded. Review it before saving.");
        return;
      }
      setFeedbackIsStatus(false);
      setFeedback("Latest post could not be loaded.");
    } catch (cause) {
      if (isAbortError(cause)) return;
      setFeedbackIsStatus(false);
      setFeedback("Latest post could not be loaded.");
    }
  }

  async function submit() {
    if (conflict) return;
    setBusy(true);
    setFeedback(null);
    setFeedbackIsStatus(false);
    const media = await prepareNewPostMedia({
      editing, photo, extraPhotos, video, videoDuration, stagedVideo: stagedVideoRef.current,
      onUploading: () => { setFeedbackIsStatus(true); setFeedback("Uploading your video…"); },
    });
    setFeedbackIsStatus(false);
    setFeedback("error" in media ? media.error : null);
    if ("error" in media) {
      setBusy(false);
      setOpen(true);
      return;
    }
    stagedVideoRef.current = media.video;
    const hashtags = draft.hashtags
      .split(/[\s,]+/)
      .map((tag) => tag.replace(/^#/, "").trim())
      .filter(Boolean);
    const payload = {
      ...(editing ? { expectedMutationVersion: mutationVersion } : {}),
      kind: draft.kind,
      visibility: draft.visibility,
      body: draft.body,
      area: draft.area || null,
      venueId: draft.venueId,
      hashtags,
      // No control sets this while posts take no comments. An edit keeps what the
      // post already holds, and a new post opens as the stored default.
      commentPolicy: basePost?.commentPolicy ?? "open",
      ...(photo || (editing && basePost?.photo && !removePhoto)
        ? { photoAltText: draft.altText }
        : {}),
      ...changedTagHandles(draft, editing ? basePost : undefined),
      ...(editing && removePhoto && !photo ? { removePhoto: true } : {}),
      ...(editing ? {} : newPostExtras(draft, media.video)),
    };
    try {
      const requestBody = await socialPostRequestBody(payload, photo, media.video);
      const headers = new Headers({ "Idempotency-Key": draft.requestKey });
      if (typeof requestBody === "string") headers.set("Content-Type", "application/json");
      const { response, body: result } = await authedActionJson<{
        code?: string;
        error?: string;
        post?: SocialPostDTO;
      }>(
        editing ? `/api/social/posts/${post!.id}` : "/api/social/posts",
        {
          method: editing ? "PATCH" : "POST",
          credentials: "same-origin",
          headers,
          body: requestBody,
        },
        { requiresIdentity: true },
      );
      if (!response.ok) {
        if (result.code === "VIDEO_NOT_FOUND") stagedVideoRef.current = null;
        if (editing && response.status === 409 && result.code === "EDIT_CONFLICT") {
          setConflict({ baseMutationVersion: mutationVersion });
          throw new Error("Post changed. Your draft is still here. Load latest before retrying.");
        }
        if (!editing && response.status === 409 && result.code === "IDEMPOTENCY_CONFLICT") {
          setDraft((current) => ({
            ...current,
            requestKey: initialDraft().requestKey,
          }));
          throw new Error("That post already went through once. Your draft is still here. Try posting again.");
        }
        throw new Error(errorMessageFrom(result, "Couldn't save that post."));
      }
      forgetStoredDraft();
      const savedPost = editing ? result.post ?? basePost : undefined;
      initialPostRef.current = savedPost;
      setBasePost(savedPost);
      setDraft(initialDraft(savedPost));
      const finished = await withExtraPhotos(result.post, newPostPhotoDrafts(editing, photo, extraPhotos));
      setPhoto(null);
      setVideo(null);
      stagedVideoRef.current = null;
      setExtraPhotos([]);
      setRemovePhoto(false);
      finishPost(finished);
    } catch (cause) {
      if (isAbortError(cause)) return;
      setFeedback(
        offlineOrMessage(cause instanceof Error
            ? cause.message
            : "Couldn't save that post.")
      );
      setFeedbackIsStatus(false);
      setOpen(true);
    } finally {
      setBusy(false);
    }
  }

  async function resendPhotos({ post: sentTo, photos }: UnsentPostPhotos) {
    setBusy(true);
    const finished = await withExtraPhotos(sentTo, photos);
    setBusy(false);
    finishPost(finished);
  }

  function finishPost(finished: Awaited<ReturnType<typeof withExtraPhotos>>) {
    setUnsentPhotos(finished.unsent);
    setOpen(Boolean(finished.unsent));
    if (!finished.unsent) contribution?.dismiss();
    onSaved(finished.post);
  }

  const { attachedPhoto, editingVideo, needsBody } = composerMedia(draft, photo, video, basePost, removePhoto);
  function cannotPost() {
    return busy || Boolean(conflict) || Boolean(unsentPhotos) ||
      (needsBody && !draft.body.trim()) || Boolean(attachedPhoto && !draft.altText.trim());
  }

  const previewSource = photoPreviewUrl ??
    (basePost?.photo && !removePhoto
      ? `/api/social/media/${basePost.photo.mediaId}`
      : null);
  return (
    <>
      {/* The compose door is /social's one primary action (docs/design/
          LAUNCH_SCREENS.md). An edit trigger on a post is not: it repeats per
          post, and the route may carry the mark once. */}
      <button
        ref={triggerRef}
        className={editing ? "socialEditButton" : triggerClassName}
        type="button"
        data-primary-action={editing ? undefined : ""}
        disabled={!draftReady}
        onClick={openComposer}
      >
        {triggerLabel ?? (editing ? "Edit post" : "New post")}
      </button>
      {open ? createPortal(
        <div
          className="socialComposerBackdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) closeComposer();
          }}
        >
          <section
            ref={dialogRef}
            className="socialComposer"
            role="dialog"
            aria-modal="true"
            aria-labelledby={composerId}
          >
            <header>
              <button type="button" disabled={temporary && busy} onClick={closeComposer}>
                Cancel
              </button>
              <h2 id={composerId}>{editing ? "Edit post" : "New post"}</h2>
              <button
                type="button"
                disabled={cannotPost()}
                onClick={() => void submit()}
              >
                {busy ? "Saving…" : editing ? "Save" : "Post"}
              </button>
            </header>

            {feedback ? (
              <div
                ref={feedbackRef}
                className="socialComposerFeedback"
                role={feedbackIsStatus ? "status" : "alert"}
                tabIndex={feedbackIsStatus ? undefined : -1}
              >
                <p>{feedback}</p>
                {conflict ? (
                  <button type="button" onClick={() => void loadLatest()}>
                    Load latest
                  </button>
                ) : null}
              </div>
            ) : null}

            <ComposerFields
              busy={busy} unsent={unsentPhotos} onRetry={(unsent) => void resendPhotos(unsent)}
              onLeaveOut={() => { setUnsentPhotos(null); closeComposer(); }}
            >
              {hasDraftChanges ? (
                <button
                  type="button"
                  className="socialClearDraft"
                  onClick={() => void clearDraft()}
                >
                  Clear draft
                </button>
              ) : null}

              {temporary ? <p>Cancel discards this copy. Your original contribution stays saved.</p> : null}
              <AudienceField draft={draft} nameHidden={nameHidden} onDraft={setDraft} />

              <label className="socialComposerBody">
                Write post
                <textarea
                  ref={bodyRef}
                  maxLength={2000}
                  placeholder="A pub worth the walk? A photo worth keeping?"
                  value={draft.body}
                  onChange={(event) =>
                    setDraft({ ...draft, body: event.currentTarget.value })
                  }
                />
              </label>
              <p className="socialComposerCount"><span>{draft.body.length}</span> / 2000</p>
              <PostPrompts editing={editing} ready={draftReady} body={draft.body} onChoose={(body) => {
                setDraft((current) => ({ ...current, body }));
                bodyRef.current?.focus();
              }} />

              <MediaEditors
                editing={editing} video={video} videoPreviewUrl={videoPreviewUrl} videoDuration={videoDuration}
                hasPhoto={Boolean(photo)} onVideo={chooseVideo} onDuration={setVideoDuration}
                extraPhotos={extraPhotos} onExtraPhotos={setExtraPhotos}
                photoEditor={editingVideo ? null : (
                  <PhotoEditor
                    post={basePost} draft={draft} photo={photo} previewSource={previewSource}
                    removePhoto={removePhoto} fileInputRef={fileInputRef} onDraft={setDraft}
                    onPhoto={(nextPhoto) => { setPhoto(nextPhoto); setRemovePhoto(false); }}
                    onClearSelected={clearSelectedPhoto}
                    onToggleExisting={() => setRemovePhoto((value) => !value)}
                  />
                )}
              />

              <label>
                Area
                <select
                  value={draft.area}
                  onChange={(event) =>
                    setDraft({ ...draft, area: event.currentTarget.value })
                  }
                >
                  <option value="">None</option>
                  {nightAreasByCity().map((group) => (
                    <optgroup key={group.cityId} label={getCity(group.cityId).displayName}>
                      {group.areas.map((area) => (
                        <option key={area.slug} value={area.slug}>
                          {area.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>

              <PlaceFields
                editing={editing} nameHidden={nameHidden} draft={draft} onDraft={setDraft}
                venueEditor={(
                  <VenueEditor
                    draft={draft} results={venueResults} activeIndex={activeVenueIndex}
                    listId={venueListId} announcement={venueAnnouncement} onDraft={setDraft}
                    onActiveIndex={setActiveVenueIndex}
                    onClearResults={() => { setVenueResults([]); setActiveVenueIndex(-1); }}
                    onSelect={selectVenue}
                  />
                )}
              />

              <PolicyFields draft={draft} canTag onDraft={setDraft} />
            </ComposerFields>

            {concurrent ? (
              <p className="socialComposerConcurrent" role="status">
                This draft is open in another tab.
              </p>
            ) : null}
          </section>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
