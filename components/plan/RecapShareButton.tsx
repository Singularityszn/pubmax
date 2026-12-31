"use client";

import { offlineOrMessage } from "@/lib/apiErrorMessage";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";

import {
  readWebShareAvailable,
  serverWebShareAvailable,
  subscribeWebShare,
} from "@/lib/webShareAvailable";

import { trackEvent } from "@/lib/analytics";
import { openExternalTab } from "@/lib/openExternalTab";
import { whatsappShareHref } from "@/lib/shareArtifacts";

// The share of a PUBLISHED recap. A public recap exists only after every person
// approved their own photos and identity, so this never sees a private night.
// The private recap opens the Night Story consent flow instead.
//
// React 19 hygiene: the "Copied" flash is set in the click handler and cleared
// from a setTimeout in a ref — never from an effect body.

type RecapShareButtonProps = {
  planId: string;
  // WhatsApp-first one-liner (from lib/recapView buildRecapShareText).
  shareText: string;
  // Absolute or relative URL of the APPROVED public recap.
  shareUrl: string;
};

function toAbsoluteUrl(url: string): string {
  if (typeof window === "undefined") return url;
  try {
    return new URL(url, window.location.origin).toString();
  } catch {
    return url;
  }
}

export default function RecapShareButton({ planId, shareText, shareUrl }: RecapShareButtonProps) {
  const [copied, setCopied] = useState(false);
  const [shareError, setShareError] = useState("");
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canNativeShare = useSyncExternalStore(
    subscribeWebShare,
    readWebShareAvailable,
    serverWebShareAvailable,
  );

  const flashCopied = useCallback(() => {
    setCopied(true);
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => {
      setCopied(false);
      resetTimer.current = null;
    }, 2000);
  }, []);

  const handleNativeShare = useCallback(async () => {
    const absolute = toAbsoluteUrl(shareUrl);
    setShareError("");
    try {
      await navigator.share({ text: shareText, url: absolute });
      trackEvent("recap_shared", { channel: "native", planId });
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      setShareError(
        offlineOrMessage("Couldn't share the link. Try again.")
      );
    }
  }, [shareUrl, shareText, planId]);

  const handleCopy = useCallback(async () => {
    const absolute = toAbsoluteUrl(shareUrl);
    setShareError("");
    try {
      await navigator.clipboard.writeText(absolute);
      trackEvent("recap_shared", { channel: "copy", planId });
      flashCopied();
    } catch {
      setShareError(
        offlineOrMessage("Couldn't copy the link. Try again.")
      );
    }
  }, [shareUrl, planId, flashCopied]);

  return (
    <div className="recapShare" role="group" aria-label="Share this recap">
      <a
        className="recapShare__cta"
        href={whatsappShareHref(shareText, shareUrl)}
        onClick={(event) => {
          event.preventDefault();
          setShareError("");
          try {
            const opened = openExternalTab(whatsappShareHref(shareText, toAbsoluteUrl(shareUrl)));
            if (!opened) {
              setShareError(
                offlineOrMessage("Couldn't open WhatsApp. Try again.")
              );
              return;
            }
            trackEvent("recap_shared", { channel: "whatsapp", planId });
          } catch {
            setShareError(
              offlineOrMessage("Couldn't open WhatsApp. Try again.")
            );
          }
        }}
        target="_blank"
        rel="noreferrer"
      >
        Send on WhatsApp
      </a>
      {canNativeShare ? (
        <button type="button" className="recapShare__btn" onClick={handleNativeShare}>
          Share&hellip;
        </button>
      ) : null}
      <button type="button" className="recapShare__btn" onClick={handleCopy} aria-label={copied ? "Link copied" : "Copy link"}>
        {copied ? "Copied" : "Copy link"}
      </button>
      <span className="recapShare__confirm" role="status" aria-live="polite">
        {copied ? "Copied" : shareError}
      </span>
    </div>
  );
}
