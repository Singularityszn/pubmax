"use client";

import { ReadyButton } from "@/components/ui/ready-button";

import { offlineOrMessage } from "@/lib/apiErrorMessage";

// "Share tonight" affordance (Wave D · D1). Shares an invite to the /tonight
// URL via the native share sheet, falling back to clipboard. Tonight needs an
// account, so a friend who opens it signs in first and the invite says so. Fires the D0 `poster_shared`
// signal on a real share/copy. Failures stay visible, and a successful copy shows a brief
// "Link copied" acknowledgement on the clipboard path.

import { useState } from "react";
import { Check, Share2 } from "lucide-react";

import { trackEvent } from "@/lib/analytics";

export default function TonightShareButton(): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  async function onShare() {
    if (typeof window === "undefined") return;
    const url = `${window.location.origin}/tonight`;
    const shareData = {
      title: "Tonight in London · PUBMAXX",
      text: "Join me on PUBMAXX tonight",
      url,
    };
    setError("");
    try {
      const nav = navigator as Navigator & {
        share?: (data: ShareData) => Promise<void>;
      };
      if (typeof nav.share === "function") {
        await nav.share(shareData);
        trackEvent("poster_shared", { surface: "tonight" });
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
        trackEvent("poster_shared", { surface: "tonight" });
        return;
      }
      setError("Could not share tonight. Try again.");
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      setError(
        offlineOrMessage("Could not share tonight. Try again.")
      );
    }
  }

  return (
    <div className="tonightShareControl">
      <div className="tonightShareAction">
        <ReadyButton
          type="button"
          className="tonightShare pressable"
          onClick={onShare}
          aria-label={copied ? "Link copied" : "Share tonight with a friend"}
        >
          {copied ? (
            <>
              <Check size={16} aria-hidden="true" />
              Link copied
            </>
          ) : (
            <>
              <Share2 size={16} aria-hidden="true" />
              Share
            </>
          )}
        </ReadyButton>
      </div>
      {error ? (
        <p
          className="tonightShareStatus"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
