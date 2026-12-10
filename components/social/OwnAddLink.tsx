"use client";
import { Check } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { ADD_LINK_COPY, addLinkPath } from "@/lib/addLink";
import { authedActionFetch } from "@/lib/authedFetch";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
const AddLinkQr = dynamic(() => import("./AddLinkQr"), { ssr: false });

export default function OwnAddLink({ target, accountId, initialToken }: { target: string; accountId: string; initialToken: string | null }) {
  const [ownToken, setToken] = useState<string | null>(initialToken);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [shareError, setShareError] = useState("");
  const sharePath = addLinkPath(target, ownToken) ?? `/add/${target}`;
  const shareUrl = typeof window !== "undefined" ? `${window.location.origin}${sharePath}` : sharePath;
  async function manageInvite() {
    if (!accountId) return;
    setInviteBusy(true);
    setShareError("");
    try {
      const response = await authedActionFetch(`/api/profiles/${target}/follow`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: ownToken ? "revoke_invite" : "create_invite", token: ownToken }),
      }, { requiresIdentity: true });
      const data = await response.json();
      if (!response.ok) throw new Error(errorMessageFrom(data, "Could not change your link."));
      setToken(ownToken ? null : data.token);
    } catch (error) {
      setShareError(error instanceof Error ? error.message : "Could not change your link.");
    } finally { setInviteBusy(false); }
  }

  async function share() {
    setShareError("");
    try {
      if (navigator.share) {
        await navigator.share({ title: "Add me on PUBMAXX", url: shareUrl });
        return;
      }
    } catch {
      // A dismissed share sheet falls back to the clipboard.
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
      setShareError(
        offlineOrMessage("Could not share your link. Try again.")
      );
    }
  }

    return (
      <section className="confirmFollow" aria-label="Share your add link">
        <p className="confirmFollowEyebrow">{ADD_LINK_COPY.eyebrow}</p>
        <h1 className="confirmFollowTitle">Share your link</h1>
        <p className="confirmFollowBody">
          {ownToken ? "Mutual links last up to 7 days and accept up to 25 people. Revoke this link to stop new accepts." : "Create a mutual link to agree to add back anyone who accepts it. Your ordinary link needs you to add them back."}
        </p>
        <button type="button" className="confirmFollowSecondary" disabled={inviteBusy} onClick={() => void manageInvite()}>
          {ownToken ? "Revoke mutual link" : "Agree and create mutual link"}
        </button>
        <code className="confirmFollowUrl">{shareUrl}</code>
        <div className="confirmFollowHandleTiles" aria-label={`Your handle: ${target}`}>
          {[...target].map((character, index) => <span key={index} aria-hidden="true">{character}</span>)}
        </div>
        <figure className="confirmFollowQrFrame">
          <AddLinkQr url={shareUrl} />
          <figcaption className="confirmFollowQrNote">Or let them scan it. It opens the same link.</figcaption>
        </figure>
        <button type="button" className="confirmFollowPrimary" onClick={share}>
          {copied ? <><Check size={18} aria-hidden="true" /> Link copied</> : "Share your link"}
        </button>
        <span className="confirmFollowCopyStatus" role="status">{copied ? "Link copied" : shareError}</span>
        <Link className="confirmFollowGhost" href="/social" prefetch={false}>
          Back to Social
        </Link>
      </section>
    );
}
