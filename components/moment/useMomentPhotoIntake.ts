"use client";

import { useRef, useState } from "react";

import { photoWithoutMetadata } from "@/lib/attachPhotos";
import { fitMomentPhoto } from "@/lib/momentPhotoFit";
import {
  MOMENT_PHOTO_FIT_FAILED_LINE,
  momentPhotoIntakeDecision,
  PHOTO_SNIFF_BYTES,
  sniffPhotoKind,
} from "@/lib/momentPhotoIntake";
import { selectMomentMedia, type MomentDraftV1, type MomentMediaDraft } from "@/lib/momentDraft";
import { isLikelyHeic, unreadableImageMessageFor } from "@/lib/profileImagePicker";

type Current<T> = { current: T };

type MomentPhotoIntakeOptions = {
  isCurrent: () => boolean;
  latestDraft: Current<MomentDraftV1>;
  previewUrls: Current<Set<string>>;
  makeMedia: (file: File) => MomentMediaDraft;
  onMedia: (media: MomentMediaDraft[]) => void;
  setMessage: (line: string) => void;
  onRefusal: (line: string) => void;
};

export function useMomentPhotoIntake({
  isCurrent,
  latestDraft,
  previewUrls,
  makeMedia,
  onMedia,
  setMessage,
  onRefusal,
}: MomentPhotoIntakeOptions): {
  readingPhotos: boolean;
  addFiles: (files: File[]) => void;
} {
  const [readingPhotos, setReadingPhotos] = useState(false);
  const intake = useRef({ queue: Promise.resolve(), waiting: 0, refusal: "" });

  function refusePhotos(line: string) {
    if (!isCurrent()) return;
    intake.current.refusal = line;
    onRefusal(line);
  }

  async function sniffFile(file: File): Promise<ReturnType<typeof sniffPhotoKind>> {
    try {
      return sniffPhotoKind(new Uint8Array(await file.slice(0, PHOTO_SNIFF_BYTES).arrayBuffer()));
    } catch {
      return null;
    }
  }

  // Intake is THREE questions per file (lib/momentPhotoIntake.ts): may it be
  // opened, may it go up as it is, or must it be fitted under the wire limit
  // first. A phone photo is routinely 8 MB and the function refuses 4.5 MB
  // before any handler runs, so the fit is what makes the phone's own photos
  // saveable; nothing over the limit is ever handed to the request. An
  // iPhone's HEIC takes the same fit whatever it weighs, and a browser that
  // cannot decode one says where to go rather than uploading nothing.
  async function admitFile(file: File): Promise<File | null> {
    const decision = momentPhotoIntakeDecision({
      name: file.name,
      type: file.type,
      size: file.size,
      kind: await sniffFile(file),
    });
    if (!isCurrent()) return null;
    if (decision.outcome === "refuse") {
      refusePhotos(decision.message);
      return null;
    }
    if (decision.outcome === "keep") {
      // The request declares what the bytes are, not what the name said.
      const bare = await photoWithoutMetadata(file.type === decision.type
        ? file
        : new File([file], file.name, { type: decision.type, lastModified: file.lastModified }));
      if (!isCurrent()) return null;
      if (bare) return bare;
    }
    if (!isCurrent()) return null;
    setMessage(decision.outcome === "fit" && decision.reason === "heic" ? "Converting photo..." : "Resizing photo...");
    const fitted = await fitMomentPhoto(file);
    if (!isCurrent()) return null;
    if (fitted.outcome === "fitted") return fitted.file;
    refusePhotos(
      fitted.outcome === "unreadable"
        ? unreadableImageMessageFor("moment photo", isLikelyHeic(file))
        : MOMENT_PHOTO_FIT_FAILED_LINE,
    );
    return null;
  }

  async function readSelection(files: File[]) {
    const admitted: File[] = [];
    for (const file of files) {
      if (!isCurrent()) return;
      const ready = await admitFile(file);
      if (!isCurrent()) return;
      if (!ready) return;
      admitted.push(ready);
    }
    if (!isCurrent()) return;
    const incoming = admitted.map(makeMedia);
    const selection = selectMomentMedia(latestDraft.current.media, incoming);
    if (selection.error) {
      incoming.forEach((item) => { if (item.objectUrl) URL.revokeObjectURL(item.objectUrl); });
      refusePhotos(selection.error);
      return;
    }
    incoming.forEach((item) => { if (item.objectUrl) previewUrls.current.add(item.objectUrl); });
    onMedia(selection.media);
    setMessage(selection.media.length === 1 ? "Photo added. It's still private." : `${selection.media.length} photos added. They're still private.`);
  }

  // One selection is read at a time, and Save waits for the last of them. The
  // reason a selection was refused outlives the success of a later one.
  function addFiles(files: File[]) {
    if (!files.length || !isCurrent()) return;
    const run = intake.current;
    run.waiting += 1;
    setReadingPhotos(true);
    run.queue = run.queue
      .then(() => readSelection(files))
      .catch(() => refusePhotos(MOMENT_PHOTO_FIT_FAILED_LINE))
      .then(() => {
        if (!isCurrent()) return;
        run.waiting -= 1;
        if (run.waiting) return;
        setReadingPhotos(false);
        if (run.refusal) setMessage(run.refusal);
        run.refusal = "";
      });
  }

  return { readingPhotos, addFiles };
}
