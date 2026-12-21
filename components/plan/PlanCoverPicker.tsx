"use client";

import { useEffect, useReducer, useRef } from "react";

import PlanCoverImage from "@/components/plan/PlanCoverImage";

import { Button } from "@/components/ui/button";
import { planCoverUrl } from "@/lib/planCover";
import { readPlanCover, removePlanCover, uploadPlanCover, type PlanCoverChange } from "@/lib/planCoverClient";
import { planCoverPickerCoverId, transitionPlanCoverPicker } from "@/lib/planCoverPicker";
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
  const [state, dispatch] = useReducer(transitionPlanCoverPicker, { phase: "loading", planId });
  const input = useRef<HTMLInputElement>(null);
  const attempt = useRef(0);
  const notify = useRef(onCoverChange);

  useEffect(() => {
    notify.current = onCoverChange;
  }, [onCoverChange]);

  useEffect(() => {
    const controller = new AbortController();
    dispatch({ type: "opened", planId });
    void readPlanCover(planId, controller.signal).then((cover) => {
      if (!controller.signal.aborted) dispatch({ type: "read", planId, cover });
    });
    return () => controller.abort();
  }, [planId]);

  const current = state.planId === planId ? state : null;
  const coverId = current ? planCoverPickerCoverId(current) : null;
  useEffect(() => {
    if (!current || current.phase === "loading") return;
    notify.current?.(Boolean(coverId));
  }, [current, coverId]);

  if (!current || current.phase === "loading" || current.phase === "hidden") return null;
  const saving = current.phase === "saving";

  async function run(action: () => Promise<PlanCoverChange>) {
    const requestId = (attempt.current += 1);
    dispatch({ type: "save", requestId });
    const result = await action();
    dispatch(result.ok
      ? { type: "saved", planId, requestId, cover: result.cover }
      : { type: "failed", planId, requestId, message: result.message });
  }

  return (
    <>
      {coverId ? (
        <PlanCoverImage
          className="planCoverPicker__photo"
          src={planCoverUrl(planId, coverId)}
          alt={alt}
          fill
          sizes={sizes}
          priority
          onError={() => dispatch({ type: "photo_broken", coverId })}
        />
      ) : null}
      {current.cover.canEdit ? (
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
          <Button type="button" variant="secondary" shape="pill" disabled={saving} onClick={() => input.current?.click()}>
            {saving ? "Saving…" : coverId ? "Change cover" : "Add a cover photo"}
          </Button>
          {coverId && !saving ? (
            <Button type="button" variant="secondary" shape="pill" onClick={() => void run(() => removePlanCover(planId))}>
              Remove
            </Button>
          ) : null}
          {current.phase === "ready" && current.message ? (
            <p className="planCoverPicker__error" role="alert">{current.message}</p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
