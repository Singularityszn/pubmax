"use client";

// What a pub gives for visits, and the code a guest shows at its bar. Renders
// nothing at a pub that offers no reward, which is nearly every pub.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { lazyPanel } from "@/components/map/lazyPanel";
import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { BUSINESS_PATH } from "@/lib/businessRoute";
import { PUB_CODE_MINUTES, PUB_REWARD_LABELS, visitCount, type PubGuestRewards } from "@/lib/pubRewards";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { useStaggeredRead } from "@/lib/useStaggeredRead";

import "./pubRewards.css";

const QrCode = lazyPanel(() => import("@/components/ui/qr-code"), "The picture did not load. Read them the code.", null);

const FAILED = "We could not make your code. Try again.";
const CHECK_MS = 5_000;

type Props = { venueId: string; heading: "h2" | "h3" };

export default function PubRewards(props: Props) {
  const { session, accountRevision } = useAuth();
  return <Rewards key={`${props.venueId}:${session?.user.id}:${accountRevision}`} {...props} />;
}

function Rewards({ venueId, heading: Heading }: Props) {
  const { signedIn, unresolved } = useViewerSession();
  const ready = useStaggeredRead(3, venueId);
  const [offer, setOffer] = useState<PubGuestRewards | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const read = useCallback(async (signal: AbortSignal): Promise<PubGuestRewards | null> => {
    try {
      const response = await authedActionFetch(`/api/pub-rewards?venueId=${encodeURIComponent(venueId)}`, { signal }, { requiresIdentity: signedIn });
      return response.ok ? await response.json() as PubGuestRewards : null;
    } catch {
      return null;
    }
  }, [venueId, signedIn]);

  useEffect(() => {
    if (!ready || unresolved) return;
    const controller = new AbortController();
    void read(controller.signal).then((next) => { if (next && !controller.signal.aborted) setOffer(next); });
    return () => controller.abort();
  }, [ready, unresolved, read]);

  // While the code is on screen, notice the bar confirming it.
  useEffect(() => {
    if (!code) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void read(controller.signal).then((next) => {
        if (!next || controller.signal.aborted) return;
        setOffer(next);
        if (next.waiting) return;
        setCode(null);
        setNote(`You have ${visitCount(next.visits ?? 0)} here.`);
      });
    }, CHECK_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [code, read]);

  if (!offer || offer.rewards.length === 0) return null;
  const visits = offer.visits ?? 0;
  const earned = offer.rewards.filter((reward) => visits >= reward.visits);

  async function show(rewardId?: string) {
    setSaving(true);
    setNote(null);
    try {
      const response = await authedActionFetch("/api/pub-rewards", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, rewardId }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { code?: string };
      if (response.ok && body.code) setCode(body.code);
      else setNote(errorMessageFrom(body, FAILED));
    } catch {
      setNote(FAILED);
    }
    setSaving(false);
  }

  return (
    <section className="pubRewards" aria-labelledby={`rewards-${venueId}`}>
      <Heading id={`rewards-${venueId}`}>Rewards</Heading>
      <ul>
        {offer.rewards.map((reward) => <li key={reward.id}>{reward.visits} visits: {PUB_REWARD_LABELS[reward.kind]}</li>)}
      </ul>
      {code ? (
        <div className="pubRewardsCode">
          <QrCode url={`${PRODUCTION_SITE_ORIGIN}${BUSINESS_PATH}?code=${code}`} label="QR code for the bar to scan" />
          <p><strong>{code.slice(0, 3)} {code.slice(3)}</strong></p>
          <p>Show this at the bar. It works for {PUB_CODE_MINUTES} minutes.</p>
          <Button shape="pill" type="button" variant="secondary" onClick={() => setCode(null)}>Close</Button>
        </div>
      ) : signedIn ? (
        <>
          <p role="status">{note ?? (visits > 0 ? `You have ${visitCount(visits)} here.` : "Show your code at the bar each time you visit.")}</p>
          <div className="pubRewardsActions">
            {earned.map((reward) => (
              <Button shape="pill" key={reward.id} type="button" disabled={saving} onClick={() => void show(reward.id)}>
                Get your {PUB_REWARD_LABELS[reward.kind]}
              </Button>
            ))}
            <Button shape="pill" type="button" variant="secondary" disabled={saving} onClick={() => void show()}>Show my code</Button>
          </div>
        </>
      ) : (
        <Button shape="pill" asChild variant="secondary">
          <Link<string> href={`/login?mode=signin&from=${encodeURIComponent(window.location.pathname + window.location.search)}`}>Sign in to collect visits</Link>
        </Button>
      )}
    </section>
  );
}
