"use client";

import { Ellipsis, Heart, MapPin, Pause, Play, Send, Volume2, VolumeX, X } from "lucide-react";
import type { Route } from "next";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent, type PointerEvent } from "react";
import { profilePath } from "@/lib/appLink";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionJson } from "@/lib/authedFetch";
import { prefersReducedMotion } from "@/lib/reducedMotion";
import { relativeTime } from "@/lib/relativeTime";
import { SOCIAL_STORIES_PATH, type SocialStory, type StoryAction } from "@/lib/socialStories";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import StoryDialog from "./StoryDialog";
import StoryPlayback from "./StoryPlayback";

type Panel = "menu" | "viewers" | "delete" | null;
// Cheers on a story is a chat reply, so it goes once per story and a retry reuses its id.
const storyCheers = new Map<string, { clientMessageId: string; sent: boolean }>();

type Viewer = { handle: string; seenAt: string };

type StoryViewerProps = {
  story: SocialStory;
  segments: SocialStory[];
  hasPrevious: boolean;
  viewerHandle: string;
  muted: boolean;
  onMute: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onClose: () => void;
  onSeen: () => void;
  onRemove: () => void;
  returnFocus: () => HTMLElement | null;
};

export default function StoryViewer(props: StoryViewerProps) {
  const { story, onClose, returnFocus } = props;
  const name = story.owned ? "Your story" : story.authorName || `@${story.authorHandle}`;
  return <StoryDialog label={name} className="storyViewer" onClose={onClose} returnFocus={returnFocus}>
    <StoryViewerContent key={story.id} {...props} />
  </StoryDialog>;
}

function StoryAuthor({ story, name }: { story: SocialStory; name: string }) {
  const when = relativeTime(story.createdAt);
  const author = <>
    {story.avatarUrl ? <Image unoptimized width={32} height={32} src={story.avatarUrl} alt="" /> : null}
    <span>{name}{when ? <small>{when}</small> : null}</span>
  </>;
  return story.owned ? <span className="storyViewer__author">{author}</span>
    : <Link<string> prefetch={false} href={profilePath(story.authorHandle)} className="storyViewer__author">{author}</Link>;
}

function StoryPub({ story }: { story: SocialStory }) {
  if (!story.venueName) return null;
  const pub = <><MapPin size={16} aria-hidden="true" /> {story.venueName}</>;
  return story.venueId
    ? <Link<string> prefetch={false} href={`/pubs/${encodeURIComponent(story.venueId)}` as Route} className="storyViewer__pub">{pub}</Link>
    : <p className="storyViewer__pub">{pub}</p>;
}

function StoryViewerContent({ story, segments, hasPrevious, viewerHandle, muted, onMute, onPrevious, onNext, onClose, onSeen, onRemove }: StoryViewerProps) {
  const [ready, setReady] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [paused, setPaused] = useState(prefersReducedMotion);
  const [holding, setHolding] = useState(false);
  const [hidden, setHidden] = useState(() => document.hidden);
  const [panel, setPanel] = useState<Panel>(null);
  const [viewers, setViewers] = useState<Viewer[] | null>(null);
  const [reply, setReply] = useState("");
  const [replyFocused, setReplyFocused] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const progress = useRef<HTMLSpanElement>(null);
  const photoElapsed = useRef(0);
  const nextStory = useRef(onNext);
  const closeButton = useRef<HTMLButtonElement>(null);
  const gesture = useRef<{ x: number; y: number; time: number } | null>(null);
  const ignoreClick = useRef(false);
  const operation = useRef<AbortController | null>(null);
  const replyKey = useRef<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const cheerKey = `${viewerHandle}:${story.id}`;
  const [cheered, setCheered] = useState(() => storyCheers.get(cheerKey)?.sent === true);
  useDismissOnEscape(panel !== null, () => setPanel(null), panelRef);
  const playing = !mediaError && !paused && !holding && !hidden && !panel && !replyFocused && !busy;
  const onAutoplayRefused = useCallback(() => setPaused(true), []);

  useEffect(() => {
    nextStory.current = onNext;
  }, [onNext]);

  useEffect(() => {
    if (story.kind !== "photo" || !ready || !playing) return;
    const started = performance.now();
    const elapsed = photoElapsed.current;
    let frame: number;
    function tick(now: number) {
      const total = Math.min(elapsed + now - started, 6_000);
      if (progress.current) progress.current.style.transform = `scaleX(${total / 6_000})`;
      if (total >= 6_000) nextStory.current();
      else frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => {
      photoElapsed.current = Math.min(elapsed + performance.now() - started, 6_000);
      cancelAnimationFrame(frame);
    };
  }, [story.kind, ready, playing]);

  useEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
    const update = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      operation.current?.abort();
    };
  }, []);

  function beginGesture(event: PointerEvent<HTMLButtonElement>) {
    gesture.current = { x: event.clientX, y: event.clientY, time: performance.now() };
    ignoreClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    setHolding(true);
  }

  function endGesture(event: PointerEvent<HTMLButtonElement>) {
    const start = gesture.current;
    gesture.current = null;
    setHolding(false);
    if (!start) return;
    const horizontal = Math.abs(event.clientX - start.x);
    const down = event.clientY - start.y;
    ignoreClick.current = performance.now() - start.time > 250 || Math.abs(down) > 20 || horizontal > 20;
    if (down > 65 && down > horizontal) onClose();
  }

  function tap(event: MouseEvent<HTMLButtonElement>, move: () => void) {
    if (event.detail === 0 || !ignoreClick.current) move();
    ignoreClick.current = false;
  }

  async function request<T>(path: string, fallback: string, body?: object): Promise<T | null> {
    if (operation.current) return null;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setError("");
    try {
      const { response, body: result } = await authedActionJson<T & { error?: string }>(path, {
        signal: controller.signal,
        ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      }, { requiresIdentity: true });
      if (!response.ok) throw new Error(errorMessageFrom(result, fallback));
      return controller.signal.aborted ? null : result;
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : fallback);
      return null;
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function showViewers() {
    setPanel("viewers");
    const data = await request<{ viewers: Viewer[] }>(`${SOCIAL_STORIES_PATH}?story=${story.id}&asset=viewers`, "Couldn’t load viewers.");
    if (data) setViewers(data.viewers);
  }

  async function remove(action: Exclude<StoryAction, "seen">) {
    const result = await request<{ ok: boolean }>(SOCIAL_STORIES_PATH, "Couldn’t update the story.", { id: story.id, action });
    if (result?.ok) onRemove();
  }

  async function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reply.trim()) return;
    replyKey.current ??= crypto.randomUUID();
    const sent = await request<{ conversationId: string }>("/api/messages", "Couldn’t send your reply.", {
      action: "send", handle: viewerHandle, other: story.authorHandle, body: reply.trim(), storyId: story.id,
      clientMessageId: replyKey.current,
    });
    if (sent) {
      setReply("");
      setNotice("Reply sent.");
      replyKey.current = null;
    }
  }

  async function sendCheers() {
    if (cheered) return;
    const cheer = storyCheers.get(cheerKey) ?? { clientMessageId: crypto.randomUUID(), sent: false };
    storyCheers.set(cheerKey, cheer);
    const sent = await request<{ conversationId: string }>("/api/messages", "Couldn’t send your cheers.", {
      action: "send", handle: viewerHandle, other: story.authorHandle, body: "Cheers", storyId: story.id,
      clientMessageId: cheer.clientMessageId,
    });
    if (sent) {
      cheer.sent = true;
      setCheered(true);
      setNotice("Cheers sent.");
    }
  }

  const name = story.owned ? "Your story" : story.authorName || `@${story.authorHandle}`;
  const activeIndex = segments.findIndex(({ id }) => id === story.id);
  return (
      <div className="storyViewer__frame" onKeyDown={(event) => {
        if (event.target instanceof HTMLInputElement || panel || event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "ArrowLeft") onPrevious();
        if (event.key === "ArrowRight") onNext();
      }}>
        <StoryPlayback story={story} playing={playing} muted={muted} onEnd={onNext} onAutoplayRefused={onAutoplayRefused}
          onError={() => setMediaError(true)} onReady={() => { setReady(true); onSeen(); }}
          onProgress={(value) => { if (progress.current) progress.current.style.transform = `scaleX(${value})`; }} />
        <div className="storyViewer__gestures">
          {[-1, 1].map((direction) => (
            <button key={direction} type="button" aria-label={direction < 0 ? "Previous story" : "Next story"}
              aria-disabled={direction < 0 && !hasPrevious ? true : undefined}
              onContextMenu={(event) => event.preventDefault()}
              onPointerDown={beginGesture} onPointerUp={endGesture}
              onPointerCancel={() => { gesture.current = null; setHolding(false); }}
              onClick={(event) => tap(event, direction < 0 ? onPrevious : onNext)} />
          ))}
        </div>
        <header className="storyViewer__header">
          <div className="storyViewer__progress" aria-label={`Story ${activeIndex + 1} of ${segments.length}`}>
            {segments.map(({ id }, index) => <div key={id} className="storyViewer__track">
              {index < activeIndex ? <span className="storyViewer__complete" /> : null}
              {index === activeIndex ? <span ref={progress} /> : null}
            </div>)}
          </div>
          <div className="storyViewer__toolbar">
            <StoryAuthor story={story} name={name} />
            <button type="button" className="storyIcon" aria-label={paused ? "Play story" : "Pause story"}
              onClick={() => setPaused(!paused)}>{paused ? <Play size={20} /> : <Pause size={20} />}</button>
            {story.kind === "video" ? <button type="button" className="storyIcon" aria-label={muted ? "Unmute story" : "Mute story"} onClick={onMute}>
              {muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
            </button> : null}
            <button type="button" className="storyIcon" aria-label="Story options" aria-expanded={panel === "menu"}
              onClick={() => setPanel(panel ? null : "menu")}><Ellipsis size={20} /></button>
            <button ref={closeButton} type="button" className="storyIcon" aria-label="Close story" onClick={onClose} data-story-initial-focus><X size={24} /></button>
          </div>
          {panel ? <div ref={panelRef} className="storyViewer__panel">
            {panel === "menu" && (story.owned ? <>
              <button type="button" onClick={() => void showViewers()}>Who viewed</button>
              <button type="button" onClick={() => setPanel("delete")}>Delete story</button>
            </> : <>
              <button type="button" disabled={busy} onClick={() => void remove("hide")}>Hide story</button>
              <button type="button" disabled={busy} onClick={() => void remove("report")}>Report story</button>
            </>)}
            {panel === "delete" ? <>
              <p>Delete this story?</p>
              <button type="button" disabled={busy} onClick={() => void remove("delete")}>Delete</button>
              <button type="button" onClick={() => setPanel(null)}>Cancel</button>
            </> : null}
            {panel === "viewers" ? <>
              <strong>Who viewed</strong>
              {viewers ? viewers.length ? <ul>{viewers.map(({ handle }) => <li key={handle}>@{handle}</li>)}</ul> : <p>No views yet.</p>
                : busy ? <p role="status">Loading viewers…</p> : <button type="button" onClick={() => void showViewers()}>Try again</button>}
              <button type="button" onClick={() => setPanel(null)}>Done</button>
            </> : null}
          </div> : null}
        </header>
        {mediaError || story.state === "rejected" ? <p className="storyViewer__mediaError">Couldn’t load this story.</p> : null}
        <footer className="storyViewer__footer">
          {story.state === "pending" ? <p role="status">Only you can see this unpublished story.</p> : null}
          {story.caption ? <p className="storyViewer__caption">{story.caption}</p> : null}
          <StoryPub story={story} />
          {error ? <p role="alert">{error}</p> : null}
          {notice ? <p role="status">{notice}</p> : null}
          {!story.owned && story.canReply === false ? <p>Follow each other to reply.</p> : null}
          {!story.owned && story.canReply !== false ? <div className="storyViewer__respond"><form className="storyViewer__reply" onSubmit={(event) => void sendReply(event)}>
            <input aria-label="Reply to story" placeholder={`Reply to ${name}…`} maxLength={400} value={reply}
              onFocus={() => setReplyFocused(true)} onBlur={() => setReplyFocused(false)}
              onChange={(event) => { setReply(event.currentTarget.value); replyKey.current = null; setNotice(""); }} />
            <button type="submit" className="storyIcon" aria-label="Send reply" disabled={busy || !reply.trim()}><Send size={20} /></button>
          </form>
          <button type="button" className="storyIcon storyViewer__cheer" aria-label={cheered ? "Cheers sent" : "Send cheers in chat"} aria-pressed={cheered} disabled={busy || cheered} onClick={() => void sendCheers()}><Heart size={24} aria-hidden="true" /></button>
          </div> : null}
        </footer>
      </div>
  );
}
