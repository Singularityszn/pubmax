"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { LockKeyhole, MessageCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { NightNote, NightSheet } from "@/components/plan/nightScreen";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import type { ContentShareSurface } from "@/lib/analyticsEvents";
import { openExternalTab } from "@/lib/openExternalTab";
import { whatsappShareHref } from "@/lib/shareArtifacts";
import { recordShare } from "@/lib/shareSheet";

/** The private invite: the night, one line, and two ways to send the link. */
export default function NightShareSheet({ title, heading, when, line, text, link, problem, busy, surface = "plan", verifyLink, onCopyBusy, onCancel, onRetry, onShared, onClose }: {
  title: string; heading: string; when: string; line: string; text: string;
  /** Empty while the link is being made. */
  link: string;
  problem: string; busy: boolean;
  /** Where the share started, for `content_shared`. */
  surface?: ContentShareSurface;
  verifyLink?: () => Promise<boolean>;
  /** A host can minimise this sheet while the clipboard still owns the write. */
  onCopyBusy?: (pending: boolean) => void;
  onCancel?: () => void;
  onRetry: () => void;
  /** What to tell the host. We see WhatsApp open or a link copied, never a message sent. */
  onShared: (said: string, dismissed?: boolean) => void;
  onClose: () => void;
}) {
  const [failed, setFailed] = useState("");
  const [sharing, setSharing] = useState(false);
  const present = useRef(true);
  useEffect(() => {
    present.current = true;
    return () => { present.current = false; };
  }, []);
  const disabled = busy || sharing || !link;
  const trouble = failed || problem;

  async function copy() {
    const message = `${text} ${link}`;
    if (!verifyLink) return navigator.clipboard.writeText(message);
    // Safari needs the clipboard request inside the tap. Supply the text only after the Plan read.
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      const checked = verifyLink().then(ok => {
        if (!ok || !present.current) throw new Error("Invite unavailable");
        return new Blob([message], { type: "text/plain" });
      });
      await Promise.all([checked, navigator.clipboard.write([new ClipboardItem({ "text/plain": checked })])]);
      return;
    }
    if (await verifyLink() && present.current) return navigator.clipboard.writeText(message);
    throw new Error("Invite unavailable");
  }

  async function share(channel: "whatsapp" | "copy") {
    if (disabled) return;
    setSharing(true);
    setFailed("");
    try {
      if (channel === "whatsapp") {
        if (verifyLink && (!await verifyLink() || !present.current)) return;
        if (!openExternalTab(whatsappShareHref(text, link), verifyLink ? "_self" : "_blank")) {
          return setFailed("WhatsApp didn’t open. Copy the link instead.");
        }
        recordShare(surface, "whatsapp");
        trackEvent("plan_invite_sent", { channel: "whatsapp" });
        onShared("Pick who gets it in WhatsApp.");
      } else {
        onCopyBusy?.(true);
        await copy();
        if (!present.current) {
          if (onCopyBusy) onShared("Invite link copied.", true);
          return;
        }
        recordShare(surface, "copy");
        trackEvent("plan_invite_link_copied");
        onShared("Invite link copied.");
      }
    } catch {
      setFailed(channel === "copy" ? "Couldn’t copy the link. Try again." : "WhatsApp didn’t open. Copy the link instead.");
    } finally {
      if (channel === "copy") onCopyBusy?.(false);
      setSharing(false);
    }
  }

  return (
    <NightSheet title={title} onClose={onClose}
      actions={problem && !link ? <Button size="large" shape="pill" disabled={busy} onClick={onRetry}>Try again</Button> : <>
        <Button size="large" shape="pill" disabled={disabled} onClick={() => void share("whatsapp")}><MessageCircle size={ICON_SIZE.inline} aria-hidden="true" />Share on WhatsApp</Button>
        <button type="button" className="nightAction" disabled={disabled} onClick={() => void share("copy")}>Copy invite link</button>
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
