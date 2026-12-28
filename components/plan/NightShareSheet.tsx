"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { LockKeyhole, MessageCircle } from "lucide-react";
import { useState } from "react";

import { NightNote, NightSheet } from "@/components/plan/nightScreen";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import type { ContentShareSurface } from "@/lib/analyticsEvents";
import { openExternalTab } from "@/lib/openExternalTab";
import { whatsappShareHref } from "@/lib/shareArtifacts";
import { recordShare } from "@/lib/shareSheet";

/** The private invite: the night, one line, and two ways to send the link. */
export default function NightShareSheet({ title, heading, when, line, text, link, problem, busy, surface = "plan", onCancel, onRetry, onShared, onClose }: {
  title: string; heading: string; when: string; line: string; text: string;
  /** Empty while the link is being made. */
  link: string;
  problem: string; busy: boolean;
  /** Where the share started, for `content_shared`. */
  surface?: ContentShareSurface;
  onCancel?: () => void;
  onRetry: () => void;
  /** What to tell the host. We see WhatsApp open or a link copied, never a message sent. */
  onShared: (said: string) => void;
  onClose: () => void;
}) {
  const [failed, setFailed] = useState("");
  const [copying, setCopying] = useState(false);
  const disabled = busy || copying || !link;
  const trouble = failed || problem;

  function whatsapp() {
    if (!openExternalTab(whatsappShareHref(text, link))) return setFailed("WhatsApp didn’t open. Copy the link instead.");
    recordShare(surface, "whatsapp");
    trackEvent("plan_invite_sent", { channel: "whatsapp" });
    onShared("Pick who gets it in WhatsApp.");
  }

  async function copy() {
    setCopying(true);
    try {
      await navigator.clipboard.writeText(`${text} ${link}`);
    } catch {
      return setFailed("Couldn’t copy the link. Try again.");
    } finally {
      setCopying(false);
    }
    recordShare(surface, "copy");
    trackEvent("plan_invite_link_copied");
    onShared("Invite link copied.");
  }

  return (
    <NightSheet title={title} onClose={onClose}
      actions={problem && !link ? <Button size="large" shape="pill" disabled={busy} onClick={onRetry}>Try again</Button> : <>
        <Button size="large" shape="pill" disabled={disabled} onClick={whatsapp}><MessageCircle size={ICON_SIZE.inline} aria-hidden="true" />Share on WhatsApp</Button>
        <button type="button" className="nightAction" disabled={disabled} onClick={() => void copy()}>Copy invite link</button>
        {onCancel && <button type="button" className="nightAction" disabled={disabled} onClick={onCancel}>Cancel this plan</button>}
      </>}>
      <div className="nightSheet__card">
        <strong>{heading}</strong>
        <p>{when}</p>
        <p className="nightScreen__soft">{line}</p>
      </div>
      {trouble ? <p role="alert">{trouble}</p>
        : link ? <NightNote icon={LockKeyhole}>Only people with the link can reply.</NightNote>
          : <p className="nightNote" role="status">Making your invite…</p>}
    </NightSheet>
  );
}
