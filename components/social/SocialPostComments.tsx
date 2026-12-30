"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import HandleAvatar from "@/components/profile/HandleAvatar";
import { profilePath } from "@/lib/appLink";
import { authedActionFetch, authedFetch } from "@/lib/authedFetch";
import { relativeTime } from "@/lib/relativeTime";
import { discardBody } from "@/lib/responseBody";
import { SOCIAL_REPORT_REASONS, SOCIAL_REPORT_REASON_LABELS, type SocialCommentDTO, type SocialReportReason } from "@/lib/socialInteractions";

const INTERACTIONS = "/api/social/interactions";
type CommentPage = { items: SocialCommentDTO[]; nextCursor: string | null };

async function readComments(postId: string, parentId?: string, cursor?: string, signal?: AbortSignal): Promise<CommentPage> {
  const params = new URLSearchParams({ view: "comments", postId });
  if (parentId) params.set("parentId", parentId);
  if (cursor) params.set("cursor", cursor);
  const response = await authedFetch(`${INTERACTIONS}?${params}`, { signal }, { requiresIdentity: true });
  if (!response.ok) {
    discardBody(response);
    throw new Error("Comments unavailable");
  }
  const page = await response.json() as CommentPage;
  if (!Array.isArray(page.items)) throw new Error("Comments unavailable");
  return page;
}

async function writeCommentAction(data: object, key?: string): Promise<Response> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (key) headers.set("Idempotency-Key", key);
  const response = await authedActionFetch(INTERACTIONS, {
    method: "POST",
    headers,
    body: JSON.stringify(data),
  }, { requiresIdentity: true });
  if (!response.ok) {
    discardBody(response);
    throw new Error("Comment action refused");
  }
  return response;
}

function CommentForm({ postId, parentId, onSent }: {
  postId: string;
  parentId?: string;
  onSent: (comment: SocialCommentDTO) => void;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const request = useRef<{ body: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const label = parentId ? "Write a reply" : "Add a comment";
  useEffect(() => {
    if (parentId) input.current?.focus();
  }, [parentId]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setNotice("");
    try {
      if (request.current?.body !== body) request.current = { body, key: crypto.randomUUID() };
      const response = await writeCommentAction({ action: "comment", postId, body, parentId }, request.current.key);
      const { comment } = await response.json() as { comment: SocialCommentDTO };
      onSent(comment);
      request.current = null;
      setDraft("");
    } catch {
      setNotice("That didn't send. Try again.");
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  return (
    <>
      <form className="socialPostComments__form" onSubmit={(event) => void send(event)}>
        <label htmlFor={inputId} className="socialPostComments__label">{label}</label>
        <input ref={input} id={inputId} value={draft} maxLength={1000} placeholder={label} readOnly={sending}
          onChange={(event) => setDraft(event.currentTarget.value)} />
        <button type="submit" disabled={sending || !draft.trim()}>Send</button>
      </form>
      {notice ? <p role="alert">{notice}</p> : null}
    </>
  );
}

function CommentItem({ postId, comment, canReply, writable, onRemove }: {
  postId: string;
  comment: SocialCommentDTO;
  canReply: boolean;
  writable: boolean;
  onRemove: (id: string) => void;
}) {
  const [threadOpen, setThreadOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const threadId = useId();
  const approved = comment.moderationState === "approved";
  const time = relativeTime(comment.createdAt);

  async function remove() {
    setPending(true);
    setNotice("");
    try {
      discardBody(await writeCommentAction({ action: "remove_comment", id: comment.id }));
      onRemove(comment.id);
    } catch {
      setNotice("That comment could not be deleted. Try again.");
      setPending(false);
    }
  }

  async function report(reason: SocialReportReason) {
    setReportOpen(false);
    setPending(true);
    try {
      discardBody(await writeCommentAction({ action: "report", kind: "comment", id: comment.id, reason }));
      setNotice("Comment reported.");
    } catch {
      setNotice("That report did not send. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <li className="socialPostComment">
      <Link<string> prefetch={false} href={profilePath(comment.author.handle)} className="socialPostComment__face" tabIndex={-1} aria-hidden="true">
        <HandleAvatar handle={comment.author.handle} size={40} />
      </Link>
      <div className="socialPostComment__text">
      <Link<string> prefetch={false} href={profilePath(comment.author.handle)}>@{comment.author.handle}</Link> {comment.body}
      {time ? <> <time dateTime={comment.createdAt}>{time}</time></> : null}
      <div className="socialPostComments__actions">
        {approved && canReply ? (
          <button type="button" aria-expanded={threadOpen} aria-controls={threadId} onClick={() => setThreadOpen(!threadOpen)}>{writable ? "Reply" : "Replies"}</button>
        ) : null}
        {comment.ownedByViewer ? (
          <button type="button" disabled={pending} onClick={() => setConfirmRemove(!confirmRemove)}>Delete</button>
        ) : approved ? (
          <button type="button" disabled={pending} aria-expanded={reportOpen} onClick={() => setReportOpen(!reportOpen)}>Report comment</button>
        ) : null}
      </div>
      {confirmRemove ? (
        <div className="socialPostComments__actions">
          <span>Delete your comment?</span>
          <button type="button" disabled={pending} onClick={() => void remove()}>Delete comment</button>
          <button type="button" disabled={pending} onClick={() => setConfirmRemove(false)}>Cancel</button>
        </div>
      ) : null}
      {reportOpen ? (
        <div className="socialPostReport" role="group" aria-label="Why are you reporting this comment?">
          {SOCIAL_REPORT_REASONS.map((reason) => (
            <button key={reason} type="button" onClick={() => void report(reason)}>{SOCIAL_REPORT_REASON_LABELS[reason]}</button>
          ))}
        </div>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {threadOpen ? (
        <div id={threadId} className="socialPostComments__thread">
          <CommentThread postId={postId} parentId={comment.id} writable={writable} />
        </div>
      ) : null}
      </div>
    </li>
  );
}

function CommentThread({ postId, parentId, writable, lead }: { postId: string; parentId?: string; writable: boolean; lead?: ReactNode }) {
  const [page, setPage] = useState<CommentPage | null>(null);
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const readMore = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void readComments(postId, parentId, undefined, controller.signal).then(
      (result) => { if (!controller.signal.aborted) setPage(result); },
      () => { if (!controller.signal.aborted) setError(true); },
    );
    return () => {
      controller.abort();
      readMore.current?.abort();
    };
  }, [attempt, parentId, postId]);

  async function loadMore() {
    if (!page?.nextCursor || readMore.current) return;
    const controller = new AbortController();
    readMore.current = controller;
    setLoadingMore(true);
    setError(false);
    try {
      const result = await readComments(postId, parentId, page.nextCursor, controller.signal);
      if (!controller.signal.aborted) {
        setPage((current) => {
          const items = current?.items ?? [];
          const seen = new Set(items.map(({ id }) => id));
          return { ...result, items: [...items, ...result.items.filter(({ id }) => !seen.has(id))] };
        });
      }
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      readMore.current = null;
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  const thread = (
    <>
      {!page && !error ? <p role="status">{parentId ? "Loading replies…" : "Loading comments…"}</p> : null}
      {error ? (
        <div role="alert">
          <p>{parentId ? "Replies could not load." : "Comments could not load."}</p>
          <button type="button" onClick={() => {
            if (page) void loadMore();
            else { setError(false); setAttempt((value) => value + 1); }
          }}>Retry</button>
        </div>
      ) : null}
      {page?.items.length === 0 ? <p className="socialPostComments__empty">{parentId ? "No replies yet." : "No comments yet."}</p> : null}
      {page && page.items.length > 0 ? (
        <ul>
          {page.items.map((comment) => (
            <CommentItem key={comment.id} postId={postId} comment={comment} canReply={!parentId} writable={writable}
              onRemove={(id) => setPage((current) => current && { ...current, items: current.items.filter((item) => item.id !== id) })} />
          ))}
        </ul>
      ) : null}
      {page?.nextCursor && !error ? (
        <button type="button" onClick={() => void loadMore()} disabled={loadingMore}>{parentId ? "More replies" : "More comments"}</button>
      ) : null}
    </>
  );
  const form = writable && page ? <CommentForm postId={postId} parentId={parentId} onSent={(comment) => {
    setPage((current) => current && { ...current, items: [comment, ...current.items.filter(({ id }) => id !== comment.id)] });
  }} /> : null;
  if (parentId) return <>{thread}{form}</>;
  return (
    <>
      <div className="socialPostComments__scroll">
        {lead}
        {thread}
        {writable ? null : <p className="socialPostComments__empty">Comments are closed on this post.</p>}
      </div>
      {form ? <div className="socialPostComments__pinned">{form}</div> : null}
    </>
  );
}

export default function SocialPostComments({ postId, id, writable, lead }: {
  postId: string;
  id: string;
  writable: boolean;
  lead?: ReactNode;
}) {
  return (
    <section id={id} className="socialPostComments" aria-label="Comments">
      <CommentThread key={postId} postId={postId} writable={writable} lead={lead} />
    </section>
  );
}
