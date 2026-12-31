"use client";

import { Share2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { Button, type ButtonProps } from "@/components/ui/button";
import type { ContentShareSurface } from "@/lib/analyticsEvents";
import { offlineOrMessage } from "@/lib/apiErrorMessage";
import { ICON_SIZE } from "@/lib/iconScale";
import { recordShare, shareLinkViaSheet } from "@/lib/shareSheet";
import { siteOrigin } from "@/lib/siteUrl";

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
  const sharing = useRef(false);

  async function share() {
    // A second tap while the sheet is open would fail the first share and copy behind it.
    if (sharing.current) return;
    sharing.current = true;
    setNotice("");
    const url = `${siteOrigin(window.location.href) ?? window.location.origin}${path}`;
    try {
      if (await shareLinkViaSheet({ title, text, url, surface }) !== "failed") return;
      await navigator.clipboard.writeText(url);
      recordShare(surface, "copy");
      setNotice("Link copied.");
    } catch {
      setNotice(offlineOrMessage(failed));
    } finally {
      sharing.current = false;
    }
  }

  return (
    <>
      <Button type="button" {...look} onClick={() => void share()}>
        <Share2 size={ICON_SIZE.inline} aria-hidden="true" /> {children}
      </Button>
      {notice ? <p className="shareLinkNotice" role="status">{notice}</p> : null}
    </>
  );
}
