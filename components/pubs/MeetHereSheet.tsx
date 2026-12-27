"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import NightShareSheet from "@/components/plan/NightShareSheet";
import { NightSheet } from "@/components/plan/nightScreen";
import { useRepeatNightPlan } from "@/components/plan/useRepeatNightPlan";
import type { WeeklyOpeningHours } from "@/lib/busyness";
import { listedShutAt, meetHereStartIso } from "@/lib/meetHereTonight";
import { nightWhen, repeatNightInviteText, repeatNightPlanBody } from "@/lib/repeatNight";

const TITLE = "Meet here tonight";
const FAILED = "Couldn’t make your invite. Try again.";

export type MeetHereClosed = { said: string; planId?: string } | null;

/** The sheet opened last. A sheet closed early may cancel its night only while no later sheet shows it. */
let latest: object | null = null;

/**
 * Tonight at this pub as one private Plan, saved on arrival, with its invite link. The Plan is made once for
 * a pub and a night: a second tap, a retry or a reload gets the same one.
 */
export default function MeetHereSheet({ userId, hostName, pub, openingHours, planHref, onClose }: {
  userId: string; hostName: string;
  pub: { venueId: string; name: string };
  openingHours: WeeklyOpeningHours | undefined;
  planHref: Route;
  onClose: (closed: MeetHereClosed) => void;
}) {
  const [tonight] = useState(() => meetHereStartIso(new Date()));
  const { draft, invite, cancel, markShared } = useRepeatNightPlan(
    `pubmax-meet-here:${userId}:${pub.venueId}`, { pub: { ...pub, area: "" }, startTime: tonight ?? "" },
  );
  // The listed hours can refuse a night that is not saved yet. They never undo one that is.
  const refused = !draft.planId && (!tonight || listedShutAt(draft.startTime, openingHours));
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(!refused);
  const [problem, setProblem] = useState("");
  const [kept, setKept] = useState(false);
  const leftEarly = useRef(false);
  const [mine] = useState(() => ({}));

  async function make() {
    const body = repeatNightPlanBody({ pub: draft.pub, startIso: draft.startTime, hostName });
    const result = await (body ? invite(body) : { ok: false as const, message: FAILED });
    // Closed before the link was ready: the night was never shown, so it is not kept.
    if (leftEarly.current) {
      if (result.ok && result.made && latest === mine) void cancel();
      return;
    }
    setBusy(false);
    if (result.ok) setLink(result.url);
    else setProblem(result.message);
  }
  const arrive = useEffectEvent(() => {
    latest = mine;
    if (!refused) void make();
  });
  // The save starts once the sheet is up. It sets state, so it runs from a microtask, not the effect body.
  useEffect(() => { void Promise.resolve().then(() => arrive()); }, []);

  const when = nightWhen(draft.startTime);
  if (refused) {
    return (
      <NightSheet title={TITLE} onClose={() => onClose(null)}
        actions={<Link<string> className="nightAction" href={planHref} prefetch={false}>Plan a night</Link>}>
        <div className="nightSheet__card">
          <strong>{pub.name}</strong>
          {tonight ? <p>{when}</p> : null}
        </div>
        <p role="alert">{tonight ? "The listed hours say it’s shut then." : "Couldn’t set a time for tonight."} Plan a night to pick another time.</p>
      </NightSheet>
    );
  }

  function retry() {
    setBusy(true);
    setProblem("");
    void make();
  }
  async function callOff() {
    setBusy(true);
    setProblem("");
    const result = await cancel();
    // A later sheet has the page now. This answer must not close it or speak over it.
    if (latest !== mine) return;
    if (result.ok) return onClose({ said: "Plan cancelled." });
    setBusy(false);
    setProblem(result.message);
    setKept(result.kept === true);
  }
  return (
    <NightShareSheet
      title={TITLE} heading={pub.name} when={when} line="Who’s in?" text={repeatNightInviteText(pub.name, draft.startTime)}
      link={link} problem={problem} busy={busy} surface="meet_here"
      more={link && !draft.shared && !kept ? <button type="button" className="nightAction" disabled={busy} onClick={() => void callOff()}>Cancel this plan</button> : null}
      onRetry={retry}
      onShared={(said) => { markShared(); onClose({ said, planId: draft.planId ?? undefined }); }}
      onClose={() => {
        leftEarly.current = busy && !link;
        // The night is live once its link shows. The page keeps the way back to it.
        onClose(link && draft.planId ? { said: "Plan saved.", planId: draft.planId } : null);
      }}
    />
  );
}
