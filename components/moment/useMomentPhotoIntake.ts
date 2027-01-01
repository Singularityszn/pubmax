"use client";

import { useEffect, useEffectEvent, useRef } from "react";

import { photoWithoutMetadata } from "@/lib/attachPhotos";
import { fitMomentPhoto } from "@/lib/momentPhotoFit";
import {
  MOMENT_PHOTO_FIT_FAILED_LINE,
  momentPhotoIntakeDecision,
  PHOTO_SNIFF_BYTES,
  sniffPhotoKind,
} from "@/lib/momentPhotoIntake";
import { selectMomentMedia, type MomentDraftV1, type MomentMediaDraft, type MomentPendingPhoto } from "@/lib/momentDraft";
import { isLikelyHeic, unreadableImageMessageFor } from "@/lib/profileImagePicker";

type Current<T> = { current: T };

/** A photo that takes the tab down on every open must not hold the composer for good. */
const REOPENS_PER_PHOTO = 2;
const MOMENT_PHOTO_UNFINISHED_LINE = "Couldn’t read 1 photo. Choose it again.";

type MomentPhotoIntakeOptions = {
  isCurrent: () => boolean;
  draft: MomentDraftV1;
  latestDraft: Current<MomentDraftV1>;
  previewUrls: Current<Set<string>>;
  update: (patch: (current: MomentDraftV1) => Partial<MomentDraftV1>) => void;
  setMessage: (line: string) => void;
  onRefusal: (line: string) => void;
};

function mediaFor(id: string, file: File): MomentMediaDraft {
  return {
    id,
    type: "image",
    name: file.name,
    mimeType: file.type,
    size: file.size,
    blob: file,
    objectUrl: null,
    width: null,
    height: null,
    focalX: 0.5,
    focalY: 0.5,
    alt: "",
  };
}

async function sniffFile(file: File): Promise<ReturnType<typeof sniffPhotoKind>> {
  try {
    return sniffPhotoKind(new Uint8Array(await file.slice(0, PHOTO_SNIFF_BYTES).arrayBuffer()));
  } catch {
    return null;
  }
}

/**
 * Chosen photos join the draft unread, so the device holds them before any
 * page change can lose them. The composer that has the draft open reads them,
 * one at a time, and Save waits for the last.
 */
export function useMomentPhotoIntake({
  isCurrent,
  draft,
  latestDraft,
  previewUrls,
  update,
  setMessage,
  onRefusal,
}: MomentPhotoIntakeOptions): {
  readingPhotos: boolean;
  addFiles: (files: File[]) => void;
} {
  const chosenHere = useRef(new Set<string>());
  const reading = useRef<string | null>(null);
  // The reason one photo was refused outlives the success of the rest.
  const refusal = useRef("");

  function refusePhoto(line: string) {
    refusal.current = line;
    onRefusal(line);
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
      refusePhoto(decision.message);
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
    setMessage(decision.outcome === "fit" && decision.reason === "heic" ? "Converting photo..." : "Resizing photo...");
    const fitted = await fitMomentPhoto(file);
    if (!isCurrent()) return null;
    if (fitted.outcome === "fitted") return fitted.file;
    refusePhoto(
      fitted.outcome === "unreadable"
        ? unreadableImageMessageFor("moment photo", isLikelyHeic(file))
        : MOMENT_PHOTO_FIT_FAILED_LINE,
    );
    return null;
  }

  const readPhoto = useEffectEvent(async (photo: MomentPendingPhoto) => {
    if (reading.current === photo.id || !isCurrent()) return;
    reading.current = photo.id;
    let ready: File | null = null;
    if (!chosenHere.current.has(photo.id) && photo.reopens >= REOPENS_PER_PHOTO) {
      refusePhoto(MOMENT_PHOTO_UNFINISHED_LINE);
    } else {
      if (!chosenHere.current.has(photo.id)) {
        update((current) => ({
          pending: current.pending?.map((item) => item.id === photo.id ? { ...item, reopens: item.reopens + 1 } : item),
        }));
      }
      ready = await admitFile(photo.file).catch(() => {
        if (isCurrent()) refusePhoto("We couldn't use that photo. Choose another.");
        return null;
      });
    }
    // Unread still, and stored: the next composer to open this draft reads it.
    if (!isCurrent()) return;
    const media = ready ? { ...mediaFor(photo.id, ready), objectUrl: URL.createObjectURL(ready) } : null;
    if (media?.objectUrl) previewUrls.current.add(media.objectUrl);
    update((current) => ({
      ...(media ? { media: [...current.media, media], kind: "photo" as const } : {}),
      pending: current.pending?.filter((item) => item.id !== photo.id),
    }));
    if (latestDraft.current.pending?.length) return;
    const count = latestDraft.current.media.length;
    setMessage(refusal.current || (count === 1 ? "Photo added. Only you can see it." : `${count} photos added. Only you can see them.`));
  });

  const next = draft.pending?.[0];
  const nextId = next?.id;
  useEffect(() => {
    const photo = latestDraft.current.pending?.find((item) => item.id === nextId);
    if (photo) void readPhoto(photo);
  }, [latestDraft, nextId]);

  function addFiles(files: File[]) {
    if (!files.length || !isCurrent()) return;
    const { media, pending = [] } = latestDraft.current;
    if (!pending.length) refusal.current = "";
    const added = files.map((file) => ({ id: crypto.randomUUID(), file, reopens: 0 }));
    const selection = selectMomentMedia(
      [...media, ...pending.map((item) => mediaFor(item.id, item.file))],
      added.map((item) => mediaFor(item.id, item.file)),
    );
    if (selection.error) {
      refusePhoto(selection.error);
      return;
    }
    added.forEach((item) => chosenHere.current.add(item.id));
    update((current) => ({ pending: [...(current.pending ?? []), ...added] }));
  }

  return { readingPhotos: Boolean(next), addFiles };
}
