"use client";

import type { Route } from "next";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { BookOpen, Heart, Images, LockKeyhole, Send, UsersRound } from "lucide-react";
import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { NightAlbumLayer } from "@/components/memories/NightAlbumDoor";
import { NightFact, NightNote, NightSheet } from "@/components/plan/nightScreen";
import { RecapWordChoice, RecapWordsLeftOut } from "@/components/plan/RecapWords";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { type AlbumPlace, failureLine } from "@/lib/nightAlbum";
import type { KeptNight } from "@/lib/planKeptNight.server";
import { subscribePendingPlanRecap, type PendingPlanRecap } from "@/lib/planRecap";
import { deviceWords, keepNight, makeAlbum, readFavouriteDraft, readKept, writeFavouriteDraft } from "@/lib/planRecapKeep.client";
import { type AlbumAction, transitionRecapAlbum } from "@/lib/recapAlbum";
import { repeatNightPath } from "@/lib/repeatNight";
import { firstWordChoices, wordsLeftOut, wordsOf, wordsKey, type NightWords } from "@/lib/recapNightWords";

const PASSPORT = "/u/you#passport";

type Props = {
  blank: PendingPlanRecap;
  /** What this account holds of this night. Null when nobody could be asked. */
  kept: KeptNight | null;
  /** The pubs the crew checked in to. A share offers these, not the whole plan. */
  places: AlbumPlace[];
  onRetry: () => void;
  onAlbumChange: (storyId: string | null) => void;
};

/** Keep the night in private, then its photos, a share and the Passport. */
export default function RecapKeep(props: Props) {
  const { signedOut, unresolved } = useViewerSession();
  if (unresolved) return <KeepButton disabled />;
  if (signedOut) {
    const back = encodeURIComponent(`/plan/${props.blank.planId}/recap`);
    return (
      <>
        <NightNote icon={LockKeyhole}>Sign in to save this night. Nothing is posted.</NightNote>
        <Button asChild size="large" shape="pill" data-primary-action="">
          <Link<string> href={`/login?mode=signin&from=${back}` as Route} prefetch={false}>Sign in to save</Link>
        </Button>
      </>
    );
  }
  if (!props.kept) {
    return (
      <>
        <p className="nightNote" role="alert">Couldn&rsquo;t load your Memories. Nothing was saved.</p>
        <Button size="large" shape="pill" data-primary-action="" onClick={props.onRetry}>Try again</Button>
      </>
    );
  }
  return <MemberKeep {...props} kept={props.kept} />;
}

type Work = "keep" | AlbumAction;

function useDeviceWords(blank: PendingPlanRecap): NightWords | null {
  const stored = useSyncExternalStore(
    (listener) => subscribePendingPlanRecap(blank.planId, listener),
    () => JSON.stringify(deviceWords(blank)),
    () => "null",
  );
  return useMemo(() => JSON.parse(stored) as NightWords | null, [stored]);
}

function canAddFavourite(blank: PendingPlanRecap, kept: KeptNight, device: NightWords | null) {
  const choices = firstWordChoices(blank, kept.draft, device);
  return !kept.memoryId && choices.length === 1 && choices[0]?.from === "plan";
}

function MemberKeep({ blank, kept: loaded, places, onAlbumChange }: Props & { kept: KeptNight }) {
  const [kept, setKept] = useState(loaded);
  const [read, setRead] = useState(loaded);
  const accountId = useAuth().user?.id ?? null;
  const [favourite, setFavourite] = useState<ReturnType<typeof readFavouriteDraft> | null>(null);
  const [album, dispatchAlbum] = useReducer(transitionRecapAlbum, { phase: "closed" });
  const opener = useRef<HTMLButtonElement | null>(null);
  const [work, setWork] = useState<Work | "repair" | null>(null);
  /** What the person wanted when the page had to ask which words to keep. */
  const [asked, setAsked] = useState<Work | null>(null);
  const [problem, setProblem] = useState("");
  const running = useRef(false);
  const left = useRef(new AbortController());
  const device = useDeviceWords(blank);
  // A later read brings new notes and albums, and leaves an open form alone. A read from before a save is older than it.
  if (read !== loaded && work === null) {
    setRead(loaded);
    if (loaded.memoryId || !kept.memoryId) setKept(loaded);
  }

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
      if (!signal.aborted) setProblem(failureLine(cause, "Couldn't save that. Try again."));
    } finally {
      running.current = false;
      if (!signal.aborted) setWork(null);
    }
  }

  const run = (next: Work, chosen?: NightWords) => attempt(next, async (signal) => {
    let now = await readKept(blank.planId, signal);
    if (signal.aborted) return;
    setKept(now);
    if (favourite && !canAddFavourite(blank, now, deviceWords(blank))) {
      setFavourite(null);
      return setProblem("Your notes changed. Check them before saving.");
    }
    // A mate's album opens without a Memory of your own. Any other album hangs on one.
    if (!now.memoryId && (next === "keep" || !now.storyId)) {
      const choices = firstWordChoices(blank, now.draft, deviceWords(blank));
      const words = chosen ?? (choices.length === 1 ? choices[0]!.words : null);
      if (!words) return setAsked(next);
      now = await keepNight(blank, words, signal);
      if (signal.aborted) return;
      setKept(now);
      if (favourite) {
        setFavourite(null);
        if (wordsKey(now.words) !== wordsKey(words)) setProblem("This night was already saved. Your new note wasn’t added.");
        else writeFavouriteDraft(accountId, blank, null);
      }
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
    if (!now.words) setProblem("Couldn’t add the pubs. Try again.");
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
  const closeAlbum = () => {
    if (album.phase === "open") onAlbumChange(album.storyId);
    dispatchAlbum({ type: "close" });
  };
  const openFrom = (button: HTMLButtonElement, action: AlbumAction) => {
    opener.current = button;
    onAlbumChange(null);
    void run(action);
  };

  const checkedIn = blank.stops.filter(stop => places.some(place => place.id === stop.venueId));
  const notes = checkedIn.filter(stop => kept.words?.captions[stop.position]);
  return (
    <>
      {notes.map(stop => <p className="recapNight__note" key={stop.venueId}>
        <strong>{stop.venueName}</strong> {kept.words?.captions[stop.position]}
      </p>)}
      <div className="recapNight__doors">
        <button type="button" className="nightAction" disabled={busy} onClick={(event) => openFrom(event.currentTarget, "photos")}>
          <Images size={ICON_SIZE.inline} aria-hidden="true" />{work === "photos" ? "Opening…" : kept.storyId ? "Open album" : "Start an album"}
        </button>
        {checkedIn.length && canAddFavourite(blank, kept, device) ? (
          <button type="button" className="nightAction" disabled={busy} aria-haspopup="dialog" onClick={() => { setProblem(""); setFavourite(readFavouriteDraft(accountId, blank)); }}>
            <Heart size={ICON_SIZE.inline} aria-hidden="true" />Favourite moment
          </button>
        ) : null}
        {kept.storyId ? <button type="button" className="nightAction" disabled={busy} onClick={(event) => openFrom(event.currentTarget, "share")}>
          <Send size={ICON_SIZE.inline} aria-hidden="true" />{work === "share" ? "Opening…" : "Share photos"}
        </button> : null}
      </div>
      {blank.stops.length ? <Button asChild size="large" shape="pill" data-primary-action="">
        <Link<string> href={repeatNightPath(blank.planId) as Route} prefetch={false}>Plan it again</Link>
      </Button> : null}
      {kept.memoryId ? (
        <>
          {kept.words ? <p className="nightNote" role="status">Saved to your private Memories.</p> : null}
          {leftOut.length ? <RecapWordsLeftOut blank={blank} memory={kept.words} choices={leftOut} busy={busy} onRepair={(words) => void repair(words)} /> : null}
          <Link<string> className="nightAction" href={PASSPORT as Route} prefetch={false}><BookOpen size={ICON_SIZE.inline} aria-hidden="true" />Open Pint Passport</Link>
        </>
      ) : <KeepButton disabled={busy} saving={!favourite && work === "keep"} onClick={() => void run("keep")} />}
      {favourite ? (
        <NightSheet title="Favourite moment" onClose={() => { if (!busy) setFavourite(null); }}>
          <form className="nightSheet__form" onInput={event => {
            const data = new FormData(event.currentTarget);
            writeFavouriteDraft(accountId, blank, { venueId: data.get("pub")?.toString() ?? null, note: String(data.get("note") ?? "") });
          }} onSubmit={event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const stop = checkedIn.find(item => item.venueId === data.get("pub"));
            if (!stop) return;
            const words = wordsOf(blank);
            words.captions[stop.position] = String(data.get("note") ?? "").trim() || "Favourite pub";
            void run("keep", words);
          }}>
            <fieldset className="recapNight__favourites" disabled={busy}>
              <legend>Favourite pub</legend>
              {checkedIn.map(stop => (
                <label key={stop.venueId}>
                  <input type="radio" name="pub" value={stop.venueId} defaultChecked={stop.venueId === favourite.venueId} required />
                  {stop.venueName}
                </label>
              ))}
            </fieldset>
            <label className="nightSheet__field">What happened? (optional)
              <textarea name="note" disabled={busy} rows={3} maxLength={500} defaultValue={favourite.note} />
            </label>
            <NightNote icon={LockKeyhole}>Only you can see this in Memories.</NightNote>
            {failed}
            <Button type="submit" size="large" shape="pill" disabled={busy}>{busy ? "Saving…" : "Save favourite"}</Button>
          </form>
        </NightSheet>
      ) : failed}
      {album.phase === "choosing" ? (
        <NightSheet title={album.action === "share" ? "Where’s your photo?" : "Pick an album"} onClose={closeAlbum}>
          <ul className="nightSheet__list">
            {album.choices.map((choice) => (
              <li key={choice.id}>
                <NightFact icon={choice.host ? Images : UsersRound} title={choice.title}
                  detail={[choice.host ? "Your album" : "Shared with you", choice.hint].filter(Boolean).join(" · ")}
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
    <button type="button" className="nightAction" disabled={disabled} onClick={onClick}>
      <LockKeyhole size={ICON_SIZE.inline} aria-hidden="true" />{saving ? "Saving…" : "Save privately"}
    </button>
  );
}
