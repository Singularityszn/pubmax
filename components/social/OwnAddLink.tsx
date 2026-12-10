"use client";
import { Check } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ADD_LINK_COPY, addLinkPath } from "@/lib/addLink";
import { authedActionFetch } from "@/lib/authedFetch";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
const AddLinkQr = dynamic(() => import("./AddLinkQr"), { ssr: false });

export default function OwnAddLink({ target, accountId, initialToken }: { target: string; accountId: string; initialToken: string | null }) {
  const [ownToken, setToken] = useState<string | null>(initialToken);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const sharePath = addLinkPath(target, ownToken) ?? `/add/${target}`;
  const shareUrl = typeof window !== "undefined" ? `${window.location.origin}${sharePath}` : sharePath;
  async function manageInvite(action: "create_invite" | "revoke_invite" | "revoke_all_invites") {
    if (!accountId) return;
    setInviteBusy(true);
    setCopied(false);
    setNotice("");
    try {
      const response = await authedActionFetch(`/api/profiles/${target}/follow`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ...(action === "revoke_invite" ? { token: ownToken } : {}) }),
      }, { requiresIdentity: true });
      const data = await response.json();
      if (!response.ok) throw new Error(errorMessageFrom(data, "Could not change your link."));
      setToken(action === "create_invite" ? data.token : null);
      if (action === "revoke_all_invites") setNotice("All your mutual links are revoked. Existing mates stay in your lot.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not change your link.");
    } finally { setInviteBusy(false); }
  }

  async function share() {
    setNotice("");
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
      setNotice(
        offlineOrMessage("Could not share your link. Try again.")
      );
    }
  }

    return (
      <section className="confirmFollow" aria-label="Share your add link">
        <p className="confirmFollowEyebrow">{ADD_LINK_COPY.eyebrow}</p>
        <h1 className="confirmFollowTitle">Share your link</h1>
        <p className="confirmFollowMeta">{"This is your own link. You can't add yourself, but you can share it and manage it here."}</p>
        <p className="confirmFollowBody">
          {ownToken ? "Mutual links last up to 7 days and accept up to 25 people. Revoke this link to stop new accepts." : "Create a mutual link to agree to add back anyone who accepts it. Your ordinary link needs you to add them back."}
        </p>
        <Button type="button" variant={ownToken ? "danger" : "secondary"} disabled={inviteBusy} onClick={() => void manageInvite(ownToken ? "revoke_invite" : "create_invite")}>
          {ownToken ? "Revoke mutual link" : "Agree and create mutual link"}
        </Button>
        {ownToken ? (
          <Button type="button" variant="danger" disabled={inviteBusy} onClick={() => void manageInvite("revoke_all_invites")}>
            Revoke all mutual links
          </Button>
        ) : null}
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
        <span className="confirmFollowCopyStatus" role="status">{copied ? "Link copied" : notice}</span>
        <Button asChild variant="ghost">
          <Link href="/social" prefetch={false}>Back to Social</Link>
        </Button>
      </section>
    );
}
