"use client";

import { Users } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import type MeetHereSheet from "@/components/pubs/MeetHereSheet";
import type { MeetHereClosed } from "@/components/pubs/MeetHereSheet";
import { Button } from "@/components/ui/button";
import { ICON_SIZE } from "@/lib/iconScale";
import { trackEvent } from "@/lib/analytics";
import type { WeeklyOpeningHours } from "@/lib/busyness";
import { planHandleClaimHref, planPubReturn } from "@/lib/planAccountGate";

/** `asked`: tapped before the account answered. `working`: the sheet is loading. `leaving`: on the way to sign-in. */
type Phase = "idle" | "asked" | "working" | "shown" | "minimised" | "leaving";

/** Only load the invitation editor when asked. A guest can host from this browser. */
export default function MeetHereTonight({ pub, openingHours, planHref }: {
  pub: { venueId: string; name: string; address: string; imageUrl: string };
  openingHours: WeeklyOpeningHours | undefined;
  planHref: Route;
}) {
  const router = useRouter();
  const { user, handle, identityResolved, identityUnavailable, retryIdentity } = useAuth();
  const viewer = useViewerSession();
  const [phase, setPhase] = useState<Phase>("idle");
  const [closed, setClosed] = useState<MeetHereClosed>(null);
  // The loaded sheet is held here and drawn at once. A lazy component would hold it back behind a loading pause.
  const [Sheet, setSheet] = useState<typeof MeetHereSheet | null>(null);
  function report(said: string) {
    setClosed(previous => ({ said, plan: previous?.plan }));
  }
  // A tap can land before the account has answered. It waits for the answer, so nobody taps twice.
  const answered = viewer.signedOut || identityUnavailable || (viewer.signedIn && identityResolved);

  // Losing the answer temporarily hides the editor. Only a confirmed account change discards it.
  const confirmed = viewer.signedOut ? null : user?.id;
  const [owner, setOwner] = useState(confirmed);
  const editing = phase === "shown" || phase === "minimised";
  const paused = !viewer.signedOut && (!user || !handle || !identityResolved || identityUnavailable);
  if (confirmed !== undefined && owner !== confirmed) {
    setOwner(confirmed);
    setClosed(null);
    if (editing) setPhase("idle");
  }

  function go() {
    if (!answered) return setPhase("asked");
    // The account could not be read. The read runs again, and the button comes back with a way to retry.
    if (identityUnavailable || (viewer.signedIn && !user)) {
      retryIdentity();
      setPhase("idle");
      return report("Couldn’t check your account. Tap Invite friends here to retry.");
    }
    if (!viewer.signedOut && !handle) {
      setPhase("leaving");
      // Back to this pub in the planner. A pub with no planner city comes back to its own page.
      return router.push<string>(planHandleClaimHref(planPubReturn(planHref) ? planHref : `/pubs/${pub.venueId}#invite`));
    }
    setPhase("working");
    void import("@/components/pubs/MeetHereSheet").then((loaded) => {
      setSheet(() => loaded.default);
      setPhase("shown");
    }, () => {
      setPhase("idle");
      report("Couldn’t open that. Try again.");
    });
  }
  const goOnAnswer = useEffectEvent(go);
  // The answer moves the tap on. That sets state, so it runs from a microtask, not the effect body.
  useEffect(() => {
    if (phase === "asked" && answered) void Promise.resolve().then(() => goOnAnswer());
  }, [answered, phase]);

  // A page that the Back button restores from sign-in is still this page: the button must work again.
  useEffect(() => {
    if (phase !== "leaving") return;
    const restore = (event: PageTransitionEvent) => { if (event.persisted) setPhase("idle"); };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [phase]);

  function press() {
    if (editing && paused) {
      if (user && identityResolved && !identityUnavailable && !handle) return go();
      return retryIdentity();
    }
    if (phase === "minimised") return setPhase("shown");
    if (phase !== "idle") return;
    trackEvent("pub_meet_clicked");
    if (!closed?.plan) setClosed(null);
    go();
  }

  const busy = phase === "asked" || phase === "working" || phase === "leaving";
  return (
    <>
      <Button type="button" size="large" data-primary-action="" data-pub-action="meet" aria-disabled={busy} onClick={press}>
        <Users size={ICON_SIZE.control} aria-hidden="true" />
        {editing && paused ? "Check account to continue" : phase === "asked" || phase === "leaving" ? "One moment…"
          : phase === "working" ? "Opening invite…" : phase === "minimised" ? "Back to your invite" : "Invite friends here"}
      </Button>
      {closed && !editing && (!closed.plan || !paused) ? (
        <p className="pubPage__said" role="status">
          {closed.said}
          {closed.plan ? <> <Link<string> className="pubPage__more" href={`/plan/${closed.plan.id}` as Route} prefetch={false}>See your plan</Link></> : null}
        </p>
      ) : null}
      {editing && Sheet && owner !== undefined ? (
        <Sheet
          key={owner ?? "guest"} userId={owner} paused={paused} hostName={handle} pub={pub} openingHours={openingHours} planHref={planHref}
          previousPlan={closed?.plan}
          minimised={phase === "minimised"} onMinimise={() => setPhase("minimised")}
          onClose={(next) => { setPhase("idle"); setClosed(next); }}
        />
      ) : null}
    </>
  );
}
