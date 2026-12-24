"use client";

import type { Route } from "next";
import Link from "next/link";
import { BookOpen, Images, LockKeyhole, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useViewerSession } from "@/components/auth/useViewerSession";
import { NightAlbumLayer } from "@/components/memories/NightAlbumDoor";
import { NightNote } from "@/components/plan/nightScreen";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { failureLine } from "@/lib/nightAlbum";
import type { KeptNight } from "@/lib/planKeptNight.server";
import type { PendingPlanRecap } from "@/lib/planRecap";
import { albumOf, keepNight } from "@/lib/planRecapKeep.client";

const PASSPORT = "/u/you#passport";

type Props = {
  blank: PendingPlanRecap;
  /** What this account holds of this night. Null when nobody could be asked. */
  kept: KeptNight | null;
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
  return <MemberKeep blank={props.blank} kept={props.kept} />;
}

type Work = "keep" | "photos" | "share";

function MemberKeep({ blank, kept }: { blank: PendingPlanRecap; kept: KeptNight }) {
  const [memoryId, setMemoryId] = useState(kept.memoryId);
  const [storyId, setStoryId] = useState(kept.storyId);
  const [album, setAlbum] = useState<"photos" | "share" | null>(null);
  const [work, setWork] = useState<Work | null>(null);
  const [problem, setProblem] = useState("");
  const running = useRef(false);
  const left = useRef(new AbortController());

  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    return () => controller.abort();
  }, []);

  async function run(next: Work) {
    if (running.current) return;
    const { signal } = left.current;
    running.current = true;
    setWork(next);
    setProblem("");
    try {
      // A mate's album opens without a Memory of your own. Any other album hangs on one.
      if (!memoryId && (next === "keep" || !storyId)) {
        const saved = await keepNight(blank, signal);
        if (signal.aborted) return;
        setMemoryId(saved);
      }
      if (next === "keep") return;
      if (!storyId) {
        const opened = await albumOf(blank.planId, blank.title, signal);
        if (signal.aborted) return;
        setStoryId(opened);
      }
      if (next === "share") trackEvent("recap_share_gate_opened", { planId: blank.planId });
      setAlbum(next);
    } catch (cause) {
      if (!signal.aborted) setProblem(failureLine(cause, "That did not save. Try again."));
    } finally {
      running.current = false;
      if (!signal.aborted) setWork(null);
    }
  }

  return (
    <>
      <div className="recapNight__doors">
        <button type="button" className="nightAction" disabled={work !== null} onClick={() => void run("photos")}>
          <Images size={18} aria-hidden="true" />{work === "photos" ? "Opening…" : "Group photos"}
        </button>
        <button type="button" className="nightAction" disabled={work !== null} onClick={() => void run("share")}>
          <Send size={18} aria-hidden="true" />{work === "share" ? "Opening…" : "Share night"}
        </button>
      </div>
      {problem ? <p className="nightNote" role="alert">{problem}</p> : null}
      {memoryId ? (
        <>
          <p className="nightNote" role="status">Kept in your private Memories. Nothing was posted.</p>
          <Button asChild size="large" shape="pill" data-primary-action="">
            <Link<string> href={PASSPORT as Route} prefetch={false}><BookOpen size={20} aria-hidden="true" />Open Pint Passport</Link>
          </Button>
        </>
      ) : <KeepButton disabled={work !== null} saving={work === "keep"} onClick={() => void run("keep")} />}
      {album && storyId ? (
        <NightAlbumLayer storyId={storyId} title={blank.title} startSharing={album === "share"} onClose={() => setAlbum(null)} />
      ) : null}
    </>
  );
}

function KeepButton({ disabled, saving = false, onClick }: { disabled: boolean; saving?: boolean; onClick?: () => void }) {
  return (
    <>
      <NightNote icon={LockKeyhole}>Only you will see it. Nothing is posted.</NightNote>
      <Button size="large" shape="pill" data-primary-action="" disabled={disabled} onClick={onClick}>
        <BookOpen size={20} aria-hidden="true" />{saving ? "Keeping it…" : "Keep this night"}
      </Button>
    </>
  );
}
