"use client";

import type { Route } from "next";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { BookOpen, Images, LockKeyhole, Send, UsersRound } from "lucide-react";
import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";

import { useViewerSession } from "@/components/auth/useViewerSession";
import { NightAlbumLayer } from "@/components/memories/NightAlbumDoor";
import { NightFact, NightNote, NightSheet } from "@/components/plan/nightScreen";
import { RecapWordChoice, RecapWordsLeftOut } from "@/components/plan/RecapWords";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { type AlbumPlace, failureLine } from "@/lib/nightAlbum";
import type { KeptNight } from "@/lib/planKeptNight.server";
import { subscribePendingPlanRecap, type PendingPlanRecap } from "@/lib/planRecap";
import { deviceWords, keepNight, makeAlbum, readKept } from "@/lib/planRecapKeep.client";
import { type AlbumAction, transitionRecapAlbum } from "@/lib/recapAlbum";
import { firstWordChoices, wordsLeftOut, type NightWords } from "@/lib/recapNightWords";

const PASSPORT = "/u/you#passport";

type Props = {
  blank: PendingPlanRecap;
  /** What this account holds of this night. Null when nobody could be asked. */
  kept: KeptNight | null;
  /** The pubs the crew checked in to. A share offers these, not the whole plan. */
  places: AlbumPlace[];
  onRetry: () => void;
};

/** Keep the night in private, then its photos, a share and the Passport. */
export default function RecapKeep(props: Props) {
  const { signedOut, unresolved } = useViewerSession();
  if (unresolved) return <KeepButton disabled />;
  if (signedOut) {
    const back = encodeURIComponent(`/plan/${props.blank.planId}/recap`);
    return (
      <>
        <NightNote icon={LockKeyhole}>Sign in to keep this night. Nothing is posted.</NightNote>
        <Button asChild size="large" shape="pill" data-primary-action="">
          <Link<string> href={`/login?mode=signin&from=${back}` as Route} prefetch={false}>Sign in to keep it</Link>
        </Button>
      </>
    );
  }
  if (!props.kept) {
    return (
      <>
        <p className="nightNote" role="alert">We couldn&rsquo;t check your Memories, so nothing was saved.</p>
        <Button size="large" shape="pill" data-primary-action="" onClick={props.onRetry}>Try again</Button>
      </>
    );
  }
  return <MemberKeep blank={props.blank} kept={props.kept} places={props.places} />;
}

type Work = "keep" | AlbumAction;

function albumDetail(choices: NonNullable<KeptNight["albums"]>, index: number) {
  const choice = choices[index]!;
  const label = choice.host ? "Your album" : "Shared with you";
  const duplicate = choices.some((item) => item.id !== choice.id && item.title === choice.title && item.host === choice.host);
  return duplicate ? `${label} · Album ${index + 1}` : label;
}

function useDeviceWords(blank: PendingPlanRecap): NightWords | null {
  const stored = useSyncExternalStore(
    (listener) => subscribePendingPlanRecap(blank.planId, listener),
    () => JSON.stringify(deviceWords(blank)),
    () => "null",
  );
  return useMemo(() => JSON.parse(stored) as NightWords | null, [stored]);
}

function MemberKeep({ blank, kept: loaded, places }: { blank: PendingPlanRecap; kept: KeptNight; places: AlbumPlace[] }) {
  const [kept, setKept] = useState(loaded);
  const [album, dispatchAlbum] = useReducer(transitionRecapAlbum, { phase: "closed" });
  const opener = useRef<HTMLButtonElement | null>(null);
  const [work, setWork] = useState<Work | "repair" | null>(null);
  /** What the person wanted when the page had to ask which words to keep. */
  const [asked, setAsked] = useState<Work | null>(null);
  const [problem, setProblem] = useState("");
  const running = useRef(false);
  const left = useRef(new AbortController());
  const device = useDeviceWords(blank);

  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (album.phase === "closed") opener.current?.focus();
    if (album.phase === "open" && album.action === "share") trackEvent("recap_share_gate_opened", { planId: blank.planId });
  }, [album, blank.planId]);

  async function attempt(next: Work | "repair", job: (signal: AbortSignal) => Promise<void>) {
    if (running.current) return;
    const { signal } = left.current;
    running.current = true;
    setWork(next);
    setProblem("");
    try {
      await job(signal);
    } catch (cause) {
      if (!signal.aborted) setProblem(failureLine(cause, "That did not save. Try again."));
    } finally {
      running.current = false;
      if (!signal.aborted) setWork(null);
    }
  }

  const run = (next: Work, chosen?: NightWords) => attempt(next, async (signal) => {
    let now = await readKept(blank.planId, signal);
    if (signal.aborted) return;
    setKept(now);
    // A mate's album opens without a Memory of your own. Any other album hangs on one.
    if (!now.memoryId && (next === "keep" || !now.storyId)) {
      const choices = firstWordChoices(blank, now.draft, deviceWords(blank));
      const words = chosen ?? (choices.length === 1 ? choices[0]!.words : null);
      if (!words) return setAsked(next);
      now = await keepNight(blank, words, signal);
      if (signal.aborted) return;
      setKept(now);
    }
    setAsked(null);
    if (next === "keep") return;
    const storyId = now.storyId ?? await makeAlbum(now.memoryId!, blank.title, signal);
    if (signal.aborted) return;
    if (!now.storyId) setKept({ ...now, storyId });
    dispatchAlbum({ type: "ready", action: next, storyId, choices: now.albums });
  });

  const repair = (words: NightWords) => attempt("repair", async (signal) => {
    if (!kept.memoryId || kept.words) return;
    const now = await keepNight(blank, words, signal, kept.memoryId);
    if (signal.aborted) return;
    setKept(now);
    if (!now.words) setProblem("We couldn’t add the pubs. Try again.");
  });

  const failed = problem ? <p className="nightNote" role="alert">{problem}</p> : null;
  const choices = asked && !kept.memoryId ? firstWordChoices(blank, kept.draft, device) : [];
  if (asked && choices.length) {
    return (
      <>
        <RecapWordChoice blank={blank} choices={choices} busy={work !== null} onChoose={(words) => void run(asked, words)} onCancel={() => setAsked(null)} />
        {failed}
      </>
    );
  }
  const leftOut = kept.memoryId ? wordsLeftOut(blank, kept.words, kept.draft, device) : [];
  const busy = work !== null || album.phase !== "closed";
  const closeAlbum = () => dispatchAlbum({ type: "close" });
  const openFrom = (button: HTMLButtonElement, action: AlbumAction) => {
    opener.current = button;
    void run(action);
  };

  return (
    <>
      <div className="recapNight__doors">
        <button type="button" className="nightAction" disabled={busy} onClick={(event) => openFrom(event.currentTarget, "photos")}>
          <Images size={ICON_SIZE.inline} aria-hidden="true" />{work === "photos" ? "Opening…" : "Group photos"}
        </button>
        <button type="button" className="nightAction" disabled={busy} onClick={(event) => openFrom(event.currentTarget, "share")}>
          <Send size={ICON_SIZE.inline} aria-hidden="true" />{work === "share" ? "Opening…" : "Share night"}
        </button>
      </div>
      {kept.memoryId ? (
        <>
          {kept.words ? <p className="nightNote" role="status">Kept in your private Memories. Nothing was posted.</p> : null}
          {leftOut.length ? <RecapWordsLeftOut blank={blank} memory={kept.words} choices={leftOut} busy={busy} onRepair={(words) => void repair(words)} /> : null}
          {failed}
          <Button asChild size="large" shape="pill" data-primary-action="">
            <Link<string> href={PASSPORT as Route} prefetch={false}><BookOpen size={ICON_SIZE.inline} aria-hidden="true" />Open Pint Passport</Link>
          </Button>
        </>
      ) : <>{failed}<KeepButton disabled={busy} saving={work === "keep"} onClick={() => void run("keep")} /></>}
      {album.phase === "choosing" ? (
        <NightSheet title={album.action === "share" ? "Where’s your photo?" : "Pick an album"} onClose={closeAlbum}>
          <ul className="nightSheet__list">
            {album.choices.map((choice, index) => (
              <li key={choice.id}>
                <NightFact icon={choice.host ? Images : UsersRound} title={choice.title}
                  detail={albumDetail(album.choices, index)}
                  onClick={() => dispatchAlbum({ type: "pick", storyId: choice.id })} />
              </li>
            ))}
          </ul>
        </NightSheet>
      ) : null}
      {album.phase === "open" ? (
        <NightAlbumLayer storyId={album.storyId} title={blank.title} places={places} startSharing={album.action === "share"} onClose={closeAlbum} />
      ) : null}
    </>
  );
}

function KeepButton({ disabled, saving = false, onClick }: { disabled: boolean; saving?: boolean; onClick?: () => void }) {
  return (
    <>
      <NightNote icon={LockKeyhole}>Only you will see it. Nothing is posted.</NightNote>
      <Button size="large" shape="pill" data-primary-action="" disabled={disabled} onClick={onClick}>
        <BookOpen size={ICON_SIZE.inline} aria-hidden="true" />{saving ? "Keeping it…" : "Keep this night"}
      </Button>
    </>
  );
}
