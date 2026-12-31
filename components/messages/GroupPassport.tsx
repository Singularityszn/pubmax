"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Stamp } from "lucide-react";
import { groupHistoryAllowed, verifiedNight } from "@/components/plan/verifiedNight";
import PassportTrails from "@/components/profile/PassportTrails";
import { Button } from "@/components/ui/button";
import { subscribeAnalyticsConsent } from "@/lib/analytics";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { groupPassport } from "@/lib/groupOuting";
import type { MessageEventCard } from "@/lib/messageAttachments";

type Props = { nights: readonly MessageEventCard[]; groupId: string; viewer: string };
const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/London" });

export default function GroupPassport(props: Props) {
  const allowed = useSyncExternalStore(subscribeAnalyticsConsent, groupHistoryAllowed, () => false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const close = () => { if (document.hidden) setOpen(false); };
    document.addEventListener("visibilitychange", close);
    return () => document.removeEventListener("visibilitychange", close);
  }, []);
  if (!allowed) return null;
  return (
    <details className="chatPassport" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Group passport</summary>
      {open && <Stamps {...props} />}
    </details>
  );
}

function Stamps({ nights, groupId, viewer }: Props) {
  const [request, retry] = useState(0);
  const [result, setResult] = useState<{ request: number; stamps: ReturnType<typeof groupPassport>; missed: boolean } | null>(null);
  const ids = JSON.stringify(nights.slice(0, 8).map(night => night.planId));
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, readProviderAccountSignal()]);
    void (async () => {
      const verified = [];
      let missed = false;
      for (const id of JSON.parse(ids) as string[]) {
        if (signal.aborted || !groupHistoryAllowed()) return;
        const night = await verifiedNight(id, groupId, viewer, signal, "chat").catch(() => { missed = true; return null; });
        if (night) verified.push(night);
      }
      if (!signal.aborted && groupHistoryAllowed()) {
        setResult({ request, stamps: groupPassport(verified, groupId), missed });
      }
    })();
    return () => controller.abort();
  }, [request, ids, groupId, viewer]);
  if (result?.request !== request) return <p role="status">Checking nights…</p>;
  return <>
    {result.stamps.length > 0 ? result.stamps.map(stamp => (
      <Link key={stamp.id} href={`/plan/${stamp.id}/recap`} prefetch={false} className="chatPassportStamp">
        <Stamp aria-hidden="true" />
        <span><strong>{stamp.arrival.venueName}</strong><br />{date.format(stamp.startedAt)}</span>
      </Link>
    )) : !result.missed && <p>No completed nights with an arrival yet.</p>}
    <PassportTrails visited={result.stamps.map(stamp => stamp.arrival.venueId)} />
    {result.missed && <><p role="status">Couldn’t check every night.</p>
      <Button variant="secondary" onClick={() => retry(n => n + 1)}>Try again</Button></>}
    <p className="messageConfirmLine">One stamp per night from the last eight shared plans.</p>
  </>;
}
