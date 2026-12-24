"use client";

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
import { normalizeHandle } from "@/lib/handleNormalize";
import type { MessageVenueCard } from "@/lib/messageAttachments";
import { ADD_FRIENDS_HREF } from "@/lib/messageVenueId";
import { invalidateMessagesInbox } from "@/lib/messagesInboxClient";
import { newPubSendAttempt, SEND_PUB_MAX_MATES, sendPubToMate, type PubSendAttempt } from "@/lib/sendPubMessage";
import { sharePubLink } from "@/lib/sharePubLink";

import MateRow from "./MateRow";
import { InboxLoading } from "./MessageLoading";
import { useMessageMates } from "./useMessageMates";

function PubHero({ pub }: { pub: MessageVenueCard }) {
  const slot = useRef<HTMLDivElement>(null);
  const imageUrl = useVisibleVenuePhoto(slot, pub.venueId);
  return (
    <div ref={slot} className="sendPubHero" data-photo={imageUrl ? "" : undefined}>
      {imageUrl ? (
        <VenueImage sources={[{ url: imageUrl, provenance: "chain" }]} alt="" credit="icon" fill frame="cover"
          fit="cover" sizes="(max-width: 640px) 100vw, 560px" unavailableFallback={<span className="sendPubHeroPlain" />} />
      ) : null}
      <p className="sendPubHeroText">
        <strong>{pub.name}</strong>
        <span>{[pub.street, pub.area].filter(Boolean).join(", ")}</span>
      </p>
    </div>
  );
}

function matesLabel(count: number): string {
  return count === 1 ? "1 mate" : `${count} mates`;
}

export default function SendPubToMates({ pub }: { pub: MessageVenueCard }) {
  const { accountRevision } = useAuth();
  const viewer = normalizeHandle(useViewerHandle() ?? "");
  // Another account starts with nobody chosen and nothing sent.
  return <SendPubForm key={`${accountRevision}:${viewer}`} pub={pub} viewer={viewer} />;
}

function SendPubForm({ pub, viewer }: { pub: MessageVenueCard; viewer: string }) {
  const router = useRouter();
  const { mates, status, retry } = useMessageMates(viewer);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [sent, setSent] = useState<readonly string[]>([]);
  const [missed, setMissed] = useState<readonly string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [shareNotice, setShareNotice] = useState("");
  const attempts = useRef(new Map<string, PubSendAttempt>());
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);

  const toggle = (handle: string) => {
    setError("");
    setMissed((current) => current.filter((other) => other !== handle));
    setChosen((current) => current.includes(handle)
      ? current.filter((other) => other !== handle)
      : current.length < SEND_PUB_MAX_MATES ? [...current, handle] : current);
  };

  async function send() {
    if (run.current || chosen.length === 0) return;
    const controller = new AbortController();
    run.current = controller;
    setSending(true);
    setError("");
    const arrived: string[] = [];
    let conversationId = "";
    let failure = "";
    for (const mate of chosen) {
      const attempt = attempts.current.get(mate) ?? newPubSendAttempt();
      attempts.current.set(mate, attempt);
      const result = await sendPubToMate(viewer, mate, pub.venueId, attempt, controller.signal);
      if (controller.signal.aborted) return;
      if (result.ok) {
        arrived.push(mate);
        conversationId = result.conversationId;
      } else {
        failure = result.error;
        if (result.stop) break;
      }
    }
    run.current = null;
    if (arrived.length > 0) invalidateMessagesInbox(viewer);
    if (!failure && sent.length === 0 && arrived.length === 1) {
      router.push(`/messages/${encodeURIComponent(conversationId)}`);
      return;
    }
    setSending(false);
    setSent((current) => [...current, ...arrived]);
    const left = chosen.filter((mate) => !arrived.includes(mate));
    setChosen(left);
    setMissed(left);
    setError(failure);
  }

  const done = sent.length > 0 && chosen.length === 0 && !error;
  const retrying = chosen.length > 0 && chosen.every((mate) => missed.includes(mate));
  const full = chosen.length >= SEND_PUB_MAX_MATES;

  return (
    <section className="sendPub" aria-label={`Send ${pub.name}`}>
      <PubHero pub={pub} />
      {!viewer || status === "loading" ? <InboxLoading /> : status === "failed" ? (
        <div role="alert">
          <EmptyState title="Couldn’t load your mates." action={<button type="button" onClick={retry}>Try again</button>} />
        </div>
      ) : mates.length === 0 ? (
        <EmptyState title="No mates to send to yet." action={<Link<string> href={ADD_FRIENDS_HREF} prefetch={false}>Add friends</Link>}>
          You’re mates when you follow each other.
        </EmptyState>
      ) : (
        <ul className="mateList" aria-label="Your mates">
          {mates.map((person) => {
            const wasSent = sent.includes(person.handle);
            const checked = chosen.includes(person.handle);
            return (
              <li key={person.handle}>
                <label className="mateRow">
                  <MateRow person={person} line={wasSent ? "Sent" : missed.includes(person.handle) ? "Not sent" : "Your mate"} end={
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
      {full ? <p className="sendPubNote" role="status">That’s the most you can pick at once.</p> : null}
      <div className="messagesFoot">
        {error ? <p className="sendPubError" role="alert">
          {sent.length > 0 ? `Sent to ${matesLabel(sent.length)}, not to ${matesLabel(chosen.length)}. ` : ""}{error}
        </p> : null}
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
            <SendHorizontal size={20} aria-hidden="true" />
            {sending ? "Sending…" : chosen.length === 0 ? "Choose mates" : retrying ? `Try ${matesLabel(chosen.length)} again` : `Send to ${matesLabel(chosen.length)}`}
          </Button>
        ) : null}
      </div>
      <div className="sendPubShare">
        <Button type="button" variant="ghost" onClick={() => {
          setShareNotice("");
          void sharePubLink({ id: pub.venueId, name: pub.name, priceGbp: null }).then((line) => setShareNotice(line ?? ""));
        }}>
          Share a link instead
        </Button>
        {shareNotice ? <p className="sendPubNote" role="status">{shareNotice}</p> : null}
      </div>
    </section>
  );
}
