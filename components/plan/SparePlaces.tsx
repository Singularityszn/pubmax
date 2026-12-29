"use client";

import type { Route } from "next";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { Eye, Minus, Plus, UserRoundCheck, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import NightShareSheet from "@/components/plan/NightShareSheet";
import SparePlacesArt from "@/components/plan/SparePlacesArt";
import VibesPostSheet from "@/components/plan/VibesPostSheet";
import { NightNote, NightScreen, NightSeats, NightSummary } from "@/components/plan/nightScreen";
import { useMemberPlan, useMemberPlanReach, useMemberPlanReadStatus } from "@/components/plan/useMemberPlanForShare";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { offlineOrMessage } from "@/lib/apiErrorMessage";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import type { PlanState } from "@/lib/plan";
import { planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import { refreshPlanInviteToken } from "@/lib/planInviteTokenClient";
import { restorePlanCapability } from "@/lib/planSessionCapability";
import { nightWhen } from "@/lib/repeatNight";
import { canOfferPlaces, friendsLine, isQuizNight, meetableStops, spareRange, shortTitle } from "@/lib/sparePlaces";

/** Only the host of a night still to come can offer its places. Everyone else gets a way back. */
export default function SparePlaces({ planId }: { planId: string }) {
  const { user } = useAuth();
  const member = useMemberPlan();
  const read = useMemberPlanReadStatus();
  const { retry } = useMemberPlanReach();
  const [restored, setRestored] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    void restorePlanCapability(planId).catch(() => null).finally(() => { if (active) setRestored(planId); });
    return () => { active = false; };
  }, [planId]);

  const host = member?.role === "host" && user;
  if (host && canOfferPlaces(member.state, now)) return <Offer key={`${user.id}:${planId}`} state={member.state} />;
  if (!member && (read === "reading" || (read === "idle" && restored !== planId))) {
    return (
      <NightScreen back={{ href: `/plan/${planId}`, label: "Your plan" }} art={<SparePlacesArt quiz={false} />} title="Spare places">
        <p role="status">Finding your night…</p>
      </NightScreen>
    );
  }
  const failed = read === "failed";
  return (
    <EmptyState
      pageHeading
      title={failed ? "Couldn’t load your night." : host ? "No places to offer." : "This one’s for the host."}
      action={failed
        ? <Button onClick={retry}>Try again</Button>
        : <Link<string> href={`/plan/${planId}` as Route} prefetch={false}>Back to the plan</Link>}
    >
      {failed ? "Check your connection, then try again."
        : host ? "Your night is full, has started, or has no open pub to meet at." : "Whoever planned the night can offer its spare places."}
    </EmptyState>
  );
}

function Offer({ state }: { state: PlanState }) {
  const { plan, crew } = state;
  const going = crew.length;
  const range = spareRange(going);
  const [places, setPlaces] = useState(Math.min(Math.max(2, range.min), range.max));
  const [sheet, setSheet] = useState<"post" | "friends" | null>(null);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [said, setSaid] = useState("");

  const quiz = isQuizNight(plan);
  const when = nightWhen(plan.startTime);
  const pub = meetableStops(state)[0]!.venueName;
  const line = friendsLine(places, quiz);

  async function askFriends() {
    const signal = readProviderAccountSignal();
    setSaid("");
    setLink("");
    setProblem("");
    setSheet("friends");
    setBusy(true);
    let url: string | null = null;
    try {
      await restorePlanCapability(plan.id);
      url = planInviteShareUrl(await refreshPlanInviteToken(plan.id), window.location.href);
    } catch {
      // The sheet says so and offers another try.
    }
    if (signal.aborted) return;
    setBusy(false);
    if (url) setLink(url);
    else setProblem(offlineOrMessage("Couldn’t make your invite. Try again."));
  }

  return (
    <>
      <NightScreen
        back={{ href: `/plan/${plan.id}`, label: "Your plan" }}
        status={{ icon: UsersRound, label: quiz ? "Your team" : "Your group" }}
        art={<SparePlacesArt quiz={quiz} />}
        title={shortTitle(places)}
        actions={<>
          {said ? <p className="nightNote" role="status">{said}</p> : <NightNote icon={UserRoundCheck}>You choose who joins.</NightNote>}
          <Button size="large" shape="pill" data-primary-action="" onClick={() => { setSaid(""); setSheet("post"); }}>
            <Eye size={ICON_SIZE.inline} aria-hidden="true" />Preview in Vibes
          </Button>
          <button type="button" className="nightAction" onClick={() => void askFriends()}>Ask friends instead</button>
        </>}
      >
        <NightSummary pub={pub} when={when} />
        <NightSeats going={going} left={places} />
        <div className="nightScreen__stepper nightScreen__rule">
          <span className="nightFact__words">
            <strong>Spare places</strong>
            <span>For a {quiz ? "team" : "group"} of {going + places}{range.min > 1 && places === range.min ? ". Vibes starts at 4." : ""}</span>
          </span>
          <IconButton aria-label="One fewer place" disabled={places <= range.min} onClick={() => setPlaces(places - 1)}><Minus size={ICON_SIZE.control} aria-hidden="true" /></IconButton>
          <strong aria-live="polite">{places}</strong>
          <IconButton aria-label="One more place" disabled={places >= range.max} onClick={() => setPlaces(places + 1)}><Plus size={ICON_SIZE.control} aria-hidden="true" /></IconButton>
        </div>
      </NightScreen>

      {sheet === "post" ? <VibesPostSheet state={state} places={places} quiz={quiz} onClose={() => setSheet(null)} /> : null}
      {sheet === "friends" ? (
        <NightShareSheet
          title="Ask your friends" heading={plan.title} when={when} line={line} text={`${plan.title}, ${when}. ${line}`}
          link={link} problem={problem} busy={busy} onRetry={() => void askFriends()}
          onShared={(message) => { setSheet(null); setSaid(message); }} onClose={() => setSheet(null)}
        />
      ) : null}
    </>
  );
}
