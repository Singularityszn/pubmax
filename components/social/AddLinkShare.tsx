"use client";

import { useState } from "react";
import QrCode from "@/components/ui/qr-code";
import { recordShare, shareLinkViaSheet, xShareHref } from "@/lib/shareSheet";
import { whatsappShareHref } from "@/lib/shareArtifacts";
import { openExternalTab } from "@/lib/openExternalTab";
import { Button } from "@/components/ui/button";

import "./addLinkUrl.css";

/** The parent supplies the complete link, including a mutual invite token when available. */
export default function AddLinkShare({ url, mutual = false, onShared }: { url: string; mutual?: boolean; onShared?: () => void }) {
  const [notice, setNotice] = useState("");
  const text = "Add me on PUBMAXX.";
  async function share() {
    const outcome = await shareLinkViaSheet({ title: "Add me on PUBMAXX", text, url, surface: "add_link" });
    setNotice(outcome === "failed" ? "Share is unavailable here. Copy your link below." : "");
    if (outcome === "shared") onShared?.();
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      recordShare("add_link", "copy");
      setNotice("Link copied.");
      onShared?.();
    } catch {
      setNotice("Could not copy. Select the link below to copy it.");
    }
  }
  function intent(href: string, channel: "whatsapp" | "x") {
    if (openExternalTab(href)) {
      recordShare("add_link", channel);
      onShared?.();
    } else setNotice("Could not open sharing. Copy your link below.");
  }
  return (
    <section className="findLot__invite" aria-label="Your add link">
      <Button type="button" variant="primary" className="findLot__sharePrimary" onClick={() => void share()}>Share your add link</Button>
      <div className="findLot__shareActions">
        <Button type="button" variant="secondary" onClick={() => intent(whatsappShareHref(text, url), "whatsapp")}>WhatsApp</Button>
        <Button type="button" variant="secondary" onClick={() => intent(xShareHref(text, url), "x")}>X</Button>
        <Button type="button" variant="secondary" onClick={() => void share()}>Share for Instagram</Button>
        <Button type="button" variant="secondary" onClick={() => void copy()}>Copy link</Button>
      </div>
      <p className="findLot__muted">Share it in a chat, or copy it for your Instagram bio. {mutual ? "You agreed to add them back when they accept." : "They add you first. Follow back to become mates."}</p>
      <code className="confirmFollowUrl">{url}</code>
      <QrCode url={url} label="QR code for your add link" className="confirmFollowQr" />
      {notice ? <p className="findLot__muted" role="status">{notice}</p> : null}
    </section>
  );
}
