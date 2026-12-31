"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { Bookmark, Flag, Heart, MessageCircle, Send } from "lucide-react";
import { useEffect, useId, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import SocialCommentsSheet from "@/components/social/SocialCommentsSheet";
import dynamic from "next/dynamic";
import { authedActionFetch, authedFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { SOCIAL_REPORT_REASONS, SOCIAL_REPORT_REASON_LABELS, type SocialReportReason } from "@/lib/socialInteractions";

type Preview = { handle: string; body: string };

type Summary = {
  cheered: boolean;
  saved: boolean;
  cheerCount: number;
};

const SocialPostShare = dynamic(() => import("@/components/social/SocialPostShare"), { loading: () => <p role="status">Opening share options…</p> });
const SocialPostComments = dynamic(() => import("@/components/social/SocialPostComments"), { loading: () => <p role="status">Loading comments…</p> });

/** The menu is above a tall picture and the reasons are below it, so bring them to the reader. */
function revealReport(group: HTMLDivElement | null) {
  group?.scrollIntoView({ block: "center" });
  group?.focus({ preventScroll: true });
}

export type SocialPostReactionActions = { cheer: () => void; openComments: (opener: HTMLElement) => void; openReport: (opener: HTMLElement | null) => void };

// One post can hold two rows at once: its card and its reel. A change in one shows in the other.
type SummaryListener = (postId: string, summary: Summary) => void;
const summaryListeners = new Set<SummaryListener>();

/**
 * The row under a post: Cheers, comments, send and save, the way a photo app
 * lays them out. Report sits here too, unless the host has it in a menu. Counts are what this post has, read for the viewer; no
 * count ever changes where a post sits in a feed (the feed stays in time
 * order).
 */
export default function SocialPostActions({
  postId,
  reactionRef,
  caption,
  previewComment = false,
  commentsLocked = false,
  shareable = false,
  reportInMenu = false,
  thread,
}: {
  postId: string;
  reactionRef?: Ref<SocialPostReactionActions>;
  caption?: ReactNode;
  previewComment?: boolean;
  commentsLocked?: boolean;
  shareable?: boolean;
  reportInMenu?: boolean;
  /** What the comment sheet shows above the comments. */
  thread?: ReactNode;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [summaryAttempt, setSummaryAttempt] = useState(0);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsMounted, setCommentsMounted] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareMounted, setShareMounted] = useState(false);
  const [reactionPending, setReactionPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const reportGroup = useRef<HTMLDivElement>(null);
  const reportOpener = useRef<HTMLElement>(null);
  const commentsId = useId();
  const shareId = useId();
  const reactionInFlight = useRef(false);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const commentsOpener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let started = false;
    const read = () => {
      if (started || controller.signal.aborted) return;
      started = true;
      void authedFetch(`/api/social/interactions?view=summary&postId=${encodeURIComponent(postId)}${previewComment ? "&preview=1" : ""}`, {
        credentials: "same-origin",
        signal: controller.signal,
      }, { requiresIdentity: true })
        .then((response) => {
          if (!response.ok) {
            discardBody(response);
            throw new Error("Reactions unavailable");
          }
          return response.json();
        })
        .then((body: { summary?: Summary; preview?: Preview } | null) => {
          const value = body?.summary;
          if (!value || typeof value.cheered !== "boolean" || typeof value.saved !== "boolean" ||
            !Number.isSafeInteger(value.cheerCount) || value.cheerCount < 0) {
            throw new Error("Reactions unavailable");
          }
          if (controller.signal.aborted) return;
          setSummary(value);
          const comment = body?.preview;
          setPreview(comment?.handle && comment.body ? comment : null);
        })
        .catch(() => {
          if (!controller.signal.aborted) setSummaryError(true);
        });
    };
    let observer: IntersectionObserver | null = null;
    if (actionsRef.current && typeof IntersectionObserver === "function") {
      observer = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        observer?.disconnect();
        read();
      }, { rootMargin: "600px 0px" });
      observer.observe(actionsRef.current);
    } else {
      read();
    }
    return () => {
      observer?.disconnect();
      controller.abort();
    };
  }, [postId, summaryAttempt, previewComment]);

  useEffect(() => {
    const listener: SummaryListener = (changedId, changed) => {
      if (changedId === postId) setSummary(changed);
    };
    summaryListeners.add(listener);
    return () => { summaryListeners.delete(listener); };
  }, [postId]);

  function publishSummary(changed: Summary) {
    for (const listener of summaryListeners) listener(postId, changed);
  }

  function openComments(opener: HTMLElement) {
    commentsOpener.current = opener;
    setCommentsMounted(true);
    setCommentsOpen(true);
  }

  async function setReaction(kind: "cheer" | "save", on: boolean) {
    if (!summary || reactionInFlight.current || (kind === "cheer" ? summary.cheered : summary.saved) === on) return;
    reactionInFlight.current = true;
    setReactionPending(true);
    setNotice(null);
    const previous = summary;
    publishSummary(kind === "cheer"
      ? { ...summary, cheered: on, cheerCount: Math.max(0, summary.cheerCount + (on ? 1 : -1)) }
      : { ...summary, saved: on });
    try {
      const response = await authedActionFetch("/api/social/interactions", {
        method: on ? "PUT" : "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "desired", postId, kind }),
      }, { requiresIdentity: true });
      discardBody(response);
      if (!response.ok) throw new Error("refused");
    } catch {
      publishSummary(previous);
      setNotice(kind === "cheer" ? "Couldn't send cheers. Try again." : "Couldn't save that. Try again.");
    } finally {
      reactionInFlight.current = false;
      setReactionPending(false);
    }
  }

  useImperativeHandle(reactionRef, () => ({
    cheer: () => void setReaction("cheer", true),
    openComments,
    openReport: (opener) => {
      reportOpener.current = opener;
      flushSync(() => setReportOpen(true));
      revealReport(reportGroup.current);
    },
  }));

  async function report(reason: SocialReportReason) {
    setReportOpen(false);
    try {
      const response = await authedActionFetch("/api/social/interactions", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "report", kind: "post", id: postId, reason }),
      }, { requiresIdentity: true });
      discardBody(response);
      setNotice(response.ok ? "Reported. We read every report." : "Couldn't send that report. Try again.");
    } catch {
      setNotice("Couldn't send that report. Try again.");
    }
  }

  const cheerCount = summary?.cheerCount ?? 0;
  return (
    <div className="socialPostActions" ref={actionsRef}>
      <div className="socialPostActions__row">
        <button
          type="button"
          className="socialPostAction socialPostAction--cheer"
          aria-pressed={summary?.cheered ?? false}
          disabled={!summary || reactionPending}
          onClick={() => void setReaction("cheer", !summary?.cheered)}
        >
          <Heart size={ICON_SIZE.large} aria-hidden="true" />
          <span className="socialPostAction__name">Cheers</span>
          {cheerCount > 0 ? <span>{` ${cheerCount}`}</span> : null}
        </button>
        <button
          type="button"
          className="socialPostAction socialPostAction--comment"
          aria-label="Comment"
          aria-haspopup="dialog"
          aria-expanded={commentsOpen}
          onClick={(event) => openComments(event.currentTarget)}
        >
          <MessageCircle size={ICON_SIZE.large} aria-hidden="true" />
          <span>Comment</span>
        </button>
        {shareable ? (
          <button type="button" className="socialPostAction" aria-label="Share post" aria-expanded={shareOpen}
            aria-controls={shareId} onClick={() => { setShareMounted(true); setShareOpen(!shareOpen); }}>
            <Send size={ICON_SIZE.large} aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          className="socialPostAction socialPostAction--end"
          aria-pressed={summary?.saved ?? false}
          aria-label={summary?.saved ? "Saved" : "Save"}
          disabled={!summary || reactionPending}
          onClick={() => void setReaction("save", !summary?.saved)}
        >
          <Bookmark size={ICON_SIZE.large} aria-hidden="true" />
        </button>
        {reportInMenu ? null : (
          <button
            type="button"
            className="socialPostAction"
            aria-label="Report this post"
            aria-expanded={reportOpen}
            onClick={() => setReportOpen((open) => !open)}
          >
            <Flag size={ICON_SIZE.large} aria-hidden="true" />
          </button>
        )}
      </div>
      {caption}
      {previewComment && preview ? (
        <button type="button" className="socialPostReply" onClick={event => openComments(event.currentTarget)} aria-haspopup="dialog">
          <span><strong>{preview.handle}</strong> {preview.body}</span>
        </button>
      ) : null}
      {summaryError ? (
        <div role="alert">
          <p>Couldn&rsquo;t load reactions.</p>
          <Button type="button" variant="secondary" shape="pill" onClick={() => {
            setSummaryError(false);
            setSummaryAttempt((attempt) => attempt + 1);
          }}>Try again</Button>
        </div>
      ) : null}
      {reportOpen ? (
        <div ref={reportGroup} tabIndex={-1} className="socialPostReport" role="group" aria-label="Why are you reporting this post?">
          {SOCIAL_REPORT_REASONS.map((reason) => (
            <button key={reason} type="button" onClick={() => void report(reason)}>{SOCIAL_REPORT_REASON_LABELS[reason]}</button>
          ))}
          {reportInMenu ? <button type="button" onClick={() => { setReportOpen(false); reportOpener.current?.focus(); }}>Cancel</button> : null}
        </div>
      ) : null}
      {notice ? <p className="socialPostActions__notice" role="status">{notice}</p> : null}
      {commentsMounted ? (
        <SocialCommentsSheet open={commentsOpen} opener={commentsOpener} onClose={() => {
          setCommentsOpen(false);
          if (previewComment) { setPreview(null); setSummaryAttempt(attempt => attempt + 1); }
        }}>
          <SocialPostComments id={commentsId} postId={postId} writable={!commentsLocked} lead={thread} />
        </SocialCommentsSheet>
      ) : null}
      {shareMounted && shareable ? <SocialPostShare id={shareId} postId={postId} hidden={!shareOpen} /> : null}
    </div>
  );
}
