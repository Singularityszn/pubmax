"use client";

import { useCallback, useState } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { Share2 } from "lucide-react";

import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { PINT_SHARE_LABEL, pintShareUrl, type PintShare } from "@/lib/pintShare";

// The ghost text button's own sheet, worn as the primitive renders it
// (`uiButton uiButton--ghost`), without pulling the primitive's class-merging
// helpers into /near for one button.
import "@/components/ui/primitives.css";
import "./sharePint.css";

// "Share this pint": ONE quiet action beside a listed pint (lib/pintShare.ts).
// The caller only renders it with a `PintShare`, which exists only when the
// price, its publisher and its read day are all known, so the button cannot
// share a figure without internal evidence. The share itself (OS sheet, then the
// clipboard) is loaded on tap, so the surface pays for a button and no more.

type Status = { tone: "ok" | "error"; text: string } | null;

export default function SharePintButton({
  share,
  className,
  label = PINT_SHARE_LABEL,
}: {
  share: PintShare;
  className?: string;
  label?: string;
}) {
  const [status, setStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(false);

  const onShare = useCallback(async () => {
    const fallback = "Copy this link instead: " + PRODUCTION_SITE_ORIGIN + pintShareUrl(share.venueId);
    setStatus(null);
    setBusy(true);
    try {
      const { sharePint } = await import("@/lib/pintShareAction");
      const outcome = await sharePint(share, { origin: PRODUCTION_SITE_ORIGIN });
      if (outcome === "copied") {
        setStatus({ tone: "ok", text: "Link copied with the price." });
      } else if (outcome === "failed") {
        setStatus({ tone: "error", text: fallback });
      }
    } catch {
      setStatus({ tone: "error", text: fallback });
    } finally {
      setBusy(false);
    }
  }, [share]);

  return (
    <span className={`sharePint${className ? ` ${className}` : ""}`}>
      <button
        type="button"
        className="uiButton uiButton--ghost sharePintButton"
        aria-label={label === PINT_SHARE_LABEL ? `${label} at ${share.name}` : `${label}: ${share.name}`}
        disabled={busy}
        onClick={() => {
          void onShare();
        }}
      >
        <Share2 size={ICON_SIZE.inline} aria-hidden="true" />
        {label}
      </button>
      {status ? (
        <span
          className={`sharePintStatus sharePintStatus--${status.tone}`}
          role={status.tone === "error" ? "alert" : "status"}
        >
          {status.text}
        </span>
      ) : null}
    </span>
  );
}
