"use client";
import { ICON_SIZE } from "@/lib/iconScale";
import { Check } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ADD_LINK_COPY, addLinkPath } from "@/lib/addLink";
import { authedActionFetch, authedFetch } from "@/lib/authedFetch";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { discardBody } from "@/lib/responseBody";

import { useRenewableLink } from "./useRenewableLink";
import "./addLinkUrl.css";

const QrCode = dynamic(() => import("@/components/ui/qr-code"), { ssr: false });

export default function OwnAddLink({ target, accountId }: { target: string; accountId: string }) {
  // Set only by the agree button. A token in the address may be dead, and it is no agreement.
  const [ownToken, setToken] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const renewable = useRenewableLink(ownToken, inviteBusy);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const [hasActiveLinks, setHasActiveLinks] = useState(false);
  const [loadingLinks, setLoadingLinks] = useState(true);
  const sharePath = addLinkPath(target, ownToken) ?? `/add/${target}`;
  const shareUrl = typeof window !== "undefined" ? `${window.location.origin}${sharePath}` : sharePath;
  async function readActiveLinks(signal?: AbortSignal) {
    const response = await authedFetch(`/api/profiles/${target}/follow`, { method: "GET", signal }, { requiresIdentity: true });
    if (!response.ok) {
      discardBody(response);
      throw new Error("Could not check your mutual links.");
    }
    const data = await response.json();
    return data.active === true;
  }
  useEffect(() => {
    const controller = new AbortController();
    void readActiveLinks(controller.signal).then((active) => {
      if (!controller.signal.aborted) setHasActiveLinks(active);
    }).catch(() => {
      if (!controller.signal.aborted) setNotice("Could not check your mutual links.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoadingLinks(false);
    });
    return () => controller.abort();
  // The read belongs to the current account and handle.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, target]);
  async function manageInvite(action: "create_invite" | "revoke_all_invites", renewal = false) {
    if (!accountId || inviteBusy) return;
    setInviteBusy(true);
    if (!renewal) {
      setCopied(false);
      setNotice("");
    }
    try {
      const response = await authedActionFetch(`/api/profiles/${target}/follow`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      }, { requiresIdentity: true });
      const data = await response.json();
      if (!response.ok) throw new Error(errorMessageFrom(data, "Could not change your link."));
      setToken(action === "create_invite" ? data.token : null);
      setHasActiveLinks(action === "create_invite");
      if (action === "revoke_all_invites") setNotice("All your mutual links are revoked. Existing mates stay in your lot.");
    } catch (error) {
      // If a renewal fails, the link on screen still works.
      if (!renewal) setNotice(error instanceof Error ? error.message : "Could not change your link.");
    } finally { setInviteBusy(false); }
  }

  // Each person gets their own link.
  function renewLink() {
    if (renewable(ownToken)) void manageInvite("create_invite", true);
  }

  async function share() {
    setNotice("");
    try {
      if (navigator.share) {
        await navigator.share({ title: "Add me on PUBMAXX", url: shareUrl });
        renewLink();
        return;
      }
    } catch {
      // A dismissed share sheet falls back to the clipboard.
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      renewLink();
      setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
      setNotice(
        offlineOrMessage("Could not share your link. Try again.")
      );
    }
  }

    return (
      <section className="confirmFollow" aria-label="Share your add link">
        <p className="confirmFollowEyebrow">{ADD_LINK_COPY.eyebrow}</p>
        <h1 className="confirmFollowTitle">Share your link</h1>
        <p className="confirmFollowBody">{"This is your own link. You can't add yourself, but you can share it and manage it here."}</p>
        <p className="confirmFollowBody">
          {ownToken ? "Mutual links last up to 7 days and accept up to 25 people. You get a new link each time you share." : "Create a mutual link to agree to add back anyone who accepts it. Your ordinary link needs you to add them back."}
        </p>
        {ownToken ? null : (
          <Button type="button" variant="secondary" disabled={inviteBusy || loadingLinks} onClick={() => void manageInvite("create_invite")}>
            Agree and create mutual link
          </Button>
        )}
        {hasActiveLinks ? (
          <Button type="button" variant="secondary" disabled={inviteBusy} onClick={() => void manageInvite("revoke_all_invites")}>
            Revoke all mutual links
          </Button>
        ) : null}
        <code className="confirmFollowUrl">{shareUrl}</code>
        <div className="confirmFollowHandleTiles" aria-label={`Your handle: ${target}`}>
          {[...target].map((character, index) => <span key={index} aria-hidden="true">{character}</span>)}
        </div>
        <figure className="confirmFollowQrFrame">
          <QrCode url={shareUrl} label="QR code for your add link" className="confirmFollowQr" />
          <figcaption className="confirmFollowQrNote">Or let them scan it. It opens the same link.</figcaption>
        </figure>
        <button type="button" className="confirmFollowPrimary" onClick={share}>
          {copied ? <><Check size={ICON_SIZE.inline} aria-hidden="true" /> Link copied</> : "Share your link"}
        </button>
        <span className="confirmFollowCopyStatus" role="status">{copied ? "Link copied" : notice}</span>
        <Button asChild variant="ghost">
          <Link href="/social" prefetch={false}>Back to Social</Link>
        </Button>
      </section>
    );
}
