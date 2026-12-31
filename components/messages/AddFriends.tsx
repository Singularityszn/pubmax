"use client";

import Link from "next/link";
import { useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { usePublicProfileCard } from "@/components/auth/usePublicProfileCard";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { FindYourLotBody } from "@/components/social/FindYourLot";
import FriendHubInvite from "@/components/social/FriendHubInvite";
import { Button } from "@/components/ui/button";
import QrCode from "@/components/ui/qr-code";
import { displayHandle } from "@/lib/handleDisplay";
import { normalizeHandle } from "@/lib/handleNormalize";
import { recordShare, shareLinkViaSheet } from "@/lib/shareSheet";
import { useClientReady } from "@/lib/useClientReady";
import { useSocialFriendsLaunch } from "@/lib/useSocialFriendsLaunch";

import MateRow from "./MateRow";
import MessageAvatar from "./MessageAvatar";
import { InboxLoading } from "./MessageLoading";
import { useMessageMates } from "./useMessageMates";

function FriendCode({ handle, url, mutual, onShared }: { handle: string; url: string; mutual: boolean; onShared: () => void }) {
  const card = usePublicProfileCard(handle);
  const [notice, setNotice] = useState("");
  async function share() {
    const outcome = await shareLinkViaSheet({
      title: "Add me on PUBMAXX", text: "Add me on PUBMAXX.", url, surface: "add_link",
    });
    setNotice(outcome === "failed" ? "Sharing isn’t available here. Copy the link." : "");
    if (outcome === "shared") onShared();
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      recordShare("add_link", "copy");
      setNotice("Link copied.");
      onShared();
    } catch {
      setNotice("Couldn’t copy the link. Try Share.");
    }
  }
  return (
    <>
      <div className="friendCodePlate">
        <QrCode url={url} label="QR code for your add link" className="confirmFollowQr" />
        <div className="friendCodeOwner">
          <MessageAvatar handle={handle} avatarUrl={card?.avatarUrl} label={card?.displayName} size={44} />
          <span>
            <strong>{card?.displayName || displayHandle(handle)}</strong>
            {card?.displayName ? <span>{displayHandle(handle)}</span> : null}
          </span>
        </div>
      </div>
      <p className="friendCodeNote">
        {mutual ? "You add each other when they accept." : "They follow you. Follow back to be mates."}
      </p>
      <div className="friendCodeActions">
        <Button type="button" size="large" shape="pill" data-primary-action="" onClick={() => void share()}>Share your link</Button>
        <Button type="button" variant="ghost" onClick={() => void copy()}>Copy link</Button>
      </div>
      {notice ? <p className="friendCodeNote" role="status">{notice}</p> : null}
    </>
  );
}

function MatesList({ viewer }: { viewer: string }) {
  const { mates, status, retry } = useMessageMates(viewer);
  if (status === "loading") return <InboxLoading />;
  if (status === "failed") {
    return (
      <p className="sendPubNote" role="alert">
        Couldn’t load your mates. <button type="button" className="threadRetryBtn" onClick={retry}>Try again</button>
      </p>
    );
  }
  if (mates.length === 0) return null;
  return (
    <section aria-labelledby="your-mates-title">
      <h2 id="your-mates-title" className="addFriendsTitle">Your mates</h2>
      <ul className="mateList">
        {mates.map((person) => (
          <li key={person.handle}>
            <Link href={`/u/${encodeURIComponent(person.handle)}`} prefetch={false} className="mateRow">
              <MateRow person={person} line="You’re mates" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function AddFriends() {
  const { accountRevision } = useAuth();
  const ready = useClientReady();
  const enabled = useSocialFriendsLaunch();
  const viewer = normalizeHandle(useViewerHandle() ?? "");
  if (!ready || !viewer) return <InboxLoading />;
  return (
    <div className="addFriends" key={`${accountRevision}:${viewer}`}>
      {enabled ? (
        <section className="friendCode" aria-labelledby="friend-code-title">
          <h2 id="friend-code-title">Your friend code</h2>
          <p className="friendCodeNote">Scan to add a mate. Plans stay separate.</p>
          <FriendHubInvite handle={viewer} renderLink={(link) => <FriendCode handle={viewer} {...link} />} />
        </section>
      ) : null}
      <MatesList viewer={viewer} />
      <FindYourLotBody searchOnly />
    </div>
  );
}
