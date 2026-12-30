"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronLeft, Images, RotateCcw, Send, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import StoryDialog from "@/components/social/StoryDialog";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionJson } from "@/lib/authedFetch";
import { albumPeople, albumPlaces, type AlbumPhoto, type AlbumPlace, failureLine, plural, type StoryWorkspace } from "@/lib/nightAlbum";
import { preparePhotoUpload } from "@/lib/preparePhotoUpload";

import { type AlbumUpload, OwnPhotos, PeoplePhotos, PhotoViewer } from "./AlbumViews";
import GatherPhotos from "./GatherPhotos";
import ShareNight, { newShareDraft, type ShareDraft } from "./ShareNight";
import "./nightAlbum.css";

type View = { name: "gather" | "people" | "share" } | { name: "photo"; id: string };

const LOAD_FAILED = "These photos could not be loaded.";

function albumHeading(view: View, workspace: StoryWorkspace | null, owner: string | undefined, title: string) {
  if (view.name === "share") return "Share a night";
  return owner || workspace?.story.title || title;
}

export type NightAlbumProps = {
  storyId: string;
  title: string;
  /** Pubs the crew checked in to, when the opener knows them. A mate's album can hide them from you. */
  places?: AlbumPlace[];
  /** Opens on the share form when the viewer has a photo of their own. */
  startSharing?: boolean;
  onClose: () => void;
};

export default function NightAlbum({ storyId, title, places, startSharing = false, onClose }: NightAlbumProps) {
  const [workspace, setWorkspace] = useState<StoryWorkspace | null>(null);
  const [view, setView] = useState<View>({ name: "gather" });
  const [gathered, setGathered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [failedUploads, setFailedUploads] = useState<AlbumUpload[]>([]);
  const [stillShown, setStillShown] = useState<AlbumPhoto[]>([]);
  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState<ShareDraft | null>(null);
  const refreshedAt = useRef(0);
  const closed = useRef(new AbortController());
  const base = `/api/night-stories/${encodeURIComponent(storyId)}`;

  const read = useCallback(async (signal: AbortSignal) => {
    const { response, body } = await authedActionJson<StoryWorkspace & { error?: string }>(
      `${base}/workspace`, { cache: "no-store", signal }, { requiresIdentity: true },
    );
    if (!response.ok || !body.story) throw new Error(errorMessageFrom(body, LOAD_FAILED));
    return body;
  }, [base]);

  async function reload(signal: AbortSignal) {
    try {
      const next = await read(signal);
      if (!signal.aborted) setWorkspace(next);
    } catch (cause) {
      if (!signal.aborted) setMessage(failureLine(cause, LOAD_FAILED));
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    closed.current = controller;
    read(controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      setWorkspace(next);
      if (!startSharing) return;
      const own = albumPeople(next)[0]?.photos.find((item) => item.url);
      if (!own) return setMessage("Add a photo of yours first. Then you can share the night.");
      setDraft(newShareDraft(title, own));
      setView({ name: "share" });
    }, (cause) => {
      if (!controller.signal.aborted) setMessage(failureLine(cause, LOAD_FAILED));
    });
    return () => controller.abort();
  }, [read, startSharing, title]);

  const people = useMemo(() => workspace ? albumPeople(workspace) : [], [workspace]);
  const photos = people.flatMap((person) => person.photos);
  const mine = people[0]?.photos ?? [];
  const withPhotos = people.filter((person) => person.photos.length);
  const most = [...withPhotos].sort((a, b) => b.photos.length - a.photos.length)[0];
  const draftStory = workspace?.story.status === "draft";

  async function run(work: (signal: AbortSignal) => Promise<string>) {
    const { signal } = closed.current;
    setBusy(true);
    setMessage("");
    let line: string;
    try {
      line = await work(signal);
    } catch (cause) {
      line = failureLine(cause, "That did not save. Try again.");
    }
    if (signal.aborted) return;
    await reload(signal);
    if (signal.aborted) return;
    if (line) setMessage(line);
    setBusy(false);
  }

  /** Photo addresses last minutes. One that has died asks for fresh ones, once a minute at most. */
  function refreshPhotos() {
    if (Date.now() - refreshedAt.current < 60_000) return;
    refreshedAt.current = Date.now();
    void reload(closed.current.signal);
  }

  function upload(items: AlbumUpload[]) {
    if (!items.length) return;
    void run(async (signal) => {
      const failed: AlbumUpload[] = [];
      let reason = "";
      for (const item of items) {
        try {
          const form = new FormData();
          form.set("photo", (await preparePhotoUpload(item.file)).file);
          form.set("clientRequestId", item.key);
          const { response, body } = await authedActionJson<{ error?: string }>(
            `${base}/moments`, { method: "POST", body: form, signal }, { requiresIdentity: true },
          );
          if (!response.ok) throw new Error(errorMessageFrom(body, "That photo could not be added."));
        } catch (cause) {
          if (signal.aborted) return "";
          failed.push(item);
          reason = failureLine(cause, "That photo could not be added.");
        }
      }
      setFailedUploads(failed);
      setGathered(false);
      const added = items.length - failed.length;
      if (failed.length) return `${added ? `${plural(added, "photo")} added. ` : ""}${plural(failed.length, "photo")} did not go up. ${reason}`;
      return `${plural(added, "photo")} added. Only you can see ${added === 1 ? "it" : "them"} until you show ${added === 1 ? "it" : "them"}.`;
    });
  }

  function decide(targets: AlbumPhoto[], status: "approved" | "withdrawn") {
    setStillShown([]);
    void run(async (signal) => {
      let done = 0;
      try {
        for (const photo of targets) {
          const { response, body } = await authedActionJson<{ error?: string }>(`${base}/consents`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ momentId: photo.id, status }),
            signal,
          }, { requiresIdentity: true });
          if (!response.ok) throw new Error(errorMessageFrom(body, "That choice could not be saved."));
          done += 1;
        }
      } catch (cause) {
        if (status === "withdrawn" && !signal.aborted) setStillShown(targets.slice(done));
        throw cause;
      }
      if (!draftStory && view.name === "photo" && status === "withdrawn") return "Removed from this recap. Your private photo is still in the album.";
      return status === "approved" ? "Everyone in this night can see them now." : "Only you can see your photos now.";
    });
  }

  function openShare(photo?: AlbumPhoto) {
    setMessage("");
    setDraft((current) => current && !photo ? current : newShareDraft(title, photo ?? mine[0]));
    setView({ name: "share" });
  }

  function back() {
    if (sharing) return;
    setMessage("");
    if (view.name === "gather") onClose();
    else setView({ name: view.name === "photo" ? "people" : "gather" });
  }

  const current = view.name === "photo" ? photos.findIndex((photo) => photo.id === view.id) : -1;
  const photo = photos[current];
  const owner = photo ? people.find((person) => person.photos.includes(photo))?.name : undefined;
  const heading = albumHeading(view, workspace, owner, title);

  function step(offset: number) {
    const next = photos[current + offset];
    if (next) setView({ name: "photo", id: next.id });
  }

  return (
    <StoryDialog label={heading} className="nightAlbum" onClose={back}>
      <header className="nightAlbum__head">
        <IconButton variant="ghost" type="button" aria-label={view.name === "gather" ? "Close photos" : "Back"} disabled={sharing} onClick={back}>
          {view.name === "gather" ? <X size={20} aria-hidden="true" /> : <ChevronLeft size={20} aria-hidden="true" />}
        </IconButton>
        <h2>{heading}</h2>
      </header>

      <div className="nightAlbum__views" onErrorCapture={refreshPhotos}>
      {!workspace ? (
        <div className="nightAlbum__wait" role="status">
          <p>{message || "Opening the photos..."}</p>
          {message ? <Button variant="secondary" type="button" onClick={() => { setMessage(""); void reload(closed.current.signal); }}>Try again</Button> : null}
        </div>
      ) : view.name === "share" && draft ? (
        <ShareNight
          photos={mine} places={albumPlaces(workspace.moments, places)} mates={people.filter((person) => !person.mine).map((person) => person.name)}
          draft={draft} onDraft={setDraft} onBusy={setSharing} onDone={() => { setDraft(null); setView({ name: "gather" }); }}
        />
      ) : photo ? (
        <PhotoViewer photo={photo} index={current} total={photos.length} canShow={draftStory} busy={busy}
          onStep={step} onShow={() => decide([photo], "approved")} onRemove={() => decide([photo], "withdrawn")}
          onShare={() => openShare(photo)} />
      ) : view.name !== "gather" ? (
        <PeoplePhotos people={people} onOpen={(id) => { setMessage(""); setView({ name: "photo", id }); }} />
      ) : (
        <div className="nightAlbum__gather">
          <GatherPhotos key={photos.length} people={people} photos={photos} gathered={gathered} onGathered={() => setGathered(true)} />
          <div className="nightAlbum__main">
            {gathered ? (
              <>
                <Button variant="secondary" shape="pill" type="button" onClick={() => setView({ name: "people" })}>
                  <Images size={16} aria-hidden="true" />See {photos.length === 1 ? "the photo" : `all ${photos.length} photos`}
                </Button>
                <IconButton type="button" aria-label="Scatter the photos again" onClick={() => setGathered(false)}><RotateCcw size={ICON_SIZE.control} aria-hidden="true" /></IconButton>
              </>
            ) : null}
          </div>
          <p className="nightAlbum__stats">
            {!photos.length ? "No photos yet. Add yours to start the album."
              : gathered && most && withPhotos.length > 1 ? <><strong>{most.name}</strong> added the most, <strong>{most.photos.length}</strong></>
                : <><strong>{withPhotos.length === 1 ? most?.name : `${withPhotos.length} people`}</strong> added <strong>{plural(photos.length, "photo")}</strong></>}
          </p>
          {draftStory ? <OwnPhotos mine={mine} busy={busy} onDecide={decide} onFiles={upload} /> : null}
          {stillShown.length && !busy ? <Button variant="secondary" type="button" onClick={() => decide(stillShown, "withdrawn")}>Try hiding {stillShown.length === 1 ? "that photo" : "those photos"} again</Button> : null}
          {failedUploads.length && !busy ? <Button variant="secondary" type="button" onClick={() => upload(failedUploads)}>Try {failedUploads.length === 1 ? "that photo" : "those photos"} again</Button> : null}
          {mine.some((item) => item.url) ? <Button size="large" type="button" disabled={busy} onClick={() => openShare()}><Send size={16} aria-hidden="true" />Share a night</Button> : null}
        </div>
      )}
      </div>
      {workspace && view.name !== "share" ? <p className="nightAlbum__message" role="status">{message}</p> : null}
    </StoryDialog>
  );
}
