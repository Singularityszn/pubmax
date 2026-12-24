"use client";

// A photo somebody sent you, in the thread.
//
// WHY THIS IS NOT AN `<img src>` POINTED AT THE ROUTE. A DM photo is the one
// owned image in this tree that is NOT public: the bytes are gated by the same
// courtesy participant check the thread read makes, and that check reads a
// bearer token an `<img>` cannot send. So the bytes come through `authedActionFetch`
// like every other gated read on this surface, and the tile renders the object
// URL. ONE gate, and no short-lived signed URL minted that would outlive the
// check that authorised it.
//
// The tile is capped by HEIGHT rather than width, because a thread is read by
// scrolling and a portrait photograph filling the line would push the words
// after it a screen away. The cap itself is the viewport's rather than the
// reader's font (app/messages/messages.css says why). Tap opens the full frame
// in a dialog, so the thread is still behind it and Escape is the way out on
// every platform.
//
// The figure stays mounted while authenticated bytes load or retry. The
// stylesheet owns its bounded frame, so the local preview and stored photo
// occupy the same space.

import { useCallback, useEffect, useRef, useState } from "react";

import MessagePhotoViewer from "@/components/messages/MessagePhotoViewer";

import { authedActionFetch } from "@/lib/authedFetch";
import {
  MESSAGE_PHOTO_ASPECT_PROPERTY,
  MESSAGE_PHOTO_UNREADABLE_LINE,
  messagePhotoAltText,
  messagePhotoAspect,
} from "@/lib/messageAttachments";
import { discardBody } from "@/lib/responseBody";

type MessagePhotoProps = {
  url: string;
  width: number;
  height: number;
  senderHandle: string;
  handle: string;
  previewUrl?: string;
  onStoredLoad?: () => void;
};

export default function MessagePhoto({
  url,
  width,
  height,
  senderHandle,
  handle,
  previewUrl,
  onStoredLoad,
}: MessagePhotoProps): React.JSX.Element {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [requested, setRequested] = useState(false);
  const frame = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const closedByPointer = useRef(false);

  useEffect(() => {
    if (requested) return;
    let active = true;
    if (previewUrl || typeof IntersectionObserver === "undefined") {
      queueMicrotask(() => { if (active) setRequested(true); });
      return () => { active = false; };
    }
    const observer = new IntersectionObserver(entries => {
      if (active && entries.some(entry => entry.isIntersecting)) setRequested(true);
    }, { rootMargin: "320px 0px" });
    if (frame.current) observer.observe(frame.current);
    return () => { active = false; observer.disconnect(); };
  }, [previewUrl, requested]);

  useEffect(() => {
    if (!open) return;
    const button = opener.current;
    return () => {
      // Safari rings any scripted focus after a tap, so a pointer close asks for none.
      button?.focus({ preventScroll: true, ...(closedByPointer.current ? { focusVisible: false } : {}) });
    };
  }, [open]);

  useEffect(() => {
    if (!requested) return;
    let active = true;
    queueMicrotask(() => { if (active) { setFailed(false); setObjectUrl(null); setLoaded(false); } });
    let created: string | null = null;
    const controller = new AbortController();
    const address = handle ? `${url}?handle=${encodeURIComponent(handle)}` : url;

    void (async () => {
      try {
        const res = await authedActionFetch(address, { signal: controller.signal }, { requiresIdentity: true });
        if (!res.ok) {
          // Between learning the status and reading the body, let the body go.
          discardBody(res);
          if (active) setFailed(true);
          return;
        }
        const blob = await res.blob();
        if (!active) return;
        created = URL.createObjectURL(blob);
        setObjectUrl(created);
      } catch {
        if (active) setFailed(true);
      }
    })();

    return () => {
      active = false;
      controller.abort();
      if (created) URL.revokeObjectURL(created);
    };
  }, [url, handle, attempt, requested]);

  useEffect(() => {
    if (loaded) onStoredLoad?.();
  }, [loaded, onStoredLoad]);

  const close = useCallback((byPointer = false) => {
    closedByPointer.current = byPointer;
    setOpen(false);
  }, []);
  const viewerError = useCallback(() => { setOpen(false); setDialogError("Could not open photo. Try again."); }, []);

  // The stylesheet can enlarge the tap target without cropping the photo.
  const tile = {
    [MESSAGE_PHOTO_ASPECT_PROPERTY]: messagePhotoAspect(width, height),
  } as React.CSSProperties;

  const shownUrl = failed && !previewUrl ? null : loaded ? objectUrl : previewUrl;
  const failureLine = previewUrl ? "Could not finish loading photo." : MESSAGE_PHOTO_UNREADABLE_LINE;
  const retry = <div className={shownUrl ? "messagePhotoRetry" : "messagePhotoPending messagePhotoFailed"}>
    <span className="sr-only" role="status">{failureLine}</span>
    <button type="button" aria-label="Retry photo" title={`${failureLine} Retry photo`} onClick={() => { setAttempt(value => value + 1); }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M20 4v6h-6M4 20v-6h6M6.5 6.5a8 8 0 0 1 13 2M4.5 15.5a8 8 0 0 0 13 2" />
      </svg>
    </button>
  </div>;
  const preload = objectUrl && !loaded && !failed ? (
    // eslint-disable-next-line @next/next/no-img-element -- authenticated bytes are decoded before replacing a borrowed preview
    <img hidden src={objectUrl} alt="" onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
  ) : null;

  if (!shownUrl) {
    return <figure ref={frame} className="messagePhotoFigure" style={tile} tabIndex={0} aria-label={messagePhotoAltText(senderHandle)} onFocus={() => setRequested(true)}>
      {failed ? retry : <p className="messagePhotoPending">Loading photo</p>}
      {preload}
    </figure>;
  }

  const alt = messagePhotoAltText(senderHandle);

  return (
    <figure ref={frame} className="messagePhotoFigure" style={tile}>
      <button
        ref={opener}
        type="button"
        className="messagePhotoButton"
        onClick={() => {
          setDialogError("");
          setOpen(true);
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- gated bytes read as an object URL; no loader can fetch them */}
        <img
          className="messagePhoto"
          src={shownUrl}
          width={width}
          height={height}
          alt={alt}
          decoding="async"
          onError={() => setFailed(true)}
        />
      </button>
      {preload}
      {failed ? retry : null}
      {dialogError ? <p role="status">{dialogError}</p> : null}
      {open ? <MessagePhotoViewer url={shownUrl} alt={alt} width={width} height={height} onClose={close} onError={viewerError} /> : null}
    </figure>
  );
}
