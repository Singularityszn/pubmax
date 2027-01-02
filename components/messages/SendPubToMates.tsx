"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { Check, SendHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import VenueImage from "@/components/media/VenueImage";
import { useVisibleVenuePhoto } from "@/components/media/useVisibleVenuePhoto";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/ui/empty-state";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import { normalizeHandle } from "@/lib/handleNormalize";
import type { MessageVenueCard } from "@/lib/messageAttachments";
import { newMessageClientId } from "@/lib/messageComposer";
import { ADD_FRIENDS_HREF } from "@/lib/messageVenueId";
import { invalidateMessagesInbox } from "@/lib/messagesInboxClient";
import {
  isPubSendBatchKept, isPubSendUnfinished, keepPubSendBatch, matesWithOutcome, pubSendRow, readPubSendBatch, recordPubSend,
  startPubSend, togglePubSendPick, type PubSendBatch, type PubSendOutcome,
} from "@/lib/pubSendBatch";
import { SEND_PUB_MAX_MATES, sendPubToMate } from "@/lib/sendPubMessage";
import { sharePubLink } from "@/lib/sharePubLink";

import SavePubToGroup from "./SavePubToGroup";
import MateRow, { mateName } from "./MateRow";
import { InboxLoading } from "./MessageLoading";
import { useMessageMates } from "./useMessageMates";

function PubHero({ pub }: { pub: MessageVenueCard }) {
  const slot = useRef<HTMLDivElement>(null);
  const imageUrl = useVisibleVenuePhoto(slot, pub.venueId);
  return (
    <div ref={slot} className="sendPubHero" data-photo={imageUrl ? "" : undefined}>
      {imageUrl ? (
        <VenueImage sources={[{ url: imageUrl, provenance: "chain" }]} alt="" credit="icon" fill frame="cover"
          fit="cover" sizes="(max-width: 640px) 100vw, 560px" maxWidth={1080} unavailableFallback={<span className="sendPubHeroPlain" />} />
      ) : null}
      <p className="sendPubHeroText">
        <strong>{pub.name}</strong>
        <span>{[pub.street, pub.area].filter(Boolean).join(", ")}</span>
      </p>
    </div>
  );
}

function matesLabel(count: number): string {
  return count === 1 ? "1 friend" : `${count} friends`;
}

const ROW_LINE: Record<PubSendOutcome, string> = {
  new: "Your friend", waiting: "Not sent yet", failed: "Didn’t send", unsure: "May have it already", sent: "Sent",
};

export default function SendPubToMates({ pub }: { pub: MessageVenueCard }) {
  const { accountRevision, user } = useAuth();
  const viewer = normalizeHandle(useViewerHandle() ?? "");
  const account = viewer && (user?.id ?? viewer);
  // Another account or another pub starts from its own batch.
  return <SendPubForm key={JSON.stringify([accountRevision, account, viewer, pub.venueId])} pub={pub}
    viewer={viewer} account={account} groupAllowed={Boolean(viewer && user?.id === account)} />;
}

function SendPubForm({ pub, viewer, account, groupAllowed }: {
  pub: MessageVenueCard; viewer: string; account: string; groupAllowed: boolean;
}) {
  const router = useRouter();
  const { mates, status, retry } = useMessageMates(viewer);
  const [batch, setBatch] = useState<PubSendBatch>(() => readPubSendBatch(account, pub.venueId));
  // Two taps can land before React draws the first one, so a send reads this copy.
  const live = useRef(batch);
  const [kept, setKept] = useState(() => isPubSendBatchKept(account, pub.venueId));
  const [group, setGroup] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [shareNotice, setShareNotice] = useState("");
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);

  const change = (next: PubSendBatch) => {
    live.current = next;
    setKept(keepPubSendBatch(account, pub.venueId, next));
    setBatch(next);
  };
  const chosenIn = (from: PubSendBatch) => mates.map((person) => person.handle).filter((mate) => pubSendRow(from, mate)?.picked);

  const nameOf = (mate: string) => mateName(mates.find((person) => person.handle === mate) ?? { handle: mate });

  const toggle = (mate: string) => {
    if (run.current || (!pubSendRow(live.current, mate)?.picked && chosenIn(live.current).length >= SEND_PUB_MAX_MATES)) return;
    setError("");
    change(togglePubSendPick(live.current, mate, newMessageClientId()));
  };

  async function send() {
    const to = chosenIn(live.current);
    if (run.current || to.length === 0) return;
    const controller = new AbortController();
    const revision = readProviderAccountRevision();
    run.current = controller;
    setSending(true);
    setError("");
    change(startPubSend(live.current, to));
    let conversationId = "";
    let failure = "";
    for (const mate of to) {
      const attempt = live.current[mate]!;
      const result = await sendPubToMate({
        viewer, mate, venueId: pub.venueId, attempt, signal: controller.signal,
        // Written before the pub leaves, so a reload in the middle still knows it may have arrived.
        onLeaving: (id) => change(recordPubSend(live.current, mate, "unsure", id)),
      });
      if (controller.signal.aborted || readProviderAccountRevision() !== revision) return;
      if (result.outcome === "sent") {
        conversationId = result.conversationId;
        change(recordPubSend(live.current, mate, "sent"));
        continue;
      }
      // A refusal now says nothing about an earlier try that may have arrived.
      change(recordPubSend(live.current, mate, attempt.outcome === "unsure" ? "unsure" : result.outcome));
      if (result.error) failure = result.stop || to.length === 1 ? result.error : `${nameOf(mate)}: ${result.error}`;
      if (result.stop) break;
    }
    run.current = null;
    setSending(false);
    setError(failure);
    if (conversationId) invalidateMessagesInbox(viewer);
    if (conversationId && !isPubSendUnfinished(live.current) && matesWithOutcome(live.current, "sent").length === 1) {
      router.push(`/messages/${encodeURIComponent(conversationId)}`);
    }
  }

  const chosen = chosenIn(batch);
  const sent = matesWithOutcome(batch, "sent");
  const unsure = matesWithOutcome(batch, "unsure");
  const unfinished = !sending && isPubSendUnfinished(batch);
  const done = !sending && !unfinished && sent.length > 0 && chosen.length === 0;
  const resuming = chosen.length > 0 && chosen.every((mate) => batch[mate]!.outcome !== "new");
  const full = chosen.length >= SEND_PUB_MAX_MATES;
  const summary = unfinished ? [
    sent.length > 0 ? `Sent to ${matesLabel(sent.length)}.` : "",
    error,
    unsure.length > 0 ? `${unsure.length === 1 ? nameOf(unsure[0]!) : matesLabel(unsure.length)} may have it already. It won’t send twice.` : "",
  ].filter(Boolean).join(" ") : error;

  if (group && groupAllowed) return (
    <section className="sendPub" aria-label={`Send ${pub.name}`}>
      <PubHero pub={pub} />
      <SavePubToGroup viewer={viewer} account={account} venueId={pub.venueId} name={pub.name} onClose={() => setGroup(false)} />
    </section>
  );
  return (
    <section className="sendPub" aria-label={`Send ${pub.name}`}>
      <PubHero pub={pub} />
      {groupAllowed && !sending && !chosen.length && !unfinished && !done && (
        <Button type="button" variant="secondary" onClick={() => setGroup(true)}>Save with friends</Button>
      )}
      {!viewer || status === "loading" ? <InboxLoading /> : status === "failed" ? (
        <div role="alert">
          <EmptyState title="Couldn’t load your friends." action={<button type="button" onClick={retry}>Try again</button>} />
        </div>
      ) : mates.length === 0 ? (
        <EmptyState title="No friends to send to yet." action={<Link<string> href={ADD_FRIENDS_HREF} prefetch={false}>Add friends</Link>}>
          You’re friends when you follow each other.
        </EmptyState>
      ) : (
        <ul className="mateList" aria-label="Your friends">
          {mates.map((person) => {
            const outcome = pubSendRow(batch, person.handle)?.outcome ?? "new";
            const wasSent = outcome === "sent";
            const checked = chosen.includes(person.handle);
            return (
              <li key={person.handle}>
                <label className="mateRow">
                  <MateRow person={person} line={sending && checked ? "Sending…" : ROW_LINE[outcome]} end={
                    <span className="mateRowCheck">
                      <input type="checkbox" checked={checked || wasSent} onChange={() => toggle(person.handle)}
                        disabled={sending || wasSent || (full && !checked)} />
                      <Check size={16} aria-hidden="true" />
                    </span>
                  } />
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {full ? <p className="sendPubNote" role="status">You can’t pick any more.</p> : null}
      <div className="messagesFoot">
        {summary ? <p className="sendPubError" role="alert">{summary}</p> : null}
        {unfinished && !kept ? <p className="sendPubNote">Don’t reload until you finish. You could send it twice.</p> : null}
        {done ? (
          <>
            <p className="sendPubNote" role="status">Sent to {matesLabel(sent.length)}.</p>
            <Button asChild size="large" shape="pill" data-primary-action="">
              <Link href="/messages">Open messages</Link>
            </Button>
          </>
        ) : mates.length > 0 ? (
          <Button type="button" size="large" shape="pill" data-primary-action=""
            disabled={chosen.length === 0} aria-disabled={sending || undefined} onClick={() => void send()}>
            <SendHorizontal size={ICON_SIZE.inline} aria-hidden="true" />
            {sending ? "Sending…" : chosen.length === 0 ? "Choose friends" : resuming ? `Finish sending to ${matesLabel(chosen.length)}` : `Send to ${matesLabel(chosen.length)}`}
          </Button>
        ) : null}
      </div>
      <div className="sendPubShare">
        {unfinished ? (
          <>
            <Button type="button" variant="ghost" onClick={() => {
              setError("");
              change({});
            }}>
              Start over
            </Button>
            {unsure.length > 0 ? <p className="sendPubNote">Starting over could send it twice.</p> : null}
          </>
        ) : null}
        <Button type="button" variant="ghost" onClick={() => {
          setShareNotice("");
          void sharePubLink({ id: pub.venueId, name: pub.name, priceGbp: null }).then((line) => setShareNotice(line ?? ""));
        }}>
          Share link
        </Button>
        {shareNotice ? <p className="sendPubNote" role="status">{shareNotice}</p> : null}
      </div>
    </section>
  );
}
