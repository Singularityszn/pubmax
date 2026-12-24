"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Camera, ImagePlus, LockKeyhole, MapPin, Sparkles, Upload, X } from "lucide-react";
import {
  ChangeEvent,
  DragEvent as ReactDragEvent,
  FormEvent,
  MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import OptionalVenueField from "@/components/messages/OptionalVenueField";
import SignInButton from "@/components/auth/SignInButton";
import MapDoorLink from "@/components/nav/MapDoorLink";
import Screen from "@/components/ui/screen";
import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import SiteNav from "@/components/nav/SiteNav";
import { Button } from "@/components/ui/button";
import { safeMomentReturnTo } from "@/components/nav/navigationModel";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import { trackEvent } from "@/lib/analytics";
import { MOBILE_MEDIA_QUERY } from "@/lib/breakpoints";
import { authedActionFetch } from "@/lib/authedFetch";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { pickNativePhoto } from "@/lib/nativeCamera";
import { isNativeApp } from "@/lib/nativePlatform";
import { replaceMomentMediaWithEditedBlob } from "@/lib/momentPhotoEditor";
import {
  keepServerMemoryAfterRefusal,
  momentPhotoStillTooLargeLine,
  momentPickerHint,
} from "@/lib/momentPhotoIntake";
import { PROFILE_IMAGE_PICKER_ACCEPT } from "@/lib/profileImagePicker";
import { photoFitsUploadBody } from "@/lib/uploadBodyLimit";
import { createMomentDraft, type MomentDraftV1, type MomentMediaDraft } from "@/lib/momentDraft";

import MomentImageEditorBoundary from "./MomentImageEditorBoundary";
import {
  MOMENT_DRAFT_KEPT_LINE,
  momentSessionCurrent,
  useMomentDraftSession,
  useMomentOwnerSession,
  type MomentOwnerSession,
} from "./useMomentDraftSession";
import { useMomentPhotoIntake } from "./useMomentPhotoIntake";
import "./moment.css";

/** How long the saved receipt stays on screen before the page returns. */
const MOMENT_SAVED_RECEIPT_MS = 1600;

const MomentImageEditor = dynamic(() => import("./MomentImageEditor"), {
  ssr: false,
  loading: () => <div className="momentEditorLoading" role="status">Opening editor...</div>,
});

/** Phone shell (≤640): camera-first. Wider: upload / drag-drop primacy. */
function subscribeMobileViewport(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mq = window.matchMedia(MOBILE_MEDIA_QUERY);
  mq.addEventListener("change", onStoreChange);
  return () => mq.removeEventListener("change", onStoreChange);
}

function getMobileViewportSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia(MOBILE_MEDIA_QUERY).matches;
}

type SaveState = "idle" | "saving" | "saved";
type EditorSession = { mediaId: string; file: File };

function makeMedia(file: File): MomentMediaDraft {
  return {
    id: crypto.randomUUID(),
    type: "image",
    name: file.name,
    mimeType: file.type,
    size: file.size,
    blob: file,
    objectUrl: URL.createObjectURL(file),
    width: null,
    height: null,
    focalX: 0.5,
    focalY: 0.5,
    alt: "",
  };
}

type MomentCaptureSessionProps = {
  session: MomentOwnerSession;
  handingOver: boolean;
  onHandedOver: (notice: string) => void;
  signedIn: boolean;
  authLoading: boolean;
  viewerUnresolved: boolean;
};

export default function MomentCapture(): React.JSX.Element {
  const { user, loading } = useAuth();
  const viewerSession = useViewerSession();
  const { session, handingOver, onHandedOver } = useMomentOwnerSession(user?.id ?? null);
  return (
    <MomentCaptureSession
      key={`${session.ownerKey}:${session.accountRevision}`}
      session={session}
      handingOver={handingOver}
      onHandedOver={onHandedOver}
      signedIn={Boolean(user)}
      authLoading={loading}
      viewerUnresolved={viewerSession.unresolved}
    />
  );
}

function MomentCaptureSession({
  session,
  handingOver,
  onHandedOver,
  signedIn,
  authLoading,
  viewerUnresolved,
}: MomentCaptureSessionProps): React.JSX.Element {
  const { ownerKey, accountRevision } = session;
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = safeMomentReturnTo(searchParams?.get("returnTo"));
  const composerForm = useRef<HTMLFormElement | null>(null);
  const captionField = useRef<HTMLTextAreaElement | null>(null);
  const isPhone = useSyncExternalStore(
    subscribeMobileViewport,
    getMobileViewportSnapshot,
    () => false,
  );
  const [draft, setDraftState] = useState<MomentDraftV1>(() => createMomentDraft(ownerKey));
  // The newest draft, for work that finishes after the render that started it.
  const latestDraft = useRef(draft);
  const [message, setMessage] = useState(MOMENT_DRAFT_KEPT_LINE);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedMemoryId, setSavedMemoryId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [editingMediaId, setEditingMediaId] = useState<string | null>(null);
  const [editorSession, setEditorSession] = useState<EditorSession | null>(null);
  const editorSessionRef = useRef<EditorSession | null>(null);
  const editorOpenerRef = useRef<HTMLElement | null>(null);
  const previewUrls = useRef<Set<string>>(new Set());
  const activeRef = useRef(true);
  const saveAbortRef = useRef<AbortController | null>(null);
  const receiptTimerRef = useRef<number | null>(null);
  // Native sheets still open. Their photo is accepted, so a sign-in waits for it.
  const [nativePicks, setNativePicks] = useState(0);
  const handoverNotice = useRef("");

  const setDraft = useCallback((next: MomentDraftV1) => {
    latestDraft.current = next;
    setDraftState(next);
  }, []);

  const sessionCurrent = useCallback(
    () => activeRef.current && momentSessionCurrent({ ownerKey, accountRevision }),
    [accountRevision, ownerKey],
  );

  // An accepted photo outlives the page being left, never the account changing.
  const photoCurrent = () => sessionCurrent()
    || (!activeRef.current && readProviderAccountRevision() === accountRevision);

  // A photo refused while the guest is signing in is told by the next session.
  function refusePhoto(line: string) {
    setMessage(line);
    if (readProviderAccountRevision() !== accountRevision) handoverNotice.current = line;
  }

  useEffect(() => {
    activeRef.current = true;
    const held = previewUrls.current;
    return () => {
      activeRef.current = false;
      saveAbortRef.current?.abort();
      if (receiptTimerRef.current !== null) {
        window.clearTimeout(receiptTimerRef.current);
        receiptTimerRef.current = null;
      }
      held.forEach((url) => URL.revokeObjectURL(url));
      held.clear();
    };
  }, []);

  // A patch may be a function of the CURRENT draft. Two removals in one tick
  // each read `draft.media` off their own closure and the second overwrote
  // the first (battle test M01), so anything that edits the media list
  // derives the next list from the newest draft rather than the rendered one.
  function update(patch: Partial<MomentDraftV1> | ((current: MomentDraftV1) => Partial<MomentDraftV1>)) {
    const current = latestDraft.current;
    setDraft({
      ...current,
      ...(typeof patch === "function" ? patch(current) : patch),
      revision: current.revision + 1,
      updatedAt: new Date().toISOString(),
    });
    setSavedMemoryId(null);
    if (saveState === "saved") setSaveState("idle");
  }

  const { readingPhotos, addFiles } = useMomentPhotoIntake({
    isCurrent: photoCurrent,
    latestDraft,
    previewUrls,
    makeMedia,
    onMedia: (media) => {
      const before = latestDraft.current;
      update({ media, kind: "photo" });
      if (!activeRef.current) void keepLate(before);
    },
    setMessage,
    onRefusal: refusePhoto,
  });

  const { locked, retry, discardDraft, keepLate } = useMomentDraftSession({
    session,
    ownerKnown: signedIn || !authLoading,
    signedIn,
    handingOver,
    onHandedOver,
    busy: readingPhotos || nativePicks > 0 || editorSession !== null,
    handoverNotice,
    sessionCurrent,
    draft,
    latestDraft,
    setDraft,
    previewUrls,
    setMessage,
  });

  const canSave = useMemo(
    () => Boolean(draft.caption.trim() || draft.media.length) && (!draft.venueId || Boolean(draft.venueName)) && !authLoading && !locked && !readingPhotos && saveState !== "saving",
    [authLoading, draft.caption, draft.media.length, draft.venueId, draft.venueName, locked, readingPhotos, saveState],
  );
  const heldStill = saveState === "saving" || locked || undefined;
  const statusLine = !locked
    ? message
    : handingOver ? "Moving this Moment into your account..." : "Getting your Moment ready...";

  function chooseMedia(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!locked) addFiles(files);
  }

  // Inside the Capacitor shell the picker label routes through the native
  // camera seam (lib/nativeCamera.ts) instead of the file input; on the web
  // this handler is a no-op and the label opens the input as before.
  async function chooseNativeMedia(event: ReactMouseEvent<HTMLLabelElement>) {
    if (!isNativeApp()) return;
    event.preventDefault();
    if (locked) return;
    setNativePicks((open) => open + 1);
    try {
      const pick = await pickNativePhoto("moment");
      if (!photoCurrent()) return;
      if (pick.outcome === "chosen") addFiles([pick.file]);
      else if (pick.outcome !== "cancelled") refusePhoto(pick.message);
    } finally {
      setNativePicks((open) => open - 1);
    }
  }

  function onPickerDragEnter(event: ReactDragEvent<HTMLLabelElement>) {
    if (isPhone || isNativeApp()) return;
    event.preventDefault();
    event.stopPropagation();
    setDragOver(true);
  }

  function onPickerDragOver(event: ReactDragEvent<HTMLLabelElement>) {
    if (isPhone || isNativeApp()) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setDragOver(true);
  }

  function onPickerDragLeave(event: ReactDragEvent<HTMLLabelElement>) {
    if (isPhone || isNativeApp()) return;
    event.preventDefault();
    // Only clear when leaving the label itself (not a child).
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragOver(false);
  }

  function onPickerDrop(event: ReactDragEvent<HTMLLabelElement>) {
    if (isPhone || isNativeApp()) return;
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);
    const files = Array.from(event.dataTransfer.files ?? []);
    if (!locked) addFiles(files);
  }

  const pickerPrimary = locked
    ? "Getting ready..."
    : draft.media.length
    ? "Add another"
    : isPhone
      ? "Add a photo"
      : "Upload a photo";
  const pickerSecondary = momentPickerHint(isPhone);

  // Author-written alt text lives on the draft media item. This is the ONLY way
  // a description is set in v1 — the author types it. AI-suggestion seam: a
  // provider could compute a suggestion and pass it as a prefill for this field
  // to edit, but it must never auto-fill or auto-confirm (see the field below).
  function updateMediaAlt(id: string, value: string) {
    update((current) => ({
      media: current.media.map((item) => (item.id === id ? { ...item, alt: value } : item)),
    }));
  }

  function removeMedia(id: string) {
    const target = draft.media.find((item) => item.id === id);
    if (editingMediaId === id) {
      editorSessionRef.current = null;
      setEditorSession(null);
    }
    if (target?.objectUrl) {
      URL.revokeObjectURL(target.objectUrl);
      previewUrls.current.delete(target.objectUrl);
    }
    update((current) => ({ media: current.media.filter((item) => item.id !== id) }));
  }

  function openPhotoEditor(mediaId: string, opener: HTMLElement) {
    const media = draft.media.find((item) => item.id === mediaId);
    if (!media?.blob) return;
    const file = media.blob instanceof File
      ? media.blob
      : new File([media.blob], media.name, {
        type: media.mimeType,
        lastModified: 0,
      });
    const session = { mediaId, file };
    editorSessionRef.current = session;
    setEditorSession(session);
    editorOpenerRef.current = opener;
    setEditingMediaId(mediaId);
  }

  function closePhotoEditor() {
    editorSessionRef.current = null;
    setEditorSession(null);
    setEditingMediaId(null);
  }

  function finishPhotoEdit(session: EditorSession | null, result: { blob: Blob }) {
    if (!sessionCurrent()) return;
    if (!session || editorSessionRef.current !== session || editingMediaId !== session.mediaId) return;
    const current = draft.media.find((item) => item.id === session.mediaId);
    if (!current) {
      closePhotoEditor();
      return;
    }
    const replacement = replaceMomentMediaWithEditedBlob(current, result);
    if (replacement.error) {
      closePhotoEditor();
      setMessage(replacement.error);
      return;
    }
    if (current.objectUrl) {
      URL.revokeObjectURL(current.objectUrl);
      previewUrls.current.delete(current.objectUrl);
    }
    if (replacement.media.objectUrl) previewUrls.current.add(replacement.media.objectUrl);
    update((latest) => ({
      media: latest.media.map((item) => (item.id === current.id ? replacement.media : item)),
    }));
    closePhotoEditor();
    setMessage("Edited photo ready.");
  }

  function handlePhotoEditorError(
    session: EditorSession | null,
    reason: "open" | "save" = "open",
  ) {
    if (!sessionCurrent()) return;
    if (!session || editorSessionRef.current !== session || editingMediaId !== session.mediaId) return;
    closePhotoEditor();
    setMessage(
      reason === "save"
        ? "Edited photo could not be saved. Original photo kept."
        : "Editor could not open. Original photo kept.",
    );
  }

  const editingMedia = editingMediaId
    ? draft.media.find((item) => item.id === editingMediaId)
    : null;
  const editingFile = editingMedia && editorSession?.mediaId === editingMedia.id
    ? editorSession.file
    : null;

  async function saveMoment(event: FormEvent) {
    event.preventDefault();
    if (!signedIn) {
      setMessage("Sign in to save this Moment. Your draft will stay here.");
      return;
    }
    if (!canSave) return;
    const controller = new AbortController();
    saveAbortRef.current = controller;
    const stillCurrent = () => sessionCurrent() && !controller.signal.aborted;
    setSaveState("saving");
    setMessage("Saving privately...");

    let memoryId = draft.serverMemoryId;
    if (!memoryId) {
      const memoryResponse = await authedActionFetch("/api/night-memories", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: draft.memoryTitle.trim() || "Tonight's Memory", clientRequestId: draft.id }),
        signal: controller.signal,
      }, { requiresIdentity: true }).catch(() => null);
      if (!stillCurrent()) return;
      const memoryBody = memoryResponse
        ? await memoryResponse.json().catch(() => ({})) as { memory?: { id: string }; error?: string }
        : {};
      if (!stillCurrent()) return;
      if (!memoryResponse?.ok || !memoryBody.memory) {
        setSaveState("idle");
        setMessage(
          typeof navigator !== "undefined" && navigator.onLine === false
            ? "You look offline. Reconnect, then try again. Your draft is safe."
            : errorMessageFrom(memoryBody, "That Memory could not be created. Your draft is safe."),
        );
        return;
      }
      memoryId = memoryBody.memory.id;
      update({ serverMemoryId: memoryId });
    }

    const items: Array<MomentMediaDraft | null> = draft.media.length ? draft.media : [null];
    // A draft restored from before the wire limit can still hold a blob the
    // function would refuse with a 413 nothing of ours can word. Say so here.
    const heavy = draft.media.find((item) => item.blob && !photoFitsUploadBody(item.blob.size));
    if (heavy) {
      setSaveState("idle");
      setMessage(momentPhotoStillTooLargeLine(heavy.name));
      return;
    }
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const body = item ? new FormData() : JSON.stringify({
        kind: draft.kind === "photo" ? "side_quest" : draft.kind,
        caption: draft.caption,
        venueId: draft.venueId || null,
        occurredAt: draft.occurredAt,
        clientRequestId: draft.id,
      });
      if (item && body instanceof FormData) {
        body.set("photo", item.blob, item.name);
        body.set("caption", index === 0 ? draft.caption : "");
        body.set("venueId", draft.venueId);
        body.set("occurredAt", draft.occurredAt);
        // Author-confirmed alt text travels with the photo. Empty is allowed for a
        // private save; it only blocks publication later, never this save.
        body.set("altText", item.alt ?? "");
        body.set("clientRequestId", item.id);
      }
      const response = await authedActionFetch(
        `/api/night-memories/${encodeURIComponent(memoryId)}/moments`,
        {
          method: "POST",
          ...(body instanceof FormData ? {} : { headers: { "content-type": "application/json" } }),
          body,
          signal: controller.signal,
        }, { requiresIdentity: true },
      ).catch(() => null);
      if (!stillCurrent()) return;
      const responseBody = response
        ? await response.json().catch(() => ({})) as { error?: string; code?: string }
        : {};
      if (!stillCurrent()) return;
      if (!response?.ok) {
        const remaining = draft.media.slice(index);
        // A refusal about the photo keeps the Memory, so the re-save after
        // removing the bad file goes back into it rather than minting another.
        update({
          media: remaining,
          caption: index > 0 ? "" : draft.caption,
          serverMemoryId: keepServerMemoryAfterRefusal(response?.status, responseBody.code) ? memoryId : null,
        });
        setSaveState("idle");
        setMessage(errorMessageFrom(responseBody, "Some photos could not be saved. The remaining draft is safe."));
        return;
      }
    }

    await discardDraft();
    if (!stillCurrent()) return;
    draft.media.forEach((item) => {
      if (item.objectUrl) URL.revokeObjectURL(item.objectUrl);
    });
    previewUrls.current.clear();
    setSavedMemoryId(memoryId);
    setSaveState("saved");
    setMessage("Moment saved privately. You decide if it becomes a Story.");
    trackEvent("night_moment_saved", { kind: draft.media.length ? "photo" : draft.kind, visibility: "private" });
    // The receipt is the live region above the fields. Leaving on the same
    // tick unmounted it before a reader or a screen reader met it (battle
    // test L09), so the way back waits one beat for the line to land.
    receiptTimerRef.current = window.setTimeout(() => {
      receiptTimerRef.current = null;
      if (!sessionCurrent()) return;
      router.replace<string>(returnTo);
    }, MOMENT_SAVED_RECEIPT_MS);
  }

  return (
    <div className="momentPage">
      <SiteNav />
      {/* The launch head (docs/design/LAUNCH_SCREENS.md): kicker, heading,
          ONE primary. Save is the composer's own submit, reached from the head
          the way /plan's Sort it is: with nothing to save yet the tap puts the
          caret in the caption, which is the one thing left to do. */}
      <Screen
        as="main"
        id="main"
        className="momentMain"
        kicker="Moment"
        title="Keep this one."
        titleId="moment-title"
        lede={
          isPhone
            ? "Take the photo now. Decide what it means, and who sees it, when the night slows down."
            : "Add a photo from this computer. Decide what it means, and who sees it, when the night slows down."
        }
        primary={
          <button
            type="button"
            disabled={saveState === "saving" || locked}
            onClick={() => {
              if (canSave) composerForm.current?.requestSubmit();
              else captionField.current?.focus();
            }}
          >
            Save this Moment
          </button>
        }
        secondary={<Link<string> href={returnTo}>Back</Link>}
      >
        <p className="momentPrivacy">
          <LockKeyhole size={14} aria-hidden="true" /> Private first
        </p>

        <section className="momentIntent" aria-label="Choose what to save">
          <div className="momentIntentCurrent">
            {isPhone ? <Camera size={20} aria-hidden="true" /> : <Upload size={20} aria-hidden="true" />}
            <div>
              <strong>Private Moment</strong>
              <span>
                {isPhone
                  ? "Photos, people, places and detours"
                  : "Upload photos, then caption the night"}
              </span>
            </div>
          </div>
          <MapDoorLink door="/map?log=1" className="momentIntentLink">
            <MapPin size={20} aria-hidden="true" />
            <div><strong>Log a Pint Drop</strong><span>Pub, drink and price</span></div>
            <ArrowRight size={16} aria-hidden="true" />
          </MapDoorLink>
        </section>

        <form
          ref={composerForm}
          className="momentComposer"
          onSubmit={saveMoment}
          aria-label="Private Moment composer"
          aria-busy={locked}
        >
          <div className={`momentMediaGrid momentMediaGrid${draft.media.length || 1}`} inert={heldStill}>
            {draft.media.map((item) => (
              <figure className="momentMedia" key={item.id}>
                {item.objectUrl ? (
                  <Image
                    src={item.objectUrl}
                    alt={item.alt || "Moment preview"}
                    fill
                    sizes="(max-width: 640px) 50vw, 280px"
                    unoptimized
                  />
                ) : null}
                <div className="momentMediaActions">
                  <button type="button" disabled={saveState === "saving"} onClick={(event) => openPhotoEditor(item.id, event.currentTarget)} aria-label={`Edit ${item.name}`}>
                    Edit
                  </button>
                  <button type="button" onClick={() => removeMedia(item.id)} aria-label={`Remove ${item.name}`}>
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
              </figure>
            ))}
            {draft.media.length < 4 ? (
              <label
                className={
                  dragOver ? "momentMediaPicker momentMediaPickerDragOver" : "momentMediaPicker"
                }
                onClick={chooseNativeMedia}
                onDragEnter={onPickerDragEnter}
                onDragOver={onPickerDragOver}
                onDragLeave={onPickerDragLeave}
                onDrop={onPickerDrop}
              >
                {isPhone ? (
                  <ImagePlus size={28} aria-hidden="true" />
                ) : (
                  <Upload size={28} aria-hidden="true" />
                )}
                <strong>{pickerPrimary}</strong>
                <span>
                  {pickerSecondary.map((line) => (
                    <span className="momentMediaPickerLine" key={line}>
                      {line}
                    </span>
                  ))}
                </span>
                {/* A PICKER, never a camera: `capture` tells iOS to open the
                    camera and leave Photo Library off the sheet, and the accept
                    list names HEIC because iOS matches a library photo's own
                    type before converting anything. The fence is
                    __tests__/profilePhotoPicker.test.ts. */}
                <input
                  id="moment-photo-file"
                  type="file"
                  accept={PROFILE_IMAGE_PICKER_ACCEPT}
                  multiple
                  disabled={locked}
                  onChange={chooseMedia}
                />
              </label>
            ) : null}
          </div>

          {draft.media.length ? (
            <fieldset className="momentAltText" inert={heldStill}>
              <legend>Describe each photo</legend>
              <p className="momentAltText__hint">
                Describe the photo for someone who cannot see it. Write one clear line
                for each. A screen reader reads it aloud when you publish.
              </p>
              {draft.media.map((item, index) => (
                <label className="momentAltText__row" key={`alt-${item.id}`}>
                  <span>Photo {index + 1}</span>
                  {/* AI-suggestion seam (v1: none): a provider could prefill this with
                      a suggestion for the author to edit and confirm. It must never
                      auto-fill or auto-confirm — the author's typed words are the
                      confirmation the publish gate checks for. */}
                  <textarea
                    value={item.alt}
                    onChange={(event) => updateMediaAlt(item.id, event.target.value)}
                    maxLength={200}
                    rows={2}
                    placeholder="e.g. Four friends toasting pints at a candlelit table."
                  />
                </label>
              ))}
            </fieldset>
          ) : null}

          <div className="momentFields" inert={heldStill}>
            <label>
              <span>What happened?</span>
              <textarea
                ref={captionField}
                disabled={locked}
                value={draft.caption}
                onChange={(event) => update({ caption: event.target.value })}
                maxLength={500}
                rows={4}
                placeholder="One line you'll still remember next year."
              />
            </label>
            <div className="momentFieldPair">
              <label>
                <span>Name this night</span>
                <input disabled={locked} value={draft.memoryTitle} onChange={(event) => update({ memoryTitle: event.target.value })} maxLength={120} placeholder="Friday detour" />
              </label>
              <OptionalVenueField venueId={draft.venueId} venueName={draft.venueName} onChange={(venue) => update({ venueId: venue?.id ?? "", venueName: venue?.name ?? "" })} />
            </div>
          </div>

          <div className="momentStatus" aria-live="polite">
            <Sparkles size={16} aria-hidden="true" />
            <span>{statusLine}</span>
          </div>
          {retry ? (
            <Button type="button" variant="secondary" className="momentRetry" disabled={saveState === "saving" || readingPhotos || nativePicks > 0} onClick={retry.run}>
              {retry.label}
            </Button>
          ) : null}

          {/* The head owns the one filled control. This is the same save, a
              bordered secondary beside the fields it saves, because a phone
              has the keyboard up and the head scrolled away by now. */}
          {signedIn ? (
            <button className="momentSave" type="submit" disabled={!canSave}>
              {saveState === "saving" ? "Saving privately..." : "Save private Moment"}
            </button>
          ) : viewerUnresolved ? null : (
            <div className="momentSignIn">
              <p>Sign in when you&apos;re ready to keep this Moment across devices.</p>
              {/* A provider button leaves for its own site, and an unread photo with it. */}
              <div className="momentSignInDoor" inert={readingPhotos}><SignInButton /></div>
            </div>
          )}
        </form>

        {editingFile ? (
          <MomentImageEditorBoundary onError={() => handlePhotoEditorError(editorSession)}>
            <MomentImageEditor
              file={editingFile}
              openerRef={editorOpenerRef}
              onSave={(result) => finishPhotoEdit(editorSession, result)}
              onCancel={() => {
                if (!sessionCurrent() || editorSessionRef.current !== editorSession) return;
                closePhotoEditor();
                setMessage("Original photo kept.");
              }}
              onError={(reason) => handlePhotoEditorError(editorSession, reason)}
            />
          </MomentImageEditorBoundary>
        ) : null}

        {savedMemoryId ? (
          <section className="momentSaved" aria-labelledby="moment-saved-title">
            <h2 id="moment-saved-title">Saved. Still yours.</h2>
            <p>Add more Moments, choose which to include, and shape a Story when you&apos;re ready.</p>
            <div className="momentSavedActions">
              <Link href="/u/you#night-memories" className="momentSavedPrimary">Build your Story</Link>
              <Link href="/tonight" className="momentSavedSecondary">Back to Vibes</Link>
            </div>
          </section>
        ) : null}
      </Screen>
    </div>
  );
}
