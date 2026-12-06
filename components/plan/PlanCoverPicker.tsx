"use client";

import { useEffect, useRef, useState } from "react";

import Image from "next/image";

import { Button } from "@/components/ui/button";
import { planCoverUrl, type PlanCoverState } from "@/lib/planCover";
import { readPlanCover, removePlanCover, uploadPlanCover } from "@/lib/planCoverClient";
import { PROFILE_IMAGE_PICKER_ACCEPT } from "@/lib/profileImagePicker";

import "./planCoverPicker.css";

// A Plan's cover photo, and the host's way to set it.
//
// Self-contained: it reads who may see and edit the cover, shows the photo over
// whatever the parent drew behind it, and gives the host Add, Change and Remove.
// It renders nothing while the cover is unavailable (migration 0310 not
// applied) or the reader is not a member, so the parent's own fallback stands.
//
// The file input carries no `capture`: on iOS that opens the camera and leaves
// the photo library out. Without it the system sheet offers both.

type Props = {
  planId: string;
  /** What the photo shows, for a screen reader. */
  alt: string;
  sizes: string;
  /** Tells the parent whether a photo covers its fallback. */
  onCoverChange?: (hasCover: boolean) => void;
};

export default function PlanCoverPicker({ planId, alt, sizes, onCoverChange }: Props) {
  const [cover, setCover] = useState<PlanCoverState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [broken, setBroken] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const notify = useRef(onCoverChange);

  useEffect(() => {
    notify.current = onCoverChange;
  }, [onCoverChange]);

  useEffect(() => {
    const controller = new AbortController();
    void readPlanCover(planId, controller.signal).then((state) => {
      if (!controller.signal.aborted) setCover(state);
    });
    return () => controller.abort();
  }, [planId]);

  const coverId = cover?.available && cover.coverId !== broken ? cover.coverId : null;
  useEffect(() => {
    notify.current?.(Boolean(coverId));
  }, [coverId]);

  if (!cover?.available) return null;

  async function run(action: () => ReturnType<typeof removePlanCover>) {
    setBusy(true);
    setError("");
    const result = await action();
    setBusy(false);
    if (result.ok) setCover(result.cover);
    else setError(result.message);
  }

  return (
    <>
      {coverId ? (
        <Image
          className="planCoverPicker__photo"
          src={planCoverUrl(planId, coverId)}
          alt={alt}
          fill
          sizes={sizes}
          unoptimized
          priority
          onError={() => setBroken(coverId)}
        />
      ) : null}
      {cover.canEdit ? (
        <div className="planCoverPicker__tools">
          <input
            ref={input}
            type="file"
            accept={PROFILE_IMAGE_PICKER_ACCEPT}
            hidden
            data-testid="plan-cover-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void run(() => uploadPlanCover(planId, file));
            }}
          />
          <Button type="button" variant="secondary" shape="pill" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? "Saving…" : coverId ? "Change cover" : "Add a cover photo"}
          </Button>
          {coverId && !busy ? (
            <Button type="button" variant="secondary" shape="pill" onClick={() => void run(() => removePlanCover(planId))}>
              Remove
            </Button>
          ) : null}
          {error ? <p className="planCoverPicker__error" role="alert">{error}</p> : null}
        </div>
      ) : null}
    </>
  );
}
