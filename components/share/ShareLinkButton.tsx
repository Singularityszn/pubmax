"use client";

import { Share2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { Button, type ButtonProps } from "@/components/ui/button";
import type { ContentShareSurface } from "@/lib/analyticsEvents";
import { offlineOrMessage } from "@/lib/apiErrorMessage";
import { ICON_SIZE } from "@/lib/iconScale";
import { recordShare, shareLinkViaSheet } from "@/lib/shareSheet";
import { siteOrigin } from "@/lib/siteUrl";

/** A share sheet that never reports back must not hold the button for longer than this. */
const OPEN_SHEET_MS = 2000;
/** Once a share has settled, only the second half of a double tap is ignored. */
const DOUBLE_TAP_MS = 500;

/** One button that sends a link through the share sheet. A browser with no share sheet copies it. */
export default function ShareLinkButton({ path, title, text, surface, failed, children, ...look }: {
  /** The site path to send. */
  path: string;
  title: string;
  text: string;
  surface: ContentShareSurface;
  /** What to do when the link cannot be copied either. */
  failed: string;
  children: ReactNode;
} & Pick<ButtonProps, "variant" | "size" | "shape">): React.JSX.Element {
  const [notice, setNotice] = useState("");
  const pending = useRef<{ since: number; settled: boolean } | null>(null);

  async function share(since: number) {
    // A second tap while the sheet is opening would fail the first share and copy behind it.
    if (pending.current && since - pending.current.since < (pending.current.settled ? DOUBLE_TAP_MS : OPEN_SHEET_MS)) return;
    const attempt = { since, settled: false };
    pending.current = attempt;
    const isCurrent = () => pending.current === attempt;
    setNotice("");
    const url = `${siteOrigin(window.location.href) ?? window.location.origin}${path}`;
    try {
      if (await shareLinkViaSheet({ title, text, url, surface }, { isCurrent }) !== "failed") return;
      await navigator.clipboard.writeText(url);
      if (!isCurrent()) return;
      recordShare(surface, "copy");
      setNotice("Link copied.");
    } catch {
      if (isCurrent()) setNotice(offlineOrMessage(failed));
    } finally {
      attempt.settled = true;
    }
  }

  return (
    <>
      <Button type="button" {...look} onClick={(event) => void share(event.timeStamp)}>
        <Share2 size={ICON_SIZE.inline} aria-hidden="true" /> {children}
      </Button>
      {notice ? <p className="shareLinkNotice" role="status">{notice}</p> : null}
    </>
  );
}
